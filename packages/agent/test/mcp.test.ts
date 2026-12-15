import { afterEach, expect, test } from "bun:test"
import path from "node:path"

import { McpTools } from "../src/tool/mcp"
import { Tool } from "../src/tool"

const fixture = path.join(import.meta.dir, "fixtures", "echo-server.ts")
const echo = { command: process.execPath, args: [fixture] }
const context = { runID: "r", callID: "c", step: 1 }

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((close) => close()))
})

async function open(name = "echo") {
  const connection = await McpTools.connect(name, echo)
  cleanup.push(() => connection.close())
  return connection
}

const find = (connection: McpTools.Connection, name: string) => connection.tools.find((tool) => tool.name === name)!

test("lists the server's tools as non-strict Tool.Info named <server>_<tool>", async () => {
  const connection = await open()
  expect(connection.tools.map((tool) => tool.name).sort()).toEqual(["echo_add", "echo_echo", "echo_fail", "echo_slow"])
  const tool = find(connection, "echo_echo")
  expect(tool.description).toBe("[echo] Echo the text back.")
  expect(tool.strict).toBe(false)
  expect(tool.readOnly).toBe(true)
  expect(find(connection, "echo_add").readOnly).toBe(false)
  expect(tool.parameters).toMatchObject({ type: "object", properties: { text: { type: "string" } } })
  expect(tool.resources?.({ text: "x" })).toEqual(["echo"])
})

test("sanitizes and shortens names", async () => {
  const connection = await open("my server.v2")
  expect(find(connection, "my_server_v2_echo")).toBeDefined()
})

test("executes and summarizes non-text content", async () => {
  const connection = await open()
  expect(await find(connection, "echo_echo").execute({ text: "hi" }, context)).toBe("hi")
  expect(await find(connection, "echo_add").execute({ a: 2, b: 3 }, context)).toBe("5\n[image: image/png]")
})

test("an isError result and a protocol error become Tool.Error", async () => {
  const connection = await open()
  await expect(find(connection, "echo_fail").execute({}, context)).rejects.toThrow(new Tool.Error("nope"))
  await expect(find(connection, "echo_add").execute({ a: "x" }, context)).rejects.toBeInstanceOf(Tool.Error)
})

test("aborting cancels the call", async () => {
  const connection = await open()
  const controller = new AbortController()
  const call = find(connection, "echo_slow").execute({}, { ...context, signal: controller.signal })
  setTimeout(() => controller.abort(), 50)
  await expect(call).rejects.toBeInstanceOf(Tool.Error)
  await call.catch(() => undefined)
})

test("close stops the server process", async () => {
  const connection = await McpTools.connect("echo", echo)
  await connection.close()
  await expect(find(connection, "echo_echo").execute({ text: "x" }, context)).rejects.toBeInstanceOf(Tool.Error)
})

test("connectAll skips a server that fails and keeps the others", async () => {
  const all = await McpTools.connectAll({ good: echo, bad: { command: "/nonexistent/xone-mcp" } })
  cleanup.push(() => all.close())
  expect(all.tools.map((tool) => tool.name)).toContain("good_echo")
  expect(all.tools.some((tool) => tool.name.startsWith("bad_"))).toBe(false)
})
