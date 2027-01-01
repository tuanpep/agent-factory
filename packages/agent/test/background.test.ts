import { describe, expect, test } from "bun:test"

import type { Event } from "@xone/contracts/event"
import { RunTimeline } from "@xone/contracts/run-timeline"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import type { Model } from "../src/model"
import { ScriptedModel } from "../src/model/scripted"
import { Store } from "../src/store"
import { equip, type Template, testTools } from "./lib/tools"

const usage = (total: number) => ({ input: total, output: 0, total, cached: 0, cost: 0 })

const start = (prompt: string, mode = "background", agent = "researcher") => ({
  name: "task",
  arguments: { agent, description: "work", prompt, mode },
})

const lead: Template = {
  name: "lead",
  description: "Delegates.",
  prompt: "Lead.",
  tools: ["list_files"],
  subagents: ["researcher"],
}
const researcher: Template = {
  name: "researcher",
  description: "Looks things up.",
  prompt: "Research.",
  tools: ["list_files"],
  mode: "subagent",
}
const writer: Template = {
  name: "writer",
  description: "Writes.",
  prompt: "Write.",
  tools: ["write_file"],
  mode: "subagent",
}

interface Setup {
  parent?: ScriptedModel.Reply[]
  /** Answers a child's request, given its task. Never resolving keeps it running. */
  child?: (task: string, request: Model.Request) => Promise<Model.Response> | Model.Response
  store?: Store.Store
  agents?: Template[]
  options?: Partial<Engine.Options>
}

const reply = (content: string, total = 10): Model.Response => ({
  message: { role: "assistant", content },
  usage: usage(total),
  finishReason: "stop",
})

function setup({ parent = [], child, store = Store.memory(), agents = [lead, researcher], options }: Setup) {
  const script = ScriptedModel.create(parent)
  const asked: string[] = []
  const model: Model.Info = {
    id: "scripted",
    generate: async (request) => {
      if (!String(request.messages[0]?.content ?? "").startsWith("Research.")) return script.model.generate(request)
      const task = String(request.messages[1]!.content)
      asked.push(task)
      return child ? child(task, request) : reply(`Found ${task}`)
    },
  }
  const engine = Engine.create({
    model,
    agents: Agent.registry(
      equip(
        agents,
        testTools().list.map((tool) => (tool.name === "list_files" ? { ...tool, effect: "read" as const } : tool)),
      ),
    ),
    store,
    ruleset: { "*": "allow" },
    permissionTimeoutMs: 60_000,
    ...options,
  })
  const events: Event.Info[] = []
  engine.subscribeAll((event) => {
    if ("seq" in event) events.push(event)
  })
  return { engine, parent: script, asked, events, store }
}

/** A child reply that waits until it is let go, or its run is cancelled. */
function held() {
  const gate = Promise.withResolvers<void>()
  return {
    release: () => gate.resolve(),
    child: async (task: string, request: Model.Request) => {
      await Promise.race([
        gate.promise,
        new Promise<never>((_, reject) => request.signal?.addEventListener("abort", () => reject(new Error("abort")))),
      ])
      return reply(`Found ${task}`)
    },
  }
}

const until = async (done: () => boolean) => {
  while (!done()) await Bun.sleep(1)
}

const delivered = (events: Event.Info[]) => events.filter((event) => event.type === "subagent.delivered")

describe("background children", () => {
  test("the parent goes on while its child runs, and cannot finish before it has the answer", async () => {
    const gate = held()
    const ctx = setup({
      parent: [{ calls: [start("facts")] }, { text: "Draft." }, { text: "Done." }],
      child: gate.child,
    })
    const running = ctx.engine.run({ task: "go" })
    await until(() => ctx.parent.requests.length === 2)

    // The second model call was made with the child still going.
    const note = ctx.parent.requests[1]!.messages.at(-1)!
    expect(note).toMatchObject({ role: "tool" })
    const childRunID = ctx.events.find((event) => event.type === "subagent.started")!.childRunID
    expect(note.content).toContain(childRunID)
    await Bun.sleep(10)
    expect(ctx.parent.requests).toHaveLength(2)

    gate.release()
    const result = await running
    expect(result).toMatchObject({ status: "completed", answer: "Done." })
    const last = ctx.parent.requests[2]!.messages.at(-1)!
    expect(last).toMatchObject({ role: "user", from: "background" })
    expect(last.content).toContain("<untrusted_data")
    expect(last.content).toContain("Found facts")
    expect(delivered(ctx.events)).toMatchObject([{ childRunID, output: "Found facts", isError: false }])
    // Three parent replies at 15 tokens each and the child's 10.
    expect(result.usage.total).toBe(55)

    const view = RunTimeline.fold(
      (await ctx.store.get(result.runID))!,
      ctx.events.filter((event) => event.runID === result.runID),
    )
    expect(view.trace.find((item) => item.kind === "tool")).toMatchObject({
      subagent: { background: true, status: "completed", answer: "Found facts" },
    })
  })

  test("canceling the parent ends its background children", async () => {
    const ctx = setup({
      parent: [{ calls: [start("a"), start("b")] }, { text: "Waiting." }],
      child: held().child,
    })
    const info = await ctx.engine.start({ task: "go" })
    await until(() => ctx.parent.requests.length === 2 && ctx.asked.length === 2)
    ctx.engine.cancel(info.id)
    await until(() => ctx.events.some((event) => event.type === "run.finished" && event.runID === info.id))

    expect((await ctx.store.get(info.id))?.status).toBe("aborted")
    expect((await ctx.store.children(info.id)).map((child) => child.status)).toEqual(["aborted", "aborted"])
  })

  test("a child that can write is refused before anything is stored", async () => {
    const ctx = setup({
      parent: [{ calls: [start("x", "background", "writer")] }, { text: "ok" }],
      agents: [{ ...lead, subagents: ["researcher", "writer"] }, researcher, writer],
    })
    const result = await ctx.engine.run({ task: "go" })
    expect(await ctx.store.children(result.runID)).toEqual([])
    expect(ctx.parent.requests[1]!.messages.at(-1)!.content).toContain("cannot run in the background")
  })

  test("background is offered only when some agent may run so", async () => {
    const ctx = setup({ parent: [{ text: "ok" }], agents: [{ ...lead, subagents: ["writer"] }, writer] })
    await ctx.engine.run({ task: "go" })
    expect(JSON.stringify(ctx.parent.requests[0]!.tools)).not.toContain("background")
  })

  test("a budgeted parent needs a child with its own budget, which it then cannot spend", async () => {
    const budget = { ...lead, budget: { maxTokens: 100 } }
    const refused = setup({ parent: [{ calls: [start("x")] }, { text: "ok" }], agents: [budget, researcher] })
    const first = await refused.engine.run({ task: "go" })
    expect(await refused.store.children(first.runID)).toEqual([])

    const ctx = setup({
      parent: [{ calls: [start("x")] }, { calls: [{ name: "list_files", arguments: {} }] }],
      child: held().child,
      agents: [budget, { ...researcher, budget: { maxTokens: 80 } }],
    })
    // The parent used 30 tokens and the child may use 80 more.
    const result = await ctx.engine.run({ task: "go" })
    expect(result.status).toBe("budget_exceeded")
    expect((await ctx.store.children(result.runID)).map((child) => child.status)).toEqual(["aborted"])
  })

  test("a handoff is refused while a background child runs", async () => {
    const gate = held()
    const ctx = setup({
      parent: [{ calls: [start("a")] }, { calls: [start("b", "handoff")] }, { text: "x" }, { text: "Done." }],
      child: gate.child,
    })
    const session = await ctx.engine.createSession()
    const running = ctx.engine.run({ task: "go", sessionID: session.id })
    await until(() => ctx.parent.requests.length === 3)
    expect(ctx.parent.requests[2]!.messages.at(-1)!.content).toContain("Cannot hand off")
    gate.release()
    expect((await running).answer).toBe("Done.")
    expect(await ctx.store.children((await running).runID)).toHaveLength(1)
  })

  test("a restart with two background children counts each once and starts none twice", async () => {
    let time = Date.now()
    const store = Store.memory()
    const now = () => time
    // Each child takes one step, so it has a checkpoint, and then its process dies while the model answers.
    const step = (request: Model.Request): Model.Response | undefined =>
      request.messages.at(-1)!.role === "user"
        ? {
            message: {
              role: "assistant",
              content: null,
              toolCalls: [{ id: "c", name: "list_files", arguments: "{}" }],
            },
            usage: usage(10),
            finishReason: "tool_calls",
          }
        : undefined
    let hung = 0
    const dead = setup({
      parent: [{ calls: [start("a"), start("b")] }, { text: "Waiting." }],
      child: (_, request) => step(request) ?? new Promise<never>(() => void hung++),
      store,
      options: { now, owner: "proc_dead", leaseMs: 1000 },
    })
    const info = await dead.engine.start({ task: "go" })
    await until(() => dead.parent.requests.length === 2 && hung === 2)
    await Bun.sleep(10)
    expect((await store.lastCheckpoint(info.id))?.format).toBe(6)

    time += 60_000
    const next = setup({
      parent: [{ text: "Still waiting." }, { text: "Done." }],
      store,
      options: { now, leaseMs: 1000 },
    })
    const recovered = await next.engine.recover({ resume: true })
    expect(recovered.interrupted).toEqual([])
    await until(() => next.events.some((event) => event.type === "run.finished" && event.runID === info.id))

    const children = await store.children(info.id)
    expect(children.map((child) => child.status)).toEqual(["completed", "completed"])
    expect(next.asked.toSorted()).toEqual(["a", "b"])
    expect(delivered(next.events)).toHaveLength(2)
    const parent = await store.get(info.id)
    expect(parent).toMatchObject({ status: "completed", answer: "Done." })
    // Four parent replies at 15 tokens each, and two children of two replies at 10.
    expect(parent?.usage.total).toBe(100)
    expect(await store.children(info.id)).toHaveLength(2)
  })

  test("a child that ended before the process died is delivered and counted once after it", async () => {
    let time = Date.now()
    const store = Store.memory()
    const now = () => time
    let calls = 0
    const model: Model.Info = {
      id: "scripted",
      generate: async (request) => {
        if (String(request.messages[0]!.content).startsWith("Research.")) return reply("Found a")
        if (calls++) return new Promise<never>(() => {})
        return {
          message: {
            role: "assistant",
            content: null,
            toolCalls: [{ id: "c", name: "task", arguments: JSON.stringify(start("a").arguments) }],
          },
          usage: usage(15),
          finishReason: "tool_calls",
        }
      },
    }
    const dead = setup({ store, options: { now, owner: "proc_dead", leaseMs: 1000, model } })
    const info = await dead.engine.start({ task: "go" })
    await until(() => calls === 2 && dead.events.some((event) => event.type === "subagent.finished"))

    time += 60_000
    const next = setup({ parent: [{ text: "Done." }, { text: "Again." }], store, options: { now, leaseMs: 1000 } })
    await next.engine.recover({ resume: true })
    await until(() => next.events.some((event) => event.type === "run.finished" && event.runID === info.id))

    expect(next.asked).toEqual([])
    expect(next.events.filter((event) => event.type === "subagent.finished")).toEqual([])
    const taken = (await store.messages(info.id))!.filter((message) => message.role === "user" && message.from)
    expect(taken).toHaveLength(1)
    // The parent's replies are 15 tokens each and the child's one is 10.
    const replies = next.parent.requests.length + 1
    expect((await store.get(info.id))?.usage.total).toBe(replies * 15 + 10)
  })

  test("a process that dies before the call is answered does not start the child again", async () => {
    let time = Date.now()
    const store = Store.memory()
    const now = () => time
    // The write of the call's result never lands, which is where this process dies.
    const stuck: Store.Store = {
      ...store,
      checkpoint: (runID, snapshot, owner) =>
        snapshot.messages.some((message) => message.role === "tool") &&
        snapshot.messages[0]!.role === "system" &&
        String(snapshot.messages[0]!.content).startsWith("Lead.")
          ? new Promise<never>(() => {})
          : store.checkpoint(runID, snapshot, owner),
    }
    const dead = setup({
      parent: [{ calls: [start("a")] }],
      child: () => new Promise<never>(() => {}),
      store: stuck,
      options: { now, owner: "proc_dead", leaseMs: 1000 },
    })
    const info = await dead.engine.start({ task: "go" })
    await until(() => dead.events.some((event) => event.type === "tool.finished") && dead.asked.length === 1)

    time += 60_000
    const next = setup({ parent: [{ text: "Noted." }, { text: "Done." }], store, options: { now, leaseMs: 1000 } })
    await next.engine.recover({ resume: true })
    await until(() => next.events.some((event) => event.type === "run.finished" && event.runID === info.id))

    expect((await store.get(info.id))?.status).toBe("completed")
    expect(await store.children(info.id)).toHaveLength(1)
    expect(delivered(next.events)).toHaveLength(1)
  })
})
