import { describe, expect, test } from "bun:test"

import type { Event } from "@xone/contracts/event"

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

describe("unattended runs", () => {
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
        (String(request.messages[0]?.content ?? "").startsWith("Worker.") ? workerScripted : leadScripted).model.generate(
          request,
        ),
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
