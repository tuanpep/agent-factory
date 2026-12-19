import { describe, expect, test } from "bun:test"

import type { Event } from "@xone/contracts/event"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import type { Model } from "../src/model"
import { ScriptedModel } from "../src/model/scripted"
import { PermissionPolicy } from "../src/permission/policy"
import { Store } from "../src/store"
import { equip, type Template, testTools } from "./lib/tools"

const delegateCall = (agent: string, prompt = "Do the thing.") => ({
  calls: [{ name: "task", arguments: { agent, description: "work", prompt } }],
})

const researcher: Template = {
  name: "researcher",
  description: "Looks things up.",
  prompt: "Research.",
  tools: ["list_files"],
  mode: "subagent",
}

function setup(
  parentScript: ScriptedModel.Reply[],
  childScript: ScriptedModel.Reply[],
  options: Partial<Engine.Options> & { child?: Template } = {},
) {
  const { child: childAgent = researcher, ...engineOptions } = options
  const parent = ScriptedModel.create(parentScript)
  const child = ScriptedModel.create(childScript)
  // One model for the engine: the child's requests (its system prompt) go to the child's script.
  const routed: Model.Info = {
    id: "scripted",
    generate: (request) => (request.messages[0]?.content === "Research." ? child : parent).model.generate(request),
  }
  const lead: Template = {
    name: "lead",
    description: "Delegates.",
    prompt: "Lead.",
    tools: ["list_files"],
    subagents: ["researcher"],
  }
  const engine = Engine.create({
    model: routed,
    agents: Agent.registry(equip([lead, childAgent], testTools().list)),
    store: Store.memory(),
    ruleset: { "*": "allow" },
    permissionTimeoutMs: 60_000,
    ...engineOptions,
  })
  const events: Event.Info[] = []
  engine.subscribeAll((event) => {
    if ("seq" in event) events.push(event)
  })
  return { engine, parent, child, events }
}

describe("subagents", () => {
  test("delegates to a child run and returns its answer", async () => {
    const ctx = setup(
      [delegateCall("researcher"), { text: "Lead done." }],
      [{ text: "Found it.", usage: { input: 100, output: 20, total: 120 } }],
    )
    const result = await ctx.engine.run({ task: "go" })

    expect(result.status).toBe("completed")
    expect(ctx.parent.requests[1]!.messages.at(-1)).toMatchObject({ role: "tool", content: "Found it." })
    expect(ctx.parent.requests[0]!.tools?.map((tool) => tool.name)).toEqual(["list_files", "task", "ask_user"])

    const started = ctx.events.find((event) => event.type === "subagent.started")!
    const finished = ctx.events.find((event) => event.type === "subagent.finished")!
    expect(started).toMatchObject({ agent: "researcher", step: 1 })
    expect(finished).toMatchObject({ childRunID: started.childRunID, status: "completed", usage: { total: 120 } })
    expect(started.runID).toBe(result.runID)
    expect(await ctx.engine.store.get(started.childRunID)).toMatchObject({
      parentRunID: result.runID,
      agent: "researcher",
    })
  })

  test("the child's usage is added to the parent's total", async () => {
    const ctx = setup(
      [delegateCall("researcher"), { text: "ok" }],
      [{ text: "x", usage: { input: 100, output: 20, total: 120 } }],
    )
    const result = await ctx.engine.run({ task: "go" })
    // Two parent steps at 15 tokens each, plus the child's 120.
    expect(result.usage).toEqual({ input: 120, output: 30, total: 150 })
    expect((await ctx.engine.store.get(result.runID))?.usage.total).toBe(150)
  })

  test("a child that does not complete comes back as a tool error with its status", async () => {
    const ctx = setup([delegateCall("researcher"), { text: "Handled." }], [])
    const result = await ctx.engine.run({ task: "go" })
    expect(result).toMatchObject({ status: "completed", toolErrors: 1 })
    expect(ctx.parent.requests[1]!.messages.at(-1)).toMatchObject({
      role: "tool",
      content: expect.stringContaining("ended as failed"),
    })
  })

  test("an agent outside the list is refused as invalid arguments", async () => {
    const ctx = setup([delegateCall("lead"), { text: "ok" }], [])
    await ctx.engine.run({ task: "go" })
    expect(ctx.events.some((event) => event.type === "subagent.started")).toBe(false)
    expect(ctx.parent.requests[1]!.messages.at(-1)!.content).toContain("must be one of: researcher")
  })

  test("the task tool lists the allowed agents for the model", async () => {
    const ctx = setup([{ text: "hi" }], [])
    await ctx.engine.run({ task: "go" })
    const task = ctx.parent.requests[0]!.tools!.find((tool) => tool.name === "task")!
    expect(task.description).toContain("- researcher: Looks things up.")
    expect(task.parameters).toMatchObject({ properties: { agent: { enum: ["researcher"] } } })
    expect(ctx.engine.summaries().find((agent) => agent.name === "lead")!.tools).toContain("task")
    expect(ctx.engine.summaries().find((agent) => agent.name === "researcher")!.tools).not.toContain("task")
  })

  test("delegation stops at maxDepth", async () => {
    const both: Template = {
      name: "both",
      description: "Delegates to itself.",
      prompt: "Recurse.",
      tools: ["list_files"],
      mode: "all",
      subagents: ["both"],
    }
    const model = ScriptedModel.create([
      delegateCall("both"), // depth 0 -> 1
      delegateCall("both"), // depth 1 -> 2 refused at maxDepth 1
      { text: "child done" },
      { text: "root done" },
    ])
    const engine = Engine.create({
      model: model.model,
      agents: Agent.registry(equip([both], testTools().list)),
      store: Store.memory(),
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
      maxDepth: 1,
    })
    const result = await engine.run({ task: "go" })
    expect(result.status).toBe("completed")
    const refused = model.requests
      .flatMap((request) => request.messages)
      .find((message) => message.role === "tool" && message.content?.includes("limited to 1 levels"))
    expect(refused).toBeDefined()
  })

  test("cancelling the parent cancels the running child", async () => {
    const ctx = setup([delegateCall("researcher")], [{ calls: [{ name: "list_files", arguments: {} }] }], {
      ruleset: { "*": "allow", list_files: "ask" },
    })
    const info = await ctx.engine.start({ task: "go" })
    // The child waits for approval of list_files; cancel the parent then.
    const asked = await new Promise<Event.Info>((resolve) =>
      ctx.engine.subscribeAll((event) => event.type === "permission.asked" && resolve(event)),
    )
    expect(asked.runID).not.toBe(info.id)
    ctx.engine.cancel(info.id)
    await new Promise<void>((resolve) =>
      ctx.engine.subscribeAll((event) => event.type === "run.finished" && event.runID === info.id && resolve()),
    )
    const child = ctx.events.find((event) => event.type === "subagent.started")!.childRunID
    expect((await ctx.engine.store.get(child))?.status).toBe("aborted")
    expect((await ctx.engine.store.get(info.id))?.status).toBe("aborted")
    expect(ctx.engine.isActive(child)).toBe(false)
  })

  test("a child never has looser rules than its parent", async () => {
    const lenient = { ...researcher, permission: { "*": "allow" as const, list_files: "allow" as const } }
    const ctx = setup(
      [delegateCall("researcher"), { text: "ok" }],
      [{ calls: [{ name: "list_files", arguments: {} }] }, { text: "done" }],
      { child: lenient, ruleset: { "*": "allow", list_files: "deny" } },
    )
    const result = await ctx.engine.run({ task: "go" })
    // list_files is denied for the parent's rules, so the child's call to it is denied too.
    const child = ctx.events.find((event) => event.type === "subagent.started")!.childRunID
    expect(await ctx.engine.store.get(child)).toMatchObject({ toolErrors: 1 })
    expect(result.status).toBe("completed")
  })

  test("a child's ask goes through the gate under the child's run ID", async () => {
    const ctx = setup(
      [delegateCall("researcher"), { text: "ok" }],
      [{ calls: [{ name: "list_files", arguments: {} }] }, { text: "done" }],
      {
        ruleset: { "*": "allow", list_files: "ask" },
      },
    )
    ctx.engine.subscribeAll(
      (event) => event.type === "permission.asked" && ctx.engine.permission.reply(event.request.id, "once"),
    )
    const result = await ctx.engine.run({ task: "go" })
    const asked = ctx.events.find((event) => event.type === "permission.asked")!
    expect(asked.runID).not.toBe(result.runID)
    expect((await ctx.engine.store.get(asked.runID))?.parentRunID).toBe(result.runID)
  })

  test("invalid subagent configuration throws at create", () => {
    const make = (agents: Agent.Info[]) => () =>
      Engine.create({
        model: ScriptedModel.create([]).model,
        agents: Agent.registry(agents),
        store: Store.memory(),
        ruleset: {},
        permissionTimeoutMs: 1000,
      })
    const lead = (subagents: string[]) =>
      Agent.define({ name: "lead", description: "d", prompt: "p", tools: [], subagents })
    const primary = Agent.define({ name: "other", description: "d", prompt: "p", tools: [] })
    expect(make([lead(["missing"])])).toThrow("unknown subagent 'missing'")
    expect(make([lead(["other"]), primary])).toThrow("mode is 'primary'")
  })
})

describe("PermissionPolicy.strictest", () => {
  test("takes the stricter action per key", () => {
    expect(
      PermissionPolicy.strictest({ a: "allow", b: "deny", c: "ask" }, { a: "ask", b: "allow", c: "allow" }),
    ).toEqual({ a: "ask", b: "deny", c: "ask" })
  })

  test("a key one side leaves to `*` is compared with that rule, and no rule means ask", () => {
    expect(PermissionPolicy.strictest({ "*": "allow", write: "allow" }, { "*": "deny" })).toEqual({
      "*": "deny",
      write: "deny",
    })
    expect(PermissionPolicy.strictest({ write: "allow" }, { read: "allow" })).toEqual({ write: "ask", read: "ask" })
  })

  test("pattern maps: a string deny wins, ask lifts allows, allow keeps the map", () => {
    const map = { "*.md": "allow", "*.env": "deny" } as const
    expect(PermissionPolicy.strictest({ w: map }, { w: "deny" })).toEqual({ w: "deny" })
    expect(PermissionPolicy.strictest({ w: map }, { w: "ask" })).toEqual({ w: { "*.md": "ask", "*.env": "deny" } })
    expect(PermissionPolicy.strictest({ w: map }, { w: "allow" })).toEqual({ w: map })
  })

  test("two pattern maps never allow what either side does not", () => {
    const merged = PermissionPolicy.strictest(
      { w: { "*": "allow", "*.env": "deny" } },
      { w: { "*": "ask", "docs/*": "allow" } },
    )
    const check = (resource: string) => PermissionPolicy.evaluate(merged, "w", resource)
    expect(check(".env")).toBe("deny")
    expect(check("notes.txt")).toBe("ask")
    // Over-strict on purpose: both sides allow this, but the merged map cannot express the overlap.
    expect(check("docs/a.md")).toBe("ask")
  })
})
