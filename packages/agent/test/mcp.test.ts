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
  expect(tool.trust).toBe("untrusted")
  expect(tool.readOnly).toBe(true)
  expect(find(connection, "echo_add").readOnly).toBe(false)
  expect(tool.parameters).toMatchObject({ type: "object", properties: { text: { type: "string" } } })
  expect(tool.resources?.({ text: "x" })).toEqual(["echo"])
})

test("sanitizes and shortens names", async () => {
  const connection = await open("my server.v2")
  expect(find(connection, "my_server_v2_echo")).toBeDefined()
})

const paged = path.join(import.meta.dir, "fixtures", "paged-server.ts")
const pagedServer = (options: { pages: string[][]; endless?: boolean }) => ({
  command: process.execPath,
  args: [paged, JSON.stringify(options)],
})
const names = (count: number, start = 0) => Array.from({ length: count }, (_, index) => `t${start + index}`)

async function openPaged(pages: string[][]) {
  const connection = await McpTools.connect("p", pagedServer({ pages }))
  cleanup.push(() => connection.close())
  return connection
}

test("loads the tools of every page", async () => {
  const connection = await openPaged([["a", "b"], [], ["c"]])
  expect(connection.tools.map((tool) => tool.name)).toEqual(["p_a", "p_b", "p_c"])
  expect(await find(connection, "p_c").execute({}, context)).toBe("c")
})

test("checks output schemas of tools on every page, not just the last", async () => {
  const connection = await openPaged([["typed_first"], ["typed_last"]])
  for (const tool of connection.tools)
    await expect(tool.execute({}, context) as Promise<unknown>).rejects.toThrow("output schema")
})

test("allows exactly the page and tool limits and refuses one more", async () => {
  expect((await openPaged(names(100).map((name) => [name]))).tools).toHaveLength(100)
  expect((await openPaged([names(600), names(400, 600)])).tools).toHaveLength(1000)
  await expect(openPaged(names(101).map((name) => [name]))).rejects.toThrow("more than 100 pages")
  await expect(openPaged([names(600), names(401, 600)])).rejects.toThrow("more than 1000 tools")
}, 30_000)

test("stops listing from a server whose cursor never ends", async () => {
  await expect(McpTools.connect("p", pagedServer({ pages: [[]], endless: true }))).rejects.toThrow("pages")
})

test("refuses names that collide after shortening or sanitizing, across pages too", async () => {
  const long = "x".repeat(70)
  await expect(openPaged([[`${long}_one`], ["ok", `${long}_two`]])).rejects.toThrow("tools 1 and 3")
  await expect(openPaged([["a.b", "a_b"]])).rejects.toThrow("tools 1 and 2")
  await expect(openPaged([["same"], ["same"]])).rejects.toThrow("tools 1 and 2")
}, 30_000)

test("executes and summarizes non-text content", async () => {
  const connection = await open()
  expect(await find(connection, "echo_echo").execute({ text: "hi" }, context)).toBe("hi")
  expect(await find(connection, "echo_add").execute({ a: 2, b: 3 }, context)).toBe("5\n[image: image/png]")
})

test("an isError result and a protocol error become Tool.Error", async () => {
  const connection = await open()
  const failed = await find(connection, "echo_fail")
    .execute({}, context)
    .catch((cause: unknown) => cause)
  expect(failed).toBeInstanceOf(Tool.Error)
  expect((failed as Error).message).toBe("nope")
  const invalid = await find(connection, "echo_add")
    .execute({ a: "x" }, context)
    .catch((cause: unknown) => cause)
  expect(invalid).toBeInstanceOf(Tool.Error)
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
