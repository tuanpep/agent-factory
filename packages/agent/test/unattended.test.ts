import { describe, expect, test } from "bun:test"

import type { Event } from "@xone/contracts/event"
import type { Run } from "@xone/contracts/run"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import type { Model } from "../src/model"
import { ScriptedModel } from "../src/model/scripted"
import { Permission } from "../src/permission"
import { Store } from "../src/store"
import { equip, type Template, testTools } from "./lib/tools"

const assistant: Template = {
  name: "assistant",
  description: "Does tasks.",
  prompt: "You help.",
  tools: "*",
  maxSteps: 5,
}

const write = { calls: [{ name: "write_file", arguments: { filename: "r.md", content: "# hi" } }] }

function setup(
  script: ScriptedModel.Reply[],
  { agents = [assistant], ...options }: Partial<Omit<Engine.Options, "agents">> & { agents?: Template[] } = {},
) {
  const scripted = ScriptedModel.create(script)
  const tools = testTools()
  const engine = Engine.create({
    model: scripted.model,
    agents: Agent.registry(equip(agents, tools.list)),
    store: Store.memory(),
    ruleset: { "*": "allow", write_file: "ask" },
    permissionTimeoutMs: 60_000,
    ...options,
  })
  const events: Event.Info[] = []
  engine.subscribeAll((event) => {
    if ("seq" in event) events.push(event)
  })
  return { engine, scripted, files: tools.files, events }
}

function finished(engine: Engine.Engine, runID: string) {
  return new Promise<void>((resolve) =>
    engine.subscribe(runID, 0, (event) => {
      if (event.type === "run.finished") resolve()
    }),
  )
}

describe("unattended runs", () => {
  test("a background ask of an owned agent waits instead of rejecting", async () => {
    const ctx = setup([write, { text: "Written." }], {
      ownedWait: () => true,
      unattendedWaitMs: 60_000,
    })
    const started = await ctx.engine.start({
      task: "write",
      origin: { kind: "cron", triggerID: "trg_1" },
      userID: "usr_a",
    })
    let waitID = ""
    for (let attempt = 0; attempt < 100 && !waitID; attempt++) {
      waitID = (await ctx.engine.pendingWaits({ id: "usr_a", admin: false }))[0]?.id ?? ""
      if (!waitID) await Bun.sleep(5)
    }
    expect(waitID).not.toBe("")
    expect(ctx.events.find((event) => event.type === "permission.replied")).toBeUndefined()
    await ctx.engine.answer(waitID, { action: "once" }, { id: "usr_a", admin: false })
    await finished(ctx.engine, started.id)
    expect(ctx.files.get("r.md")).toBe("# hi")
  })

  test("a cron run records its origin and rejects a permission ask immediately with feedback", async () => {
    const ctx = setup([write, { text: "Not written." }], { permissionTimeoutMs: 50 })
    const origin = { kind: "cron" as const, triggerID: "trg_1" }
    const result = await ctx.engine.run({ task: "write", origin })

    expect(ctx.files.has("r.md")).toBe(false)
    expect(result.status).toBe("completed")
    expect(await ctx.engine.store.get(result.runID)).toMatchObject({ origin })
    expect(result.messages.at(-2)).toMatchObject({
      role: "tool",
      content: `The user rejected this action: ${Permission.UNATTENDED_REJECTION}`,
    })
    expect(ctx.events.find((event) => event.type === "permission.replied")).toMatchObject({
      reply: "reject",
      timedOut: false,
      unattended: true,
      message: Permission.UNATTENDED_REJECTION,
    })
  })

  test("wait leaves the ask open for a reply in an unattended run", async () => {
    const ctx = setup([write, { text: "Written." }], {
      permissionTimeoutMs: 5000,
      unattendedOnAsk: "wait",
    })
    ctx.engine.subscribeAll((event) => {
      if (event.type === "permission.asked") void ctx.engine.permission.reply(event.request.id, "once")
    })
    const result = await ctx.engine.run({
      task: "write",
      origin: { kind: "webhook", triggerID: "trg_1" },
    })

    expect(result.status).toBe("completed")
    expect(ctx.files.get("r.md")).toBe("# hi")
    const replied = ctx.events.find((event) => event.type === "permission.replied")
    expect(replied).toMatchObject({ reply: "once", timedOut: false })
    expect(replied).not.toHaveProperty("unattended")
  })

  test("chat and api runs still wait for a reply by default", async () => {
    for (const origin of [{ kind: "chat" as const }, { kind: "api" as const }]) {
      const ctx = setup([write, { text: "Written." }], { permissionTimeoutMs: 5000 })
      ctx.engine.subscribeAll((event) => {
        if (event.type === "permission.asked") void ctx.engine.permission.reply(event.request.id, "once")
      })
      const result = await ctx.engine.run({ task: "write", origin })
      expect(result.status).toBe("completed")
      expect(ctx.files.get("r.md")).toBe("# hi")
      expect(ctx.events.find((event) => event.type === "permission.replied")).not.toHaveProperty("unattended")
    }
  })

  test("an unattended ask_user question ends immediately and tells the model", async () => {
    const ctx = setup([{ calls: [{ name: "ask_user", arguments: { question: "Proceed?" } }] }, { text: "Done." }], {
      permissionTimeoutMs: 50,
    })
    const result = await ctx.engine.run({ task: "ask", origin: { kind: "agent_key", keyID: "key_1" } })

    expect(result.status).toBe("completed")
    expect(ctx.events.find((event) => event.type === "input.replied")).toMatchObject({
      answer: null,
      timedOut: false,
      unattended: true,
    })
    expect(ctx.events.find((event) => event.type === "tool.finished" && event.tool === "ask_user")).toMatchObject({
      output: Permission.UNATTENDED_ANSWER,
      isError: false,
    })
    expect(ctx.scripted.requests[1]!.messages.at(-1)).toMatchObject({
      role: "tool",
      content: Permission.UNATTENDED_ANSWER,
    })
  })

  test("a subagent inherits its parent's origin and unattended policy", async () => {
    const leadScripted = ScriptedModel.create([
      {
        calls: [
          {
            name: "task",
            arguments: { agent: "worker", description: "work", prompt: "write" },
          },
        ],
      },
      { text: "Lead done." },
    ])
    const workerScripted = ScriptedModel.create([write, { text: "Worker done." }])
    const routed: Model.Info = {
      id: "scripted",
      generate: (request) =>
        (String(request.messages[0]?.content ?? "").startsWith("Worker.")
          ? workerScripted
          : leadScripted
        ).model.generate(request),
    }
    const tools = testTools()
    const engine = Engine.create({
      model: routed,
      agents: Agent.registry(
        equip(
          [
            { name: "lead", description: "Leads.", prompt: "Lead.", tools: [], subagents: ["worker"] },
            { name: "worker", description: "Worker.", prompt: "Worker.", tools: ["write_file"], mode: "subagent" },
          ],
          tools.list,
        ),
      ),
      store: Store.memory(),
      ruleset: { "*": "allow", write_file: "ask" },
      permissionTimeoutMs: 50,
    })
    const events: Event.Info[] = []
    engine.subscribeAll((event) => {
      if ("seq" in event) events.push(event)
    })
    const origin = { kind: "cron" as const, triggerID: "trg_1" }
    const result = await engine.run({ task: "go", origin })

    expect(result.status).toBe("completed")
    const started = events.find((event) => event.type === "subagent.started")
    if (!started || started.type !== "subagent.started") throw new Error("Expected a subagent run")
    expect(await engine.store.get(started.childRunID)).toMatchObject({ origin })
    expect(tools.files.has("r.md")).toBe(false)
    expect(
      events.find((event) => event.type === "permission.replied" && event.runID === started.childRunID),
    ).toMatchObject({ reply: "reject", unattended: true })
  })
})

describe("recovered runs", () => {
  /**
   * Starts a run on a process that stops renewing its lease and takes it over with another. The first one finishes one
   * step, so there is a checkpoint to resume, and its next model call never returns: only the second one asks.
   */
  async function recovered(origin: Run.Origin, script: ScriptedModel.Reply[] = [write, { text: "Ended." }]) {
    const store = Store.memory()
    const tools = testTools()
    const boot = (model: Model.Info, extra: Partial<Engine.Options> = {}) =>
      Engine.create({
        model,
        agents: Agent.registry(equip([assistant], tools.list)),
        store,
        ruleset: { "*": "allow", write_file: "ask" },
        permissionTimeoutMs: 60_000,
        ...extra,
      })
    const asking = Promise.withResolvers<void>()
    const step = ScriptedModel.create([{ calls: [{ name: "list_files", arguments: {} }] }]).model
    let calls = 0
    const first = boot(
      {
        id: "scripted",
        generate: (request) => (calls++ ? (asking.resolve(), new Promise<never>(() => {})) : step.generate(request)),
      },
      { store: { ...store, heartbeat: (id) => store.heartbeat(id, 0) } },
    )
    const run = await first.start({ task: "write", origin })
    await asking.promise
    const second = boot(ScriptedModel.create(script).model)
    const events: Event.Info[] = []
    const asked = Promise.withResolvers<void>()
    const ended = Promise.withResolvers<void>()
    second.subscribeAll((event) => {
      if (!("seq" in event)) return
      events.push(event)
      if (event.type === "permission.asked" || event.type === "input.requested") asked.resolve()
      if (event.type === "run.finished") ended.resolve()
    })
    expect(await second.recover({ resume: true })).toMatchObject({ resumed: [run.id] })
    return { engine: second, events, files: tools.files, asked: asked.promise, ended: ended.promise }
  }

  const refused: [string, Run.Origin][] = [
    ["an A2A run", { kind: "a2a", canAnswer: false }],
    ["an MCP run whose client could not be asked", { kind: "mcp", canAnswer: false }],
    ["an MCP run whose client's connection is gone", { kind: "mcp", canAnswer: true }],
  ]

  test.each(refused)("%s is refused at once", async (_, origin) => {
    const ctx = await recovered(origin)
    await ctx.ended

    expect(ctx.files.has("r.md")).toBe(false)
    expect(ctx.events.find((event) => event.type === "permission.replied")).toMatchObject({
      reply: "reject",
      timedOut: false,
      unattended: true,
    })
  })

  test("a question ends at once when nobody can answer it", async () => {
    const ctx = await recovered({ kind: "a2a", canAnswer: false }, [
      { calls: [{ name: "ask_user", arguments: { question: "Proceed?" } }] },
      { text: "Done." },
    ])
    await ctx.ended

    expect(ctx.events.find((event) => event.type === "input.replied")).toMatchObject({
      answer: null,
      unattended: true,
    })
  })

  const waiting: [string, Run.Origin][] = [
    ["a Chat run", { kind: "chat" }],
    ["an A2A run whose caller can answer", { kind: "a2a", canAnswer: true }],
    ["an A2A run stored without the fact", { kind: "a2a" }],
    ["an MCP run stored without the fact", { kind: "mcp" }],
  ]

  test.each(waiting)("%s still waits for its person", async (_, origin) => {
    const ctx = await recovered(origin)
    await ctx.asked

    const request = ctx.events.find((event) => event.type === "permission.asked")!.request
    expect(ctx.events.some((event) => event.type === "permission.replied")).toBe(false)
    ctx.engine.permission.reply(request.id, "once")
    await ctx.ended
    expect(ctx.files.get("r.md")).toBe("# hi")
  })
})
