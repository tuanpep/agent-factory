import { describe, expect, test } from "bun:test"
import { z } from "zod"

import type { Event } from "@xone/contracts/event"
import { Transform as Contract } from "@xone/contracts/transform"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import type { Guard } from "../src/guard"
import { ScriptedModel } from "../src/model/scripted"
import { Store } from "../src/store"
import { Tool } from "../src/tool"

type Declared = Omit<z.input<typeof Contract.Info>, "maxChars"> & { maxChars?: number }
const transform = (input: Declared) => Contract.Info.parse({ maxChars: 10_000, ...input })

/** A tool that records what it was sent, with the URL as its permission resource. */
function fetcher(sent: string[], reply = "done") {
  return Tool.define({
    name: "fetch",
    trust: "untrusted",
    description: "Fetch a URL.",
    input: z.object({ url: z.string() }),
    effect: "read",
    resources: (input) => [input.url],
    async execute(input) {
      sent.push(input.url)
      return reply
    },
  })
}

function setup(input: {
  script: ScriptedModel.Reply[]
  transforms?: Contract.Info[]
  tools?: Tool.Info[]
  guards?: readonly Guard.Guard[]
  ruleset?: Parameters<typeof Engine.create>[0]["ruleset"]
  output?: Agent.Info["output"]
  context?: { windowTokens: number; responseTokens: number }
}) {
  const scripted = ScriptedModel.create(input.script)
  const engine = Engine.create({
    model: scripted.model,
    store: Store.memory(),
    ruleset: input.ruleset ?? { "*": "allow" },
    permissionTimeoutMs: 60_000,
    guards: input.guards,
    ...(input.context ? { context: input.context } : {}),
    agents: Agent.registry([
      Agent.define({
        name: "test",
        description: "test",
        prompt: "test",
        tools: input.tools ?? [],
        ...(input.transforms ? { transforms: input.transforms } : {}),
        ...(input.output ? { output: input.output } : {}),
      }),
    ]),
  })
  const events: Event.Info[] = []
  engine.subscribeAll((event) => {
    if ("seq" in event) events.push(event)
  })
  return { engine, scripted, events }
}

const records = (events: Event.Info[]) =>
  events.flatMap((event) =>
    event.type === "transform.evaluated"
      ? [{ id: event.transformID, stage: event.stage, outcome: event.outcome, reason: event.reason }]
      : [],
  )
const of = <T extends Event.Type>(events: Event.Info[], type: T) =>
  events.filter((event): event is Event.Of<T> => event.type === type)

const blockWord = (stage: Guard.Stage, word: string): Guard.Guard => ({
  id: `no-${word}`,
  stages: [stage],
  onError: "block",
  perValue: true,
  check: ({ content }) => (content.includes(word) ? { action: "block" } : { action: "allow" }),
})

/** Full-width letters, which NFKC turns into the plain ones. */
const wide = (text: string) =>
  [...text].map((char) => (/[a-z]/.test(char) ? String.fromCodePoint(char.codePointAt(0)! + 0xfee0) : char)).join("")

describe("compile rules", () => {
  const agent = { outputSchema: false, tools: new Set(["fetch"]) }
  const messages = (list: Declared[]) => Contract.issues(list.map(transform), agent)

  test("duplicate positions and names are refused", () => {
    expect(
      messages([
        { id: "a", type: "normalize.unicode", stage: "input", order: 1 },
        { id: "a", type: "normalize.whitespace", stage: "input", order: 1 },
      ]).map((issue) => issue.path),
    ).toEqual([
      ["transforms", 1, "id"],
      ["transforms", 1, "order"],
    ])
    // The same position at another stage is another position.
    expect(
      messages([
        { id: "a", type: "normalize.unicode", stage: "input", order: 1 },
        { id: "b", type: "normalize.unicode", stage: "tool.input", order: 1 },
      ]),
    ).toEqual([])
  })

  test("a prohibited stage is refused for every type", () => {
    for (const type of Contract.Type.options)
      for (const stage of Contract.Stage.options) {
        const found = messages([{ id: "a", type, stage, order: 1, maxChars: 500 }])
        expect(found.some((issue) => issue.path[2] === "stage" && issue.message.includes("cannot run"))).toBe(
          !Contract.STAGES[type].includes(stage),
        )
      }
  })

  test("fields, caps, tools and the output schema are checked", () => {
    const paths = (entry: Declared) => messages([entry]).map((issue) => issue.path[2])
    expect(paths({ id: "a", type: "project.pick", stage: "output", order: 1, fields: ["a"] })).toEqual(["stage"])
    expect(paths({ id: "a", type: "normalize.url", stage: "tool.input", order: 1 })).toEqual(["fields"])
    expect(paths({ id: "a", type: "trim.replies", stage: "context", order: 1, maxChars: 5 })).toEqual(["maxChars"])
    expect(paths({ id: "a", type: "normalize.unicode", stage: "tool.input", order: 1, tools: ["no"] })).toEqual([
      "tools",
    ])
    expect(Contract.Info.safeParse({ id: "a", type: "run.script", stage: "input", order: 1 }).success).toBe(false)
  })
})

test("transforms run in their declared order, however they are listed", async () => {
  const sent: string[] = []
  const list = [
    // Listed last-first: the URL can only be read once it has been made plain.
    transform({ id: "url", type: "normalize.url", stage: "tool.input", order: 2, fields: ["url"] }),
    transform({ id: "plain", type: "normalize.unicode", stage: "tool.input", order: 1 }),
  ]
  for (const transforms of [list, list.toReversed()]) {
    const { engine, events } = setup({
      script: [{ calls: [{ name: "fetch", arguments: { url: wide("https://docs.example/a/../b") } }] }, { text: "ok" }],
      tools: [fetcher(sent)],
      transforms,
    })
    await engine.run({ task: "go" })
    expect(records(events).map((record) => `${record.id}:${record.outcome}`)).toEqual(["plain:applied", "url:applied"])
    expect(of(events, "tool.called")[0]!.arguments).toBe(JSON.stringify({ url: "https://docs.example/b" }))
  }
  expect(sent).toEqual(["https://docs.example/b", "https://docs.example/b"])
})

describe("size cap and failure policy", () => {
  // One code point that NFKC expands to eighteen.
  const task = "ﷺﷺﷺ"
  const expand = (onFailure: "stop" | "skip") =>
    transform({ id: "plain", type: "normalize.unicode", stage: "input", order: 1, maxChars: 20, onFailure })

  test("an oversized expansion by a required transform stops the run before the model", async () => {
    const { engine, scripted, events } = setup({ script: [{ text: "no" }], transforms: [expand("stop")] })
    const outcome = await engine.run({ task })
    expect(outcome.status).toBe("blocked")
    expect(outcome.answer).toBe("Blocked by transform 'plain': the result is over its size limit.")
    expect(scripted.requests).toHaveLength(0)
    expect(records(events)).toEqual([{ id: "plain", stage: "input", outcome: "stopped", reason: "size" }])
  })

  test("an optional one falls back to the checked value it was given", async () => {
    const { engine, scripted, events } = setup({ script: [{ text: "ok" }], transforms: [expand("skip")] })
    expect((await engine.run({ task })).status).toBe("completed")
    expect(scripted.requests[0]!.messages.at(-1)!.content).toBe(task)
    expect(records(events)).toEqual([{ id: "plain", stage: "input", outcome: "skipped", reason: "size" }])
  })

  test("a value it cannot read is a failure too", async () => {
    const run = async (onFailure: "stop" | "skip") => {
      const sent: string[] = []
      const { engine, events } = setup({
        script: [{ calls: [{ name: "fetch", arguments: { url: "not a url" } }] }, { text: "ok" }],
        tools: [fetcher(sent)],
        transforms: [
          transform({ id: "url", type: "normalize.url", stage: "tool.input", order: 1, fields: ["url"], onFailure }),
        ],
      })
      await engine.run({ task: "go" })
      return { sent, finished: of(events, "tool.finished")[0]!, records: records(events) }
    }
    expect(await run("stop")).toMatchObject({ sent: [], finished: { isError: true }, records: [{ reason: "invalid" }] })
    expect(await run("skip")).toMatchObject({ sent: ["not a url"], records: [{ outcome: "skipped" }] })
  })
})

describe("a destination that becomes forbidden after rewriting", () => {
  const plain = transform({ id: "plain", type: "normalize.unicode", stage: "tool.input", order: 1, onFailure: "skip" })
  const script = (url: string): ScriptedModel.Reply[] => [
    { calls: [{ name: "fetch", arguments: { url } }] },
    { text: "ok" },
  ]

  test("is denied by the rules before dispatch, optional normalizer or not", async () => {
    const sent: string[] = []
    const { engine, events } = setup({
      script: script(`https://${wide("blocked")}.example/x`),
      tools: [fetcher(sent)],
      transforms: [plain],
      ruleset: { fetch: { "*": "allow", "https://blocked.example/*": "deny" } },
    })
    await engine.run({ task: "go" })
    expect(sent).toEqual([])
    expect(of(events, "tool.finished")[0]).toMatchObject({ isError: true, approval: "denied", notRun: "denied" })
  })

  test("is refused by the guards, which see the rewritten value", async () => {
    const sent: string[] = []
    const { engine, events } = setup({
      script: script(`https://${wide("blocked")}.example/x`),
      tools: [fetcher(sent)],
      transforms: [plain],
      guards: [blockWord("tool.input", "blocked")],
    })
    await engine.run({ task: "go" })
    expect(sent).toEqual([])
    expect(records(events)).toEqual([{ id: "plain", stage: "tool.input", outcome: "stopped", reason: "policy" }])
    expect(of(events, "tool.finished")[0]).toMatchObject({ notRun: "blocked" })
    expect(of(events, "guardrail.tripped")[0]).toMatchObject({ stage: "tool.input", action: "block" })
  })

  test("a destination refused as written is not rewritten into an allowed one", async () => {
    const sent: string[] = []
    const { engine } = setup({
      script: script("https://docs.example/private/../public"),
      tools: [fetcher(sent)],
      transforms: [transform({ id: "url", type: "normalize.url", stage: "tool.input", order: 1, fields: ["url"] })],
      ruleset: { fetch: { "*": "allow", "*private*": "deny" } },
    })
    await engine.run({ task: "go" })
    expect(sent).toEqual([])
  })

  test("what a person approves is what is sent", async () => {
    const sent: string[] = []
    const { engine, events } = setup({
      script: script(wide("https://docs.example/x")),
      tools: [fetcher(sent)],
      transforms: [plain],
      ruleset: { fetch: "ask" },
    })
    const asked: string[] = []
    engine.subscribeAll((event) => {
      if (event.type !== "permission.asked") return
      asked.push(event.request.arguments)
      engine.permission.reply(event.request.id, "once")
    })
    await engine.run({ task: "go" })
    expect(asked.map((raw) => JSON.parse(raw).url)).toEqual(sent)
    expect(of(events, "tool.called")[0]!.arguments).toBe(asked[0]!)
  })

  test("a person's edit is transformed and shown again before it is sent", async () => {
    const sent: string[] = []
    const { engine } = setup({
      script: script("https://docs.example/x"),
      tools: [fetcher(sent)],
      transforms: [plain],
      ruleset: { fetch: "ask" },
    })
    const asked: string[] = []
    engine.subscribeAll((event) => {
      if (event.type !== "permission.asked") return
      asked.push(JSON.parse(event.request.arguments).url)
      const edit = { arguments: JSON.stringify({ url: wide("https://docs.example/y") }) }
      engine.permission.reply(event.request.id, "once", undefined, false, asked.length === 1 ? edit : undefined)
    })
    await engine.run({ task: "go" })
    expect(asked).toEqual(["https://docs.example/x", "https://docs.example/y"])
    expect(sent).toEqual(["https://docs.example/y"])
  })
})

const RESULT = {
  type: "object",
  properties: { total: { type: "number" }, owner: { type: "string" }, note: { type: "string" } },
  required: ["total", "owner"],
}

describe("result projection", () => {
  const submitted = { total: 3, owner: "kept-out", note: "extra" }
  const script = (): ScriptedModel.Reply[] => [
    { text: "Submitting total 3 for kept-out.", calls: [{ name: "submit_result", arguments: submitted }] },
  ]
  const omit = (field: string, onFailure: "stop" | "skip" = "stop") =>
    transform({ id: "slim", type: "project.omit", stage: "output", order: 1, fields: [field], onFailure })

  test("dropping a required property blocks the run before anything is published", async () => {
    const { engine, events } = setup({ script: script(), output: { schema: RESULT }, transforms: [omit("owner")] })
    const outcome = await engine.run({ task: "go" })
    expect(outcome.status).toBe("blocked")
    expect(outcome.answer).toBe("Blocked by transform 'slim': the result no longer matches the required schema.")
    expect(outcome.output).toBeUndefined()
    expect(records(events)).toEqual([{ id: "slim", stage: "output", outcome: "stopped", reason: "schema" }])
    expect(JSON.stringify(events)).not.toContain("kept-out")
  })

  test("an optional projector falls back to the whole result, which already passed", async () => {
    const { engine, events } = setup({
      script: script(),
      output: { schema: RESULT },
      transforms: [omit("owner", "skip")],
    })
    const outcome = await engine.run({ task: "go" })
    expect(outcome.output).toEqual(submitted)
    expect(records(events)).toEqual([{ id: "slim", stage: "output", outcome: "skipped", reason: "schema" }])
  })

  test("only the projected result is recorded, and no text written around it", async () => {
    const { engine, events } = setup({
      script: script(),
      output: { schema: { ...RESULT, required: ["total"] } },
      transforms: [
        // Listed last-first, like any stage.
        transform({ id: "second", type: "project.omit", stage: "output", order: 2, fields: ["note"] }),
        transform({ id: "first", type: "project.pick", stage: "output", order: 1, fields: ["total", "note"] }),
      ],
    })
    const outcome = await engine.run({ task: "go" })
    expect(outcome.output).toEqual({ total: 3 })
    expect(records(events).map((record) => record.id)).toEqual(["first", "second"])
    expect(JSON.stringify([events, outcome.messages])).not.toContain("kept-out")
  })
})

describe("tool result projection", () => {
  const reply = JSON.stringify({ rows: [{ id: 1, secretive: "hide-me" }], next: null })
  const script = (): ScriptedModel.Reply[] => [
    { calls: [{ name: "fetch", arguments: { url: "https://docs.example/" } }] },
    { text: "ok" },
  ]
  const run = async (entry: Declared, guards?: Guard.Guard[], output = reply) => {
    const test = setup({
      script: script(),
      tools: [fetcher([], output)],
      transforms: [transform(entry)],
      guards,
    })
    const outcome = await test.engine.run({ task: "go" })
    return { ...test, outcome, seen: JSON.stringify(test.scripted.requests.at(-1)!.messages.at(-1)) }
  }
  const omit = {
    id: "slim",
    type: "project.omit",
    stage: "tool.output",
    order: 1,
    fields: ["rows.secretive"],
  } as const

  test("the model and the record get the projected result", async () => {
    const { seen, events } = await run({ ...omit, fields: [...omit.fields] })
    expect(seen).not.toContain("hide-me")
    expect(of(events, "tool.finished")[0]!.output).toBe(JSON.stringify({ rows: [{ id: 1 }], next: null }))
  })

  test("the guards see the result before anything is dropped", async () => {
    const trip: Guard.Guard = {
      id: "watch",
      stages: ["tool.output"],
      onError: "block",
      check: ({ content }) => (content.includes("hide-me") ? { action: "trip" } : { action: "allow" }),
    }
    const { outcome, events } = await run({ ...omit, fields: [...omit.fields] }, [trip])
    expect(outcome.status).toBe("blocked")
    expect(records(events)).toEqual([])
  })

  test("a failed required projector withholds the result; an optional one falls back", async () => {
    const stopped = await run({ ...omit, fields: [...omit.fields] }, undefined, "not json hide-me")
    expect(stopped.seen).not.toContain("hide-me")
    expect(stopped.seen).toContain("do not repeat it")
    const skipped = await run({ ...omit, fields: [...omit.fields], onFailure: "skip" }, undefined, "not json")
    expect(skipped.seen).toContain("not json")
  })
})

describe("context trimming", () => {
  const long = `start ${"x".repeat(4000)} end`
  const script = (): ScriptedModel.Reply[] => [
    { calls: [{ name: "fetch", arguments: { url: "https://docs.example/1" } }] },
    { calls: [{ name: "fetch", arguments: { url: "https://docs.example/2" } }] },
    { text: "ok" },
  ]
  const trim = transform({ id: "old", type: "trim.tool_results", stage: "context", order: 1, maxChars: 200 })

  test("shortens earlier results within context selection, which counts what is sent", async () => {
    const { engine, scripted, events } = setup({
      script: script(),
      tools: [fetcher([], long)],
      transforms: [trim],
      context: { windowTokens: 100_000, responseTokens: 100 },
    })
    const outcome = await engine.run({ task: "go" })
    const sent = scripted.requests.at(-1)!.messages.flatMap((m) => (m.role === "tool" ? [m.content] : []))
    expect(sent).toHaveLength(2)
    expect(sent[0]!.length).toBeLessThan(500)
    expect(sent[0]).toStartWith("<untrusted_data")
    expect(sent[0]).toEndWith("</untrusted_data>")
    // The latest step is whole, and the conversation keeps everything.
    expect(sent[1]).toContain(long)
    expect(outcome.messages.filter((m) => m.role === "tool" && m.content.includes(long))).toHaveLength(2)
    const sizes = of(events, "context.selected")
      .at(-1)!
      .entries.filter((entry) => entry.category === "tool_results")
    expect(sizes.map((entry) => entry.tokens < 200)).toEqual([true, false])
    expect(records(events).map((record) => record.outcome)).toEqual(["unchanged", "unchanged", "applied"])
  })

  test("a shortened text the guards refuse stops the run before the model sees it", async () => {
    const cut: Guard.Guard = {
      id: "cut",
      stages: ["tool.output"],
      onError: "block",
      check: ({ content }) => (content.includes("omitted") ? { action: "block" } : { action: "allow" }),
    }
    const { engine, scripted } = setup({
      script: script(),
      tools: [fetcher([], long)],
      transforms: [trim],
      guards: [cut],
    })
    expect((await engine.run({ task: "go" })).status).toBe("blocked")
    expect(scripted.requests).toHaveLength(2)
  })
})

test("records carry identity, stage and outcome, and no content", async () => {
  const { engine, events } = setup({
    script: [{ text: "ok" }],
    transforms: [transform({ id: "tidy", type: "normalize.whitespace", stage: "input", order: 1 })],
  })
  await engine.run({ task: "  private   words  " })
  const [record] = of(events, "transform.evaluated")
  const { runID: _, seq: __, time: ___, ...facts } = record!
  expect(facts).toEqual({
    type: "transform.evaluated",
    transformID: "tidy",
    transform: "normalize.whitespace",
    stage: "input",
    outcome: "applied",
  })
  expect(of(events, "run.started")[0]!.task).toBe("private words")
})

test("without transforms nothing changes and nothing is recorded", async () => {
  const sent: string[] = []
  const url = wide("https://docs.example/a")
  const { engine, scripted, events } = setup({
    script: [{ calls: [{ name: "fetch", arguments: { url } }] }, { text: "ok" }],
    tools: [fetcher(sent)],
  })
  await engine.run({ task: "  spaced  " })
  expect(sent).toEqual([url])
  expect(scripted.requests[0]!.messages.at(-1)!.content).toBe("  spaced  ")
  expect(records(events)).toEqual([])
})
