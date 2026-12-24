import { describe, expect, test } from "bun:test"

import type { Event } from "@xone/contracts/event"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import { Output } from "../src/output"
import { ScriptedModel } from "../src/model/scripted"
import { Store } from "../src/store"

const schema = {
  type: "object",
  properties: { total: { type: "number" } },
  required: ["total"],
  additionalProperties: false,
}

function setup(
  script: ScriptedModel.Reply[],
  output: Agent.Info["output"],
  workspaceFiles?: (runID: string) => Promise<{ filename: string; mediaType?: string }[]>,
) {
  const scripted = ScriptedModel.create(script)
  const events: Event.Info[] = []
  const engine = Engine.create({
    model: scripted.model,
    agents: Agent.registry([
      Agent.define({
        name: "assistant",
        description: "Does tasks.",
        prompt: "You help.",
        tools: [],
        maxSteps: 5,
        output,
      }),
    ]),
    store: Store.memory(),
    ruleset: { "*": "allow" },
    permissionTimeoutMs: 60_000,
    ...(workspaceFiles ? { workspaceFiles } : {}),
  })
  engine.subscribeAll((event) => {
    if ("seq" in event) events.push(event)
  })
  return { engine, scripted, events }
}

describe("structured output", () => {
  test("a valid submit_result call ends the run with the validated output", async () => {
    const ctx = setup([{ text: "Calculating.", calls: [{ name: Output.SUBMIT_RESULT, arguments: { total: 42 } }] }], {
      schema,
    })
    const result = await ctx.engine.run({ task: "sum" })
    expect(result).toMatchObject({ status: "completed", answer: "Calculating.", output: { total: 42 }, steps: 1 })
    expect(ctx.scripted.requests[0]!.tools?.find((tool) => tool.name === Output.SUBMIT_RESULT)).toEqual({
      name: Output.SUBMIT_RESULT,
      description: expect.stringContaining("structured result"),
      parameters: schema,
      strict: false,
    })
    expect(ctx.events.map((event) => event.type)).toEqual([
      "run.started",
      "step.finished",
      "tool.called",
      "tool.finished",
      "run.finished",
    ])
    const finished = ctx.events.find((event) => event.type === "run.finished")
    expect(finished).toMatchObject({ status: "completed", output: { total: 42 } })
    expect(await ctx.engine.store.get(result.runID)).toMatchObject({ output: { total: 42 } })
  })

  test("an invalid submission is returned to the model once, then a valid one ends the run", async () => {
    const ctx = setup(
      [
        { calls: [{ name: Output.SUBMIT_RESULT, arguments: { total: "wrong" } }] },
        { calls: [{ name: Output.SUBMIT_RESULT, arguments: { total: 7 } }] },
      ],
      { schema },
    )
    const result = await ctx.engine.run({ task: "sum" })
    expect(result).toMatchObject({ status: "completed", output: { total: 7 }, steps: 2, toolErrors: 1 })
    const rejected = ctx.scripted.requests[1]!.messages.at(-1)
    expect(rejected?.role).toBe("tool")
    expect(String(rejected?.content)).toContain("Invalid arguments for 'submit_result'")
    expect(String(rejected?.content)).toContain("total")
  })

  test("a second invalid submission fails the run with a clear status and message", async () => {
    const ctx = setup(
      [
        { calls: [{ name: Output.SUBMIT_RESULT, arguments: { total: "wrong" } }] },
        { calls: [{ name: Output.SUBMIT_RESULT, arguments: {} }] },
      ],
      { schema },
    )
    const result = await ctx.engine.run({ task: "sum" })
    expect(result).toMatchObject({ status: "failed" })
    expect(result.answer).toContain("did not submit a valid structured result")
    expect(ctx.events.find((event) => event.type === "run.failed")).toMatchObject({
      message: expect.stringContaining("did not submit a valid structured result"),
    })
    expect(ctx.events.at(-1)).toMatchObject({ type: "run.finished", failure: { kind: "result", step: 2 } })
  })

  test("a model that answers without submit_result is nudged once, then fails", async () => {
    const ctx = setup([{ text: "The answer is 5." }, { text: "Still 5." }], { schema })
    const result = await ctx.engine.run({ task: "sum" })
    expect(result.status).toBe("failed")
    expect(ctx.scripted.requests).toHaveLength(2)
    expect(ctx.events.at(-1)).toMatchObject({ type: "run.finished", failure: { kind: "result", step: 2 } })
    expect(ctx.scripted.requests[1]!.messages.at(-1)).toMatchObject({
      role: "user",
      content: expect.stringContaining("submit_result"),
    })
  })
})

describe("declared output files", () => {
  const files = [{ name: "report.csv", mediaType: "text/csv", required: true }]

  test("a missing required file is reported once, then recorded as a warning", async () => {
    const ctx = setup([{ text: "Done." }, { text: "Done again." }], { files }, async () => [])
    const result = await ctx.engine.run({ task: "report" })
    expect(result).toMatchObject({ status: "completed", steps: 2 })
    expect(result.warnings).toEqual(["Required output file 'report.csv' is missing."])
    expect(ctx.scripted.requests[1]!.messages.at(-1)).toMatchObject({
      role: "user",
      content: expect.stringContaining("report.csv"),
    })
    expect(ctx.events.find((event) => event.type === "run.finished")).toMatchObject({
      warnings: ["Required output file 'report.csv' is missing."],
    })
    expect(await ctx.engine.store.get(result.runID)).toMatchObject({
      warnings: ["Required output file 'report.csv' is missing."],
    })
  })

  test("a present required file with a matching media type completes without a nudge or warning", async () => {
    const ctx = setup([{ text: "Done." }], { files }, async () => [
      { filename: "report.csv", mediaType: "text/csv; charset=utf-8" },
    ])
    const result = await ctx.engine.run({ task: "report" })
    expect(result).toMatchObject({ status: "completed", steps: 1 })
    expect(result.warnings).toBeUndefined()
    expect(ctx.scripted.requests).toHaveLength(1)
  })

  test("a valid structured result still gets the required file nudge and keeps its output", async () => {
    const ctx = setup(
      [
        { text: "Calculating.", calls: [{ name: Output.SUBMIT_RESULT, arguments: { total: 12 } }] },
        { text: "Done." },
      ],
      { schema, files },
      async () => [],
    )
    const result = await ctx.engine.run({ task: "report" })
    expect(result).toMatchObject({
      status: "completed",
      output: { total: 12 },
      warnings: ["Required output file 'report.csv' is missing."],
      steps: 2,
    })
    expect(ctx.scripted.requests[1]!.messages.at(-1)).toMatchObject({
      role: "user",
      content: expect.stringContaining("report.csv"),
    })
  })

  test("optional declared files may be absent, and a wrong media type does not satisfy a required file", async () => {
    const ctx = setup(
      [{ text: "Done." }, { text: "Done." }],
      { files: [...files, { name: "notes.txt" }] },
      async () => [{ filename: "report.csv", mediaType: "application/pdf" }],
    )
    const result = await ctx.engine.run({ task: "report" })
    expect(result.warnings).toEqual(["Required output file 'report.csv' is missing."])
  })
})

describe("structured output schema compilation", () => {
  test("rejects non-object and unusable schemas", () => {
    expect(Output.compile({ type: "string" })).toEqual({ error: "Output schema must describe an object at its root." })
    expect(Output.compile(null)).toEqual({ error: "Output schema must be a JSON Schema object." })
    expect("error" in Output.compile(schema)).toBe(false)
  })
})
