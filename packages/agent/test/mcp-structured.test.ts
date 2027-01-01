import { afterAll, beforeAll, expect, test } from "bun:test"
import path from "node:path"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import { Guardrail } from "../src/guardrail"
import { ScriptedModel } from "../src/model/scripted"
import { Screen } from "../src/screen"
import { Store } from "../src/store"
import { Tool } from "../src/tool"
import { McpTools } from "../src/tool/mcp"

const fixture = path.join(import.meta.dir, "fixtures", "structured-server.ts")
const context = { runID: "r", callID: "c", step: 1 }
const data = '{"city":"Hue","temperature":31}'

let connection: McpTools.Connection
beforeAll(async () => {
  connection = await McpTools.connect("s", { command: process.execPath, args: [fixture] })
})
afterAll(() => connection.close())

const call = (name: string, input: object = {}) =>
  connection.tools.find((tool) => tool.name === `s_${name}`)!.execute(input, context) as Promise<string>

test("a structured-only result reaches the model", async () => {
  expect(await call("only")).toBe(data)
})

test("structured content the text already holds is not repeated", async () => {
  expect(await call("repeated")).toBe(JSON.stringify({ temperature: 31, city: "Hue" }, null, 2))
  expect(await call("quoted")).toBe(`Result: ${data}`)
})

test("structured content the text lacks follows it", async () => {
  expect(await call("summary")).toBe(`Warm today.\n${data}`)
})

test("a failed call keeps its structured details", async () => {
  const cause = await call("fail").catch((error: unknown) => error)
  expect(cause).toBeInstanceOf(Tool.Error)
  expect((cause as Error).message).toBe('{"code":"no_station"}')
})

test("guards and secret redaction see escaped structured strings as they read", async () => {
  const secret = 'line one\nline "two"'
  const guard = Guardrail.compile(
    {
      type: "pattern",
      action: "redact",
      regex: ["\\btoken-\\d+"],
      words: [],
      caseSensitive: false,
      stages: ["tool.output"],
      onError: "block",
    },
    { id: "grd_1", version: 1 },
  )
  const policy = { guards: [guard], secrets: () => [secret] }
  const output = await call("echo", { value: "first\ntoken-42" })
  const screened = await Screen.text(policy, policy.guards, "tool.output", output, { runID: "r" })
  expect(screened.action).toBe("redact")
  expect(screened.content).toBe('Done.\n{"value":"first\\n***"}')
  expect(Screen.secrets(policy, await call("echo", { value: secret }))).toBe('Done.\n{"value":"***"}')
})

test("in a run, structured content is screened and shortened before the model sees it", async () => {
  const guard = Guardrail.compile(
    {
      type: "pattern",
      action: "redact",
      regex: ["\\btoken-\\d+"],
      words: [],
      caseSensitive: false,
      stages: ["tool.output"],
      onError: "block",
    },
    { id: "grd_1", version: 1 },
  )
  const value = `first\ntoken-42 ${"x".repeat(500)}`
  const scripted = ScriptedModel.create([{ calls: [{ name: "s_echo", arguments: { value } }] }, { text: "ok" }])
  const engine = Engine.create({
    model: scripted.model,
    store: Store.memory(),
    ruleset: { "*": "allow" },
    permissionTimeoutMs: 60_000,
    guards: [guard],
    toolOutputMaxChars: 100,
    agents: Agent.registry([
      Agent.define({ name: "test", description: "test", prompt: "test", tools: connection.tools }),
    ]),
  })
  await engine.run({ task: "t" })
  const seen = JSON.stringify(scripted.requests[1]!.messages.at(-1))
  expect(seen).toContain("first")
  expect(seen).toContain("characters omitted")
  expect(seen).not.toContain("token-42")
})
