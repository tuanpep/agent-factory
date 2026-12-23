/** AGE-28: one approved provider switch, only before a run has produced or possibly done anything. */
import { describe, expect, test } from "bun:test"
import { z } from "zod"

import type { Event } from "@xone/contracts/event"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import { Model } from "../src/model"
import { AnthropicModel } from "../src/model/anthropic"
import { FallbackModel } from "../src/model/fallback"
import { OpenAIModel } from "../src/model/openai"
import { RetryModel } from "../src/model/retry"
import { ScriptedModel } from "../src/model/scripted"
import { Store } from "../src/store"
import { PostgresStore } from "../src/store/postgres"
import type { SwitchGate } from "../src/switch-gate"
import { Tool } from "../src/tool"
import { tmpDatabase, url } from "./lib/postgres"

const user: Model.Message[] = [{ role: "user", content: "hi" }]
const noWait = { attempts: 1, baseMs: 1, maxMs: 1, sleep: async () => {}, random: () => 0.5 }
const offline = () => new Model.Error("network", "offline")

function named(scripted: ReturnType<typeof ScriptedModel.create>, id: string): Model.Info {
  return { ...scripted.model, id, provider: `prv_${id}` }
}

const read = Tool.define({
  name: "look",
  description: "Look something up.",
  input: z.object({}),
  effect: "read",
  execute: async () => "found",
})

const lost = Tool.define({
  name: "send",
  description: "Send something.",
  input: z.object({}),
  execute: async () => {
    throw new Error("socket closed")
  },
})

interface Setup {
  primary: ScriptedModel.Reply[]
  first?: ScriptedModel.Reply[]
  second?: ScriptedModel.Reply[]
  /** Plain fallbacks instead of an approved switch. */
  plain?: boolean
  approve?: SwitchGate.Approve | null
  store?: Store.Store
  budget?: Agent.Budget
}

function setup(options: Setup) {
  const primary = ScriptedModel.create(options.primary)
  const first = ScriptedModel.create(options.first ?? [{ text: "from first" }])
  const second = ScriptedModel.create(options.second ?? [{ text: "from second" }])
  const store = options.store ?? Store.memory()
  const model = FallbackModel.wrap(
    RetryModel.wrap(named(primary, "primary"), noWait),
    [RetryModel.wrap(named(first, "first"), noWait), RetryModel.wrap(named(second, "second"), noWait)],
    { approved: !options.plain },
  )
  const engine = Engine.create({
    model,
    agents: Agent.registry([
      Agent.define({
        name: "a",
        description: "a",
        prompt: "p",
        tools: [read, lost],
        ...(options.budget ? { budget: options.budget } : {}),
      }),
    ]),
    store,
    ruleset: { "*": "allow" },
    permissionTimeoutMs: 1_000,
    ...(options.approve === null ? {} : { approveSwitch: options.approve ?? (async () => undefined) }),
  })
  const events: Event.Info[] = []
  const deltas: string[] = []
  engine.subscribeAll((event) => {
    if ("seq" in event) events.push(event)
    else if (event.type === "text.delta") deltas.push(event.delta)
  })
  const of = <T extends Event.Type>(type: T) => events.filter((event): event is Event.Of<T> => event.type === type)
  return { engine, store, primary, first, second, events, deltas, of }
}

describe("an approved provider switch", () => {
  test("switches once after the same target was retried, and the run stays on the alternative", async () => {
    const ctx = setup({
      primary: [{ error: offline() }, { error: offline() }],
      first: [{ calls: [{ name: "look", arguments: {} }] }, { text: "done" }],
    })
    const result = await ctx.engine.run({ task: "go" })
    expect(result.answer).toBe("done")
    expect(ctx.of("model.retried")).toMatchObject([{ model: "primary", provider: "prv_primary", attempt: 1 }])
    expect(ctx.of("model.switched")).toMatchObject([
      { from: "primary", to: "first", toProvider: "prv_first", reason: "network", approved: true },
    ])
    expect(ctx.of("step.finished").map((event) => [event.model, event.provider])).toEqual([
      ["first", "prv_first"],
      ["first", "prv_first"],
    ])
    expect(ctx.primary.requests).toHaveLength(2)
    expect(ctx.second.requests).toHaveLength(0)
  })

  test("makes no second switch when the alternative fails too", async () => {
    const ctx = setup({ primary: [{ error: offline() }, { error: offline() }], first: [{ error: offline() }] })
    const result = await ctx.engine.run({ task: "go" })
    expect(result.status).toBe("failed")
    expect(ctx.of("model.switched")).toHaveLength(1)
    expect(ctx.of("model.failed")).toMatchObject([{ model: "first", kept: "already_switched" }])
    expect(ctx.second.requests).toHaveLength(0)
  })

  test("tries the allowlist in order and takes the first alternative that passes the checks", async () => {
    const asked: string[] = []
    const ctx = setup({
      primary: [{ error: offline() }, { error: offline() }],
      approve: async ({ target }) => {
        asked.push(target.model)
        return target.model === "first" ? "destination_revoked" : undefined
      },
    })
    expect((await ctx.engine.run({ task: "go" })).answer).toBe("from second")
    expect(asked).toEqual(["first", "second"])
    expect(ctx.first.requests).toHaveLength(0)
  })

  test("stops when the destination is revoked", async () => {
    const ctx = setup({
      primary: [{ error: offline() }, { error: offline() }],
      approve: async () => "destination_revoked",
    })
    expect((await ctx.engine.run({ task: "go" })).status).toBe("failed")
    expect(ctx.of("model.switched")).toEqual([])
    expect(ctx.of("model.failed")).toMatchObject([{ model: "primary", kept: "destination_revoked" }])
    expect(ctx.first.requests).toHaveLength(0)
  })

  test("stops using the held alternative once it is revoked, without going back", async () => {
    let revoked = false
    const ctx = setup({
      primary: [{ error: offline() }, { error: offline() }],
      first: [{ calls: [{ name: "look", arguments: {} }] }],
      approve: async () => {
        const refusal = revoked ? "destination_revoked" : undefined
        revoked = true
        return refusal
      },
    })
    expect((await ctx.engine.run({ task: "go" })).status).toBe("failed")
    expect(ctx.of("model.failed")).toMatchObject([{ model: "first", kept: "destination_revoked", unsent: true }])
    expect(ctx.first.requests).toHaveLength(1)
    expect(ctx.primary.requests).toHaveLength(2)
  })

  // The same failure just before and just after the first thing the provider sent.
  test.each([
    ["before anything", {}, true],
    ["after a text delta", { text: "Sure" }, false],
    ["after a tool request began", { toolRequest: true as const }, false],
  ])("failing %s switches: %s", async (_name, observed, switches) => {
    const ctx = setup({ primary: [{ error: offline(), ...observed }, { error: offline() }] })
    const result = await ctx.engine.run({ task: "go" })
    expect(ctx.of("model.switched")).toHaveLength(switches ? 1 : 0)
    expect(result.status).toBe(switches ? "completed" : "failed")
    expect(ctx.first.requests).toHaveLength(switches ? 1 : 0)
    if (!switches) expect(ctx.of("model.failed")).toMatchObject([{ kept: "output_started" }])
  })

  test("never switches once the run has made a tool request", async () => {
    const ctx = setup({
      primary: [{ calls: [{ name: "look", arguments: {} }] }, { error: offline() }, { error: offline() }],
    })
    expect((await ctx.engine.run({ task: "go" })).status).toBe("failed")
    expect(ctx.of("model.failed")).toMatchObject([{ step: 2, kept: "run_has_output" }])
    expect(ctx.first.requests).toHaveLength(0)
  })

  test.each([false, true])("never switches while a write is unknown (plain fallbacks: %s)", async (plain) => {
    const ctx = setup({
      plain,
      primary: [{ calls: [{ name: "send", arguments: {} }] }, { error: offline() }, { error: offline() }],
    })
    expect((await ctx.engine.run({ task: "go" })).status).toBe("failed")
    expect(ctx.of("tool.finished")).toMatchObject([{ write: { state: "unknown" } }])
    expect(ctx.of("model.switched")).toEqual([])
    expect(ctx.first.requests).toHaveLength(0)
  })

  test("never switches in a later run of a session that holds an unknown write", async () => {
    const ctx = setup({
      primary: [
        { calls: [{ name: "send", arguments: {} }] },
        { text: "sent?" },
        { error: offline() },
        { error: offline() },
      ],
    })
    const session = await ctx.engine.createSession()
    await ctx.engine.run({ task: "go", sessionID: session.id })
    expect((await ctx.engine.run({ task: "and?", sessionID: session.id })).status).toBe("failed")
    expect(ctx.of("model.failed")).toMatchObject([{ kept: "write_unknown" }])
  })

  test.each([
    ["a rejected key", new Model.Error("auth", "no key", 401)],
    ["a denial", new Model.Error("provider", "not allowed", 403)],
    ["a refused request", new Model.Error("bad_request", "policy", 400)],
    ["a cancellation", new Model.Error("aborted", "stop")],
  ])("never switches after %s", async (_name, error) => {
    const ctx = setup({ primary: [{ error }, { error }] })
    await ctx.engine.run({ task: "go" })
    expect(ctx.of("model.switched")).toEqual([])
    expect(ctx.first.requests).toHaveLength(0)
  })

  test("never switches on a refusal the model answered with", async () => {
    const ctx = setup({ primary: [{ refusal: "I will not." }] })
    expect((await ctx.engine.run({ task: "go" })).stopReason).toBe("refusal")
    expect(ctx.first.requests).toHaveLength(0)
  })

  test("never switches without the host's checks", async () => {
    const ctx = setup({ primary: [{ error: offline() }, { error: offline() }], approve: null })
    expect((await ctx.engine.run({ task: "go" })).status).toBe("failed")
    expect(ctx.first.requests).toHaveLength(0)
  })

  test("never switches in a call that cannot record the switch", async () => {
    const primary = ScriptedModel.create([{ error: offline() }])
    const backup = ScriptedModel.create([{ text: "backup" }])
    const model = FallbackModel.wrap(named(primary, "primary"), [named(backup, "backup")], { approved: true })
    const switching = { held: async () => undefined, refuse: async () => undefined, revoked: async () => undefined }
    await expect(model.generate({ messages: user, switching })).rejects.toThrow("offline")
    expect(backup.requests).toHaveLength(0)
  })

  test("gives the host the spend the run has left", async () => {
    const seen: unknown[] = []
    const ctx = setup({
      primary: [{ error: offline() }, { error: offline() }],
      budget: { maxCost: 2, maxTokens: 5_000 },
      approve: async ({ remaining }) => {
        seen.push(remaining)
        return "budget"
      },
    })
    await ctx.engine.run({ task: "go" })
    expect(seen[0]).toEqual({ cost: 2, tokens: 5_000 })
    expect(ctx.first.requests).toHaveLength(0)
  })

  test("a title or judge call, which has no run, never switches", async () => {
    const primary = ScriptedModel.create([{ error: offline() }])
    const backup = ScriptedModel.create([{ text: "backup" }])
    const model = FallbackModel.wrap(named(primary, "primary"), [named(backup, "backup")], { approved: true })
    await expect(model.generate({ messages: user })).rejects.toThrow("offline")
    expect(backup.requests).toHaveLength(0)
  })
})

describe("plain fallbacks", () => {
  test("switch as before when nothing was observed", async () => {
    const ctx = setup({ plain: true, primary: [{ error: offline() }, { error: offline() }] })
    expect((await ctx.engine.run({ task: "go" })).answer).toBe("from first")
    expect(ctx.of("model.switched")[0]).not.toHaveProperty("approved")
    expect(ctx.of("model.failed")).toEqual([])
  })

  test("still switch after an earlier step whose writes are settled", async () => {
    const ctx = setup({
      plain: true,
      primary: [{ calls: [{ name: "look", arguments: {} }] }, { error: offline() }, { error: offline() }],
    })
    expect((await ctx.engine.run({ task: "go" })).answer).toBe("from first")
  })

  // Before AGE-28 these switched: nothing had been shown, but the provider had begun a reply.
  test("do not switch once a tool request began to arrive, even if the retry then fails silently", async () => {
    const ctx = setup({ plain: true, primary: [{ error: offline(), toolRequest: true }, { error: offline() }] })
    expect((await ctx.engine.run({ task: "go" })).status).toBe("failed")
    expect(ctx.first.requests).toHaveLength(0)
  })
})

const sse = (events: string[]) => new Response(events.join(""), { headers: { "content-type": "text/event-stream" } })

const chunk = (delta: object) =>
  `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 0, model: "m", choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`
const broken = `data: ${JSON.stringify({ error: { message: "upstream failed", type: "server_error" } })}\n\n`

const frame = (name: string, data: object) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`
const start = frame("message_start", {
  type: "message_start",
  message: {
    id: "m",
    type: "message",
    role: "assistant",
    model: "m",
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 0 },
  },
})
const failed = frame("error", { type: "error", error: { type: "overloaded_error", message: "upstream failed" } })

describe("an adapter reports the first observable event of a stream", () => {
  const adapters = {
    openai: (baseURL: string) => OpenAIModel.create({ apiKey: "k", model: "m", baseURL, maxTokens: 10 }),
    anthropic: (baseURL: string) => AnthropicModel.create({ apiKey: "k", model: "m", baseURL, maxTokens: 10 }),
  }
  const cases: [keyof typeof adapters, string, string[], boolean][] = [
    ["openai", "only a role", [chunk({ role: "assistant", content: "" }), broken], true],
    [
      "openai",
      "a tool request",
      [chunk({ tool_calls: [{ index: 0, id: "1", function: { name: "look" } }] }), broken],
      false,
    ],
    ["openai", "a refusal", [chunk({ refusal: "I" }), broken], false],
    ["openai", "reasoning", [chunk({ reasoning_content: "Hmm" }), broken], false],
    ["anthropic", "only the message start", [start, failed], true],
    [
      "anthropic",
      "a tool request",
      [
        start,
        frame("content_block_start", {
          type: "content_block_start",
          index: 0,
          content_block: { type: "tool_use", id: "1", name: "look", input: {} },
        }),
        failed,
      ],
      false,
    ],
  ]

  test.each(cases)("%s: %s", async (kind, _name, events, switches) => {
    using server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => sse(events) })
    const backup = ScriptedModel.create([{ text: "backup" }])
    const model = FallbackModel.wrap(adapters[kind](`http://127.0.0.1:${server.port}`), [backup.model])
    const result = await model.stream!({ messages: user }, () => {}).catch((cause: unknown) => cause)
    expect(backup.requests).toHaveLength(switches ? 1 : 0)
    if (!switches) expect(result).toBeInstanceOf(Model.Error)
  })
})

describe.skipIf(!url)("an approved provider switch on PostgreSQL", () => {
  test("stores the switch and keeps the run on the alternative", async () => {
    await using database = await tmpDatabase()
    const store = await PostgresStore.open(database.url)
    const ctx = setup({
      store,
      primary: [{ error: offline() }, { error: offline() }],
      first: [{ calls: [{ name: "look", arguments: {} }] }, { text: "done" }],
    })
    const result = await ctx.engine.run({ task: "go" })
    expect(result.answer).toBe("done")
    expect((await store.events(ctx.events[0]!.runID)).filter((event) => event.type === "model.switched")).toMatchObject(
      [{ approved: true, toProvider: "prv_first" }],
    )
    expect(ctx.primary.requests).toHaveLength(2)
    await store.close()
  })
})
