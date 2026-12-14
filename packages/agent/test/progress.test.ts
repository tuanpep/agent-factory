import { describe, expect, test } from "bun:test"
import { z } from "zod"

import type { Event } from "@xone/contracts/event"

import { Loop } from "../src/loop"
import { ScriptedModel } from "../src/model/scripted"
import { Permission } from "../src/permission"
import { Tool } from "../src/tool"

const empty = { type: "object", properties: {}, required: [], additionalProperties: false }

function run(withEphemeral: boolean) {
  const seen: Tool.Context[] = []
  const tools = Tool.registry([
    Tool.define({
      name: "slow",
      description: "Slow.",
      parameters: empty,
      input: z.object({}),
      async execute(_input, context) {
        seen.push(context)
        context.progress?.("halfway")
        return "done"
      },
    }),
  ])
  const ephemeral: Event.EphemeralInput[] = []
  const outcome = Loop.execute({
    runID: "run_1",
    agent: "worker",
    task: "t",
    model: ScriptedModel.create([{ calls: [{ name: "slow", arguments: {} }] }, { text: "ok" }]).model,
    tools,
    permission: Permission.create({ ruleset: { "*": "allow" }, timeoutMs: 1000, publish: () => {} }),
    maxSteps: 5,
    publish: () => {},
    ...(withEphemeral ? { publishEphemeral: (event: Event.EphemeralInput) => ephemeral.push(event) } : {}),
  })
  return { outcome, seen, ephemeral }
}

describe("tool context", () => {
  test("progress reaches publishEphemeral with the step and call", async () => {
    const ctx = run(true)
    await ctx.outcome
    expect(ctx.ephemeral.filter((event) => event.type === "tool.progress")).toEqual([
      { type: "tool.progress", step: 1, callID: ctx.seen[0]!.callID, message: "halfway" },
    ])
  })

  test("the loop fills agent and step; progress is harmless without a listener", async () => {
    const ctx = run(false)
    expect((await ctx.outcome).status).toBe("completed")
    expect(ctx.seen[0]).toMatchObject({ runID: "run_1", agent: "worker", step: 1 })
    expect(ctx.ephemeral).toEqual([])
  })
})
