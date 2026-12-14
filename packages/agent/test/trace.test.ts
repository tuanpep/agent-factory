import { describe, expect, test } from "bun:test"
import { z } from "zod"

import { Trace } from "../src/hooks/trace"
import { Loop } from "../src/loop"
import { ScriptedModel } from "../src/model/scripted"
import { Permission } from "../src/permission"
import { Tool } from "../src/tool"

async function traced(write: (span: Trace.Span) => void) {
  let clock = 0
  const tools = Tool.registry([
    Tool.define({
      name: "ping",
      description: "Ping.",
      parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
      input: z.object({}),
      execute: async () => "pong",
    }),
  ])
  await Loop.execute({
    runID: "run_1",
    agent: "test",
    task: "t",
    model: ScriptedModel.create([{ calls: [{ name: "ping", arguments: {} }] }, { text: "ok" }]).model,
    tools,
    permission: Permission.create({ ruleset: { "*": "allow" }, timeoutMs: 1000, publish: () => {} }),
    hooks: [Trace.hooks({ write, now: () => (clock += 10) })],
    maxSteps: 5,
    publish: () => {},
  })
}

describe("Trace", () => {
  test("one model span per step and one tool span per call", async () => {
    const spans: Trace.Span[] = []
    await traced((span) => spans.push(span))
    expect(spans.map((span) => [span.name, span.step, span.tool])).toEqual([
      ["model", 1, undefined],
      ["tool", 1, "ping"],
      ["model", 2, undefined],
    ])
    expect(spans[1]).toMatchObject({
      runID: "run_1",
      agent: "test",
      callID: "call_1_0",
      durationMs: 10,
      attributes: { isError: false, outputChars: 4 },
    })
    expect(spans[0]!.attributes).toMatchObject({ inputTokens: 10, outputTokens: 5 })
  })

  test("jsonl appends one line per span", async () => {
    const dir = await Bun.$`mktemp -d`.text().then((text) => text.trim())
    const path = `${dir}/trace.jsonl`
    await traced(Trace.jsonl(path))
    const lines = (await Bun.file(path).text()).trim().split("\n")
    expect(lines.map((line) => JSON.parse(line).name)).toEqual(["model", "tool", "model"])
    await Bun.$`rm -rf ${dir}`
  })
})
