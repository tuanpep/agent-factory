import { describe, expect, test } from "bun:test"
import { z } from "zod"

import type { Event } from "@xone/contracts/event"

import { Loop } from "../src/loop"
import { ScriptedModel } from "../src/model/scripted"
import { PlanMode } from "../src/hooks/plan"
import { Permission } from "../src/permission"
import { Tool } from "../src/tool"

const empty = { type: "object", properties: {}, required: [], additionalProperties: false }

function run(reply: "once" | "reject") {
  const written: string[] = []
  const plan = PlanMode.create({ readOnly: (name) => name === "look" })
  const tools = Tool.registry([
    Tool.define({
      name: "look",
      description: "Look.",
      parameters: empty,
      input: z.object({}),
      readOnly: true,
      execute: async () => "seen",
    }),
    Tool.define({
      name: "write",
      description: "Write.",
      parameters: empty,
      input: z.object({}),
      async execute() {
        written.push("w")
        return "written"
      },
    }),
    ...plan.tools,
  ])
  const events: Event.Input[] = []
  const permission = Permission.create({
    ruleset: { "*": "allow", submit_plan: "ask" },
    timeoutMs: 1000,
    publish: (_runID, event) => {
      events.push(event)
      if (event.type === "permission.asked") permission.reply(event.request.id, reply)
    },
  })
  const scripted = ScriptedModel.create([
    {
      calls: [
        { name: "look", arguments: {} },
        { name: "write", arguments: {} },
      ],
    },
    { calls: [{ name: "submit_plan", arguments: { plan: "write it" } }] },
    { calls: [{ name: "write", arguments: {} }] },
    { text: "done" },
  ])
  const outcome = Loop.execute({
    runID: "run_1",
    agent: "planner",
    task: "t",
    model: scripted.model,
    tools,
    permission,
    hooks: [plan.hook],
    maxSteps: 10,
    publish: (event) => events.push(event),
  })
  const results = () =>
    scripted.requests
      .at(-1)!
      .messages.filter((message) => message.role === "tool")
      .map((message) => message.content)
  return { outcome, written, results }
}

describe("PlanMode", () => {
  test("denies writes until the plan is approved, then allows them", async () => {
    const ctx = run("once")
    expect((await ctx.outcome).status).toBe("completed")
    expect(ctx.results()).toEqual([
      "seen",
      expect.stringContaining("call submit_plan"),
      "Plan approved. Carry it out.",
      "written",
    ])
    expect(ctx.written).toEqual(["w"])
  })

  test("a rejected plan keeps the run in plan mode", async () => {
    const ctx = run("reject")
    await ctx.outcome
    expect(ctx.results()[2]).toBe(Loop.REJECTED)
    expect(ctx.results()[3]).toContain("call submit_plan")
    expect(ctx.written).toEqual([])
  })
})
