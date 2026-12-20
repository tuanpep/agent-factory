import { describe, expect, test } from "bun:test"
import { z } from "zod"

import type { Event } from "@xone/contracts/event"
import { Id } from "@xone/contracts/id"
import type { Knowledge } from "@xone/contracts/knowledge"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import { ScriptedModel } from "../src/model/scripted"
import { Store } from "../src/store"
import { Tool } from "../src/tool"

const baseID = Id.create("knowledgeBase")
const documentID = Id.create("knowledgeDocument")

const citation: Knowledge.Citation = {
  knowledgeBaseID: baseID,
  knowledgeBaseName: "Travel",
  documentID,
  documentName: "policy.txt",
  chunkIndex: 0,
  text: "Economy under six hours.",
}

const other: Knowledge.Citation = {
  ...citation,
  chunkIndex: 1,
  text: "Domestic cap is 3000000 VND.",
}

function tool(name: string, citations?: Knowledge.Citation[]) {
  return Tool.define({
    name,
    description: name,
    input: z.object({}),
    effect: "read",
    execute: async () => (citations ? { output: "found", citations } : "empty"),
  })
}

function setup(script: ScriptedModel.Reply[], tools: Tool.Info[]) {
  const scripted = ScriptedModel.create(script)
  const events: Event.Info[] = []
  const store = Store.memory()
  const engine = Engine.create({
    model: scripted.model,
    store,
    ruleset: { "*": "allow" },
    permissionTimeoutMs: 60_000,
    agents: Agent.registry([
      Agent.define({ name: "assistant", description: "Answers.", prompt: "You help.", tools, maxSteps: 5 }),
    ]),
  })
  engine.subscribeAll((event) => {
    if ("seq" in event) events.push(event)
  })
  return { engine, scripted, events, store }
}

describe("run citations", () => {
  test("records source passages from knowledge tools once, in first-seen order", async () => {
    const ctx = setup(
      [
        { calls: [{ name: "search", arguments: {} }] },
        { calls: [{ name: "read", arguments: {} }] },
        { calls: [{ name: "other", arguments: {} }] },
        { text: "Economy is allowed under six hours." },
      ],
      [tool("search", [citation, other]), tool("read", [other, citation]), tool("other")],
    )
    const run = await ctx.engine.run({ task: "What is the travel policy?" })
    expect(run.status).toBe("completed")
    expect(run.citations).toEqual([citation, other])
    const search = ctx.events.find((event) => event.type === "tool.finished" && event.tool === "search")
    expect(search).toMatchObject({ citations: [citation, other] })
    expect(ctx.events.find((event) => event.type === "run.finished")).toMatchObject({
      citations: [citation, other],
    })
    expect(await ctx.store.get(run.runID)).toMatchObject({ citations: [citation, other] })
  })

  test("leaves citations absent when no tool returns any", async () => {
    const ctx = setup([{ calls: [{ name: "other", arguments: {} }] }, { text: "Done." }], [tool("other")])
    const run = await ctx.engine.run({ task: "Say done." })
    expect(run.citations).toBeUndefined()
    expect(ctx.events.find((event) => event.type === "run.finished")?.citations).toBeUndefined()
    expect((await ctx.store.get(run.runID))?.citations).toBeUndefined()
  })
})
