import { describe, expect, spyOn, test } from "bun:test"
import { z } from "zod"

import type { Event } from "@xone/contracts/event"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import { Guard } from "../src/guard"
import { Guardrail } from "../src/guardrail"
import type { Model } from "../src/model"
import { ScriptedModel } from "../src/model/scripted"
import { Prompts } from "../src/prompts"
import { Redact } from "../src/redact"
import { Store } from "../src/store"
import { Tool } from "../src/tool"

// Synthetic values only. `MARK` is the part no surface may show, even partly.
const SECRET = "sk-synthetic-AGE8-canary-000111222"
const MARK = "canary-000"

const secrets = Guardrail.compile(
  {
    type: "secrets",
    action: "redact",
    formats: ["sk"],
    stages: ["output", "tool.input", "tool.output"],
    onError: "block",
  },
  { id: "secrets" },
)

/** A check that needs the whole answer, such as a classifier. */
const whole: Guard.Guard = { id: "whole", stages: ["output"], onError: "block", check: () => ({ action: "allow" }) }

const schema = {
  type: "object",
  properties: {
    decision: { type: "string", enum: ["approve", "review"] },
    detail: {
      type: "object",
      properties: { notes: { type: "array", items: { type: "string" } } },
      required: ["notes"],
      additionalProperties: false,
    },
  },
  required: ["decision", "detail"],
  additionalProperties: false,
}
const valid = { decision: "review", detail: { notes: ["a claim"] } }
const submit = (value: object, text?: string): ScriptedModel.Reply => ({
  ...(text === undefined ? {} : { text }),
  calls: [{ name: "submit_result", arguments: value }],
})

interface Setup {
  script?: ScriptedModel.Reply[]
  model?: Model.Info
  guards?: Guard.Guard[]
  output?: Agent.Info["output"]
  tools?: Tool.Info[]
  maxSteps?: number
  budget?: Agent.Budget
  knownSecrets?: () => readonly string[]
  redact?: boolean
  toolOutputMaxChars?: number
  workspaceFiles?: (runID: string) => Promise<{ filename: string; mediaType?: string }[]>
}

async function run(setup: Setup) {
  const scripted = ScriptedModel.create(setup.script ?? [])
  const memory = Store.memory()
  const checkpoints: unknown[] = []
  const store: Store.Store = {
    ...memory,
    checkpoint: (runID, snapshot) => {
      checkpoints.push(structuredClone(snapshot))
      return memory.checkpoint(runID, snapshot)
    },
  }
  const stream: Event.Streamed[] = []
  const logs: unknown[] = []
  const spies = (["error", "warn", "log", "info"] as const).map((level) =>
    spyOn(console, level).mockImplementation((...args) => void logs.push(args.map(String))),
  )
  const ephemeral = setup.redact ? Redact.ephemeral(() => [SECRET]) : undefined
  const engine = Engine.create({
    model: setup.model ?? scripted.model,
    agents: Agent.registry([
      Agent.define({
        name: "assistant",
        description: "Does tasks.",
        prompt: "You help.",
        tools: setup.tools ?? [],
        maxSteps: setup.maxSteps ?? 6,
        output: setup.output,
        budget: setup.budget,
      }),
    ]),
    store,
    ruleset: { "*": "allow" },
    permissionTimeoutMs: 60_000,
    guards: setup.guards,
    toolOutputMaxChars: setup.toolOutputMaxChars,
    knownSecrets: setup.knownSecrets,
    workspaceFiles: setup.workspaceFiles,
    ...(ephemeral ? { redactEphemeral: ephemeral.redact, flushEphemeral: ephemeral.flush } : {}),
  })
  engine.subscribeAll((event) => stream.push(event))
  const done = await engine.run({ task: "Review the claim." })
  spies.forEach((spy) => spy.mockRestore())
  const info = await store.get(done.runID)
  const events = await store.events(done.runID)
  const messages = await store.messages(done.runID)
  const deltas = stream.flatMap((event) => (event.type === "text.delta" ? [event.delta] : [])).join("")
  return {
    info: info!,
    events,
    messages,
    checkpoints,
    deltas,
    stream,
    requests: scripted.requests,
    /** Every place the run's content reaches. The model's later requests carry the earlier replies. */
    surfaces: JSON.stringify({
      stream,
      deltas,
      info,
      events,
      messages,
      checkpoints,
      logs,
      requests: scripted.requests,
    }),
  }
}

const of = <T extends Event.Info["type"]>(events: Event.Info[], type: T) =>
  events.filter((event): event is Event.Of<T> => event.type === type)

/** A streaming model that sends `text` in small pieces and then asks for `calls`. */
function streaming(replies: ScriptedModel.Reply[], size = 3): Model.Info {
  const scripted = ScriptedModel.create(replies)
  return {
    id: "scripted",
    generate: scripted.model.generate,
    async stream(request, onDelta) {
      const response = await scripted.model.generate(request)
      const text = response.message.content ?? ""
      for (let at = 0; at < text.length; at += size) onDelta(text.slice(at, at + size))
      return response
    },
  }
}

const echo = Tool.define({
  name: "echo",
  description: "Echo.",
  input: z.object({ text: z.string() }),
  execute: async (input) => input.text,
})

describe("a structured result", () => {
  test("is redacted in nested fields everywhere, and stays valid", async () => {
    const ctx = await run({
      script: [submit({ decision: "review", detail: { notes: ["ok", `key ${SECRET}`, `line\n${SECRET}`] } })],
      output: { schema },
      guards: [secrets],
    })
    expect(ctx.info.status).toBe("completed")
    expect(ctx.info.output).toEqual({ decision: "review", detail: { notes: ["ok", "key ***", "line\n***"] } })
    expect(ctx.surfaces).not.toContain(MARK)
  })

  test("is redacted for known secrets before it is checked again", async () => {
    const strict = { ...schema, properties: { ...schema.properties, code: { type: "string", pattern: "^sk-" } } }
    const ctx = await run({
      script: [submit({ ...valid, code: SECRET })],
      output: { schema: strict },
      knownSecrets: () => [SECRET],
    })
    expect(ctx.info).toMatchObject({ status: "failed" })
    expect(ctx.info.output).toBeUndefined()
    expect(ctx.surfaces).not.toContain(MARK)
  })

  test("that redaction breaks ends the run with a safe failure", async () => {
    const coded = {
      type: "object",
      properties: { code: { type: "string", minLength: 10 } },
      required: ["code"],
      additionalProperties: false,
    }
    const ctx = await run({
      script: [submit({ code: SECRET }), submit({ code: "never reached" })],
      output: { schema: coded },
      guards: [secrets],
    })
    expect(ctx.info.status).toBe("failed")
    expect(ctx.info.output).toBeUndefined()
    expect(ctx.info.answer).toContain("redact")
    expect(ctx.requests).toHaveLength(1)
    expect(ctx.surfaces).not.toContain(MARK)
  })

  test("is blocked by an output guard", async () => {
    const block = Guardrail.compile(
      {
        type: "pattern",
        action: "block",
        regex: [],
        words: ["forbidden"],
        caseSensitive: false,
        onError: "block",
        stages: ["output"],
      },
      { id: "block" },
    )
    const ctx = await run({
      script: [submit({ decision: "review", detail: { notes: ["a forbidden note"] } })],
      output: { schema },
      guards: [block],
    })
    expect(ctx.info.status).toBe("blocked")
    expect(ctx.info.output).toBeUndefined()
    expect(ctx.surfaces).not.toContain("forbidden note")
  })

  test("keeps no invalid attempt, neither its arguments nor the input its error quotes", async () => {
    const invalid = { decision: SECRET, [SECRET]: 1, detail: { notes: [SECRET] } }
    const ctx = await run({ script: [submit(invalid), submit(invalid)], output: { schema } })
    expect(ctx.info.status).toBe("failed")
    expect(ctx.requests).toHaveLength(2)
    expect(ctx.surfaces).not.toContain(MARK)
  })

  test("keeps no raw text when the reply is malformed JSON until retries run out", async () => {
    const broken = `{"decision": "${SECRET}`
    const model: Model.Info = {
      id: "broken",
      generate: async () => ({
        message: {
          role: "assistant",
          content: null,
          toolCalls: [{ id: "c1", name: "submit_result", arguments: broken }],
        },
        finishReason: "tool_calls",
        usage: null,
      }),
    }
    const ctx = await run({ model, output: { schema } })
    expect(ctx.info.status).toBe("failed")
    expect(ctx.surfaces).not.toContain(MARK)
  })

  test("is never taken from the reply text", async () => {
    const text = JSON.stringify({ decision: "maybe", note: "raw-invalid" })
    const ctx = await run({ script: [{ text }, { text }], output: { schema } })
    expect(ctx.info.status).toBe("failed")
    expect(ctx.info.answer).not.toContain("raw-invalid")
    expect(JSON.stringify(ctx.events)).not.toContain("raw-invalid")
  })

  test("does not ask for another attempt once the token budget is spent", async () => {
    const ctx = await run({
      script: [{ text: "Done." }, submit(valid)],
      output: { schema },
      budget: { maxTokens: 1 },
    })
    expect(ctx.info.stopReason).toBe("tokens")
    expect(ctx.requests).toHaveLength(1)
  })
})

describe("replies that are not the final answer", () => {
  test("record redacted tool arguments and step text", async () => {
    const ctx = await run({
      script: [{ text: `Using ${SECRET}`, calls: [{ name: "echo", arguments: { text: SECRET } }] }, { text: "Done." }],
      tools: [echo],
      guards: [secrets],
    })
    expect(ctx.info.status).toBe("completed")
    expect(ctx.surfaces).not.toContain(MARK)
  })

  test("withhold the arguments of a call a guard blocked", async () => {
    const block = Guardrail.compile(
      {
        type: "secrets",
        action: "block",
        formats: ["sk"],
        stages: ["tool.input"],
        onError: "block",
      },
      { id: "block" },
    )
    const ctx = await run({
      script: [{ calls: [{ name: "echo", arguments: { text: SECRET } }] }, { text: "Done." }],
      tools: [echo],
      guards: [block],
    })
    expect(ctx.surfaces).not.toContain(MARK)
  })

  test("run the tool with the arguments the guards left, and record them", async () => {
    const seen: string[] = []
    const record = Tool.define({
      name: "record",
      description: "Record.",
      input: z.object({ text: z.string() }),
      execute: async (input) => (seen.push(input.text), "ok"),
    })
    const ctx = await run({
      script: [{ calls: [{ name: "record", arguments: { text: `pay ${SECRET}` } }] }, { text: "Done." }],
      tools: [record],
      guards: [secrets],
    })
    expect(seen).toEqual(["pay ***"])
    expect(of(ctx.events, "tool.called")[0]!.arguments).toBe(JSON.stringify({ text: "pay ***" }))
  })

  test("do not stream text a whole-answer check has not passed", async () => {
    const block: Guard.Guard = {
      id: "judge",
      stages: ["output"],
      onError: "block",
      check: (input) => (input.content.includes(MARK) ? { action: "block", reason: "no" } : { action: "allow" }),
    }
    const ctx = await run({
      model: streaming([{ text: `Using ${SECRET}`, calls: [{ name: "echo", arguments: { text: "a" } }] }]),
      tools: [echo],
      guards: [block],
    })
    expect(ctx.info.status).toBe("blocked")
    expect(ctx.surfaces).not.toContain(MARK)
  })

  test("never stream part of a split secret", async () => {
    for (const guards of [[secrets], [secrets, whole], [whole, secrets]]) {
      const ctx = await run({ model: streaming([{ text: `The key is ${SECRET} now.` }], 1), guards })
      expect(ctx.deltas).toBe("The key is *** now.")
      expect(ctx.surfaces).not.toContain("sk-s")
    }
    const known = await run({
      model: streaming([{ text: `The key is ${SECRET} now.` }], 1),
      knownSecrets: () => [SECRET],
      redact: true,
    })
    expect(known.deltas).toBe("The key is *** now.")
    expect(known.surfaces).not.toContain("sk-s")
  })

  test("drop provider reasoning that carries a secret", async () => {
    const ctx = await run({
      script: [{ text: "Done.", extraContent: { reasoning_content: `The key is ${SECRET}` } }],
      guards: [secrets],
    })
    expect(ctx.surfaces).not.toContain(MARK)
  })

  test("do not repeat content in a guardrail or model failure reason", async () => {
    const judge: Guard.Guard = {
      id: "judge",
      stages: ["output"],
      onError: "block",
      check: (input) => ({ action: "block", reason: `Found ${input.content}` }),
    }
    const ctx = await run({ script: [{ text: SECRET }], guards: [secrets, judge] })
    expect(ctx.surfaces).not.toContain(MARK)
    const failed = await run({
      script: [{ error: new (await import("../src/model")).Model.Error("bad_request", `Bad input: ${SECRET}`) }],
      knownSecrets: () => [SECRET],
    })
    expect(failed.surfaces).not.toContain(MARK)
  })
})

describe("a failed call", () => {
  const failing = (output: string) =>
    Tool.define({
      name: "fail",
      description: "Fail.",
      input: z.object({}),
      execute: async () => {
        throw new Tool.Error(output)
      },
    })

  test("is redacted before it is shortened", async () => {
    // The kept head ends five characters into the key: too few for the format to match once it has been cut.
    const ctx = await run({
      script: [{ calls: [{ name: "fail", arguments: {} }] }, { text: "Done." }],
      tools: [failing(`${"a".repeat(26)} ${SECRET} ${"b".repeat(60)}`)],
      guards: [secrets],
      toolOutputMaxChars: 80,
    })
    expect(ctx.surfaces).not.toContain("sk-s")
  })

  test("is blocked whole when a rule would stop it before a redactor has seen all of it", async () => {
    const block = Guardrail.compile(
      {
        type: "pattern",
        action: "block",
        regex: [],
        words: ["forbidden"],
        caseSensitive: false,
        onError: "block",
        stages: ["tool.output"],
      },
      { id: "block" },
    )
    const search = Tool.define({
      name: "search",
      description: "Search.",
      input: z.object({}),
      execute: async () => `${"a".repeat(33)} ${SECRET} ${"b".repeat(20)} forbidden ${"c".repeat(60)}`,
    })
    const ctx = await run({
      script: [{ calls: [{ name: "search", arguments: {} }] }, { text: "Done." }],
      tools: [search],
      guards: [block, secrets],
      toolOutputMaxChars: 80,
    })
    expect(of(ctx.events, "tool.finished")[0]!.output).toContain("Blocked by guardrail")
    expect(ctx.surfaces).not.toContain("sk-s")
  })

  test("does not quote refused arguments", async () => {
    const strict = Tool.define({
      name: "strict",
      description: "Strict.",
      input: z.strictObject({ id: z.string() }),
      execute: async () => "ok",
    })
    const ctx = await run({
      script: [{ calls: [{ name: "strict", arguments: { id: "1", [SECRET]: 1 } }] }, { text: "Done." }],
      tools: [strict],
      guards: [secrets],
    })
    expect(of(ctx.events, "tool.finished")[0]!.isError).toBe(true)
    expect(ctx.surfaces).not.toContain(MARK)
  })

  test("keeps no citation of a redacted result", async () => {
    const search = Tool.define({
      name: "search",
      description: "Search.",
      input: z.object({}),
      execute: async () => ({
        output: `key ${SECRET}`,
        citations: [
          {
            knowledgeBaseID: "kb_1",
            knowledgeBaseName: "Policy",
            documentID: "kdoc_1",
            documentName: "d.txt",
            chunkIndex: 0,
            text: `key ${SECRET}`,
          },
        ],
      }),
    })
    const ctx = await run({
      script: [{ calls: [{ name: "search", arguments: {} }] }, { text: "Done." }],
      tools: [search as Tool.Info],
      guards: [secrets],
    })
    expect(ctx.surfaces).not.toContain(MARK)
  })
})

describe("a refusal", () => {
  const refusing = (content: string | null, extra: Partial<Model.Response> = {}): Model.Info => ({
    id: "refusing",
    generate: async () => ({
      message: { role: "assistant", content },
      finishReason: "refusal",
      usage: null,
      ...extra,
    }),
  })

  test("is reported as a refusal, not as an empty or invalid result", async () => {
    for (const output of [undefined, { schema }]) {
      const ctx = await run({ model: refusing(null, { refusal: "I cannot help with that." }), output })
      expect(ctx.info).toMatchObject({ status: "failed", stopReason: "refusal" })
      expect(ctx.info.answer).toContain("refused")
      expect(ctx.info.answer).toContain("I cannot help with that.")
      expect(ctx.info.output).toBeUndefined()
      expect(ctx.info.steps).toBe(1)
    }
  })

  test("is checked like any other text", async () => {
    const ctx = await run({ model: refusing(`I will not repeat ${SECRET}`), guards: [secrets] })
    expect(ctx.info.stopReason).toBe("refusal")
    expect(ctx.surfaces).not.toContain(MARK)
  })
})

describe("a required file", () => {
  const output = {
    schema,
    files: [
      { name: "report.pdf", mediaType: "application/pdf", required: true },
      { name: "report.pdf", mediaType: "application/pdf", required: true },
    ],
  }

  test("that is missing gives one warning and keeps the decision", async () => {
    const ctx = await run({ script: [submit(valid), { text: "I cannot make it." }], output })
    expect(ctx.info).toMatchObject({ status: "completed", output: valid })
    expect(ctx.info.warnings).toEqual(["Required output file 'report.pdf' is missing."])
  })

  test("is not asked for when no step is left, so the decision is kept", async () => {
    const ctx = await run({ script: [submit(valid)], output, maxSteps: 1 })
    expect(ctx.info).toMatchObject({ status: "completed", output: valid })
    expect(ctx.info.warnings).toHaveLength(1)
  })
})

test("a model-written session title is screened like an answer", async () => {
  const blocking: Guard.Guard = {
    id: "judge",
    stages: ["output"],
    onError: "block",
    check: (input) => (input.content.includes("forbidden") ? { action: "block" } : { action: "allow" }),
  }
  for (const [reply, expected] of [
    [`Claim for ${SECRET}`, "Claim for ***"],
    ["A forbidden title", "Review the claim."],
  ]) {
    const store = Store.memory()
    const model: Model.Info = {
      id: "titles",
      generate: async (request) => ({
        message: { role: "assistant", content: request.messages[0]!.content === Prompts.TITLE ? reply! : "Done." },
        finishReason: "stop",
        usage: null,
      }),
    }
    const engine = Engine.create({
      model,
      agents: Agent.registry([Agent.define({ name: "assistant", prompt: "You help.", tools: [], description: "" })]),
      store,
      titles: true,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
      guards: [secrets, blocking],
    })
    const session = await engine.createSession({})
    await engine.run({ task: "Review the claim.", sessionID: session.id })
    await Bun.sleep(50)
    expect((await store.getSession(session.id))!.title).toBe(expected!)
  }
})
