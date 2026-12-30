import { afterAll, beforeAll, expect, test } from "bun:test"
import path from "node:path"

import { Tool } from "../src/tool"
import { McpTools } from "../src/tool/mcp"

const fixture = path.join(import.meta.dir, "fixtures", "resource-server.ts")
const context = { runID: "r", callID: "c", step: 1 }

const saved: { filename: string; content: string; mediaType: string; callID: string }[] = []
let connection: McpTools.Connection
beforeAll(async () => {
  connection = await McpTools.connect(
    "res",
    { command: process.execPath, args: [fixture] },
    {
      resourceTimeoutMs: 1000,
      async saveFile(file, { callID }) {
        if (file.filename === "refused") throw new Tool.Error("Artifact writes are disabled; no file was saved.")
        if (file.filename === "broken") throw new Error("internal detail")
        saved.push({ ...file, callID })
        return { id: `art_${saved.length}`, filename: file.filename }
      },
    },
  )
})
afterAll(() => connection.close())

async function give(content: object[], options: { isError?: boolean; binaryBytes?: number } = {}) {
  saved.length = 0
  return (await connection.tools[0]!.execute({ content, ...options }, context)) as string
}

const link = (name: string, extra: object = {}) => ({
  type: "resource_link",
  uri: `test://docs/${name}`,
  name,
  ...extra,
})
const embedded = (contents: object) => ({ type: "resource", resource: { uri: "test://docs/e", ...contents } })

test("passes embedded text resources on as text", async () => {
  const output = await give([embedded({ mimeType: "text/plain", text: "embedded words" })])
  expect(output).toBe("[resource test://docs/e (text/plain)]\nembedded words\n[end of resource]")
})

test("saves embedded binary resources, one artifact execution per file", async () => {
  const output = await give([
    embedded({ uri: "test://files/a%20b/report.pdf?v=1", mimeType: "application/pdf", blob: "AAAA" }),
    embedded({ uri: "test://files/..", mimeType: "not a type", blob: "AAAA" }),
  ])
  expect(output).toContain('3 bytes, saved as file "report.pdf", artifact art_1]')
  expect(saved.map(({ filename, mediaType, callID }) => [filename, mediaType, callID])).toEqual([
    ["report.pdf", "application/pdf", "c#resource-1"],
    ["resource", "application/octet-stream", "c#resource-2"],
  ])
})

test("reads linked resources from the server, text and binary", async () => {
  const output = await give([link("guide"), link("logo.png")])
  expect(output).toContain("[resource test://docs/guide (text/plain)]\ncontents of guide\n[end of resource]")
  expect(output).toContain('saved as file "logo.png", artifact art_1')
  expect(saved[0]).toMatchObject({ content: "iVBORw==", mediaType: "image/png" })
})

test("a missing, empty, oversized or failing resource is a note and the call succeeds", async () => {
  const oversized = await give([], { binaryBytes: 5 * 1024 * 1024 + 1 })
  expect(oversized).toContain("5242881 bytes, not saved: over the limit")
  expect(saved).toEqual([])
  const output = await give([
    link("missing"),
    link("empty"),
    link("huge"),
    link("declared", { size: 11 * 1024 * 1024 }),
    embedded({ text: "y".repeat(100_001) }),
    embedded({ uri: "test://f/refused", blob: "AAAA" }),
    embedded({ uri: "test://f/broken", blob: "AAAA" }),
    { type: "text", text: "still here" },
  ])
  expect(output).toMatch(/resource_link test:\/\/docs\/missing not read: The server answered with MCP error -\d+\./)
  expect(output).not.toContain("no such document")
  expect(output).toContain("test://docs/empty not read: the server returned no content")
  expect(output).toContain("100001 characters, over the limit of 100000")
  expect(output).toContain("test://docs/declared not read: over the limit")
  expect(output).toContain("not saved: Artifact writes are disabled")
  expect(output).toContain("not saved: saving it failed")
  expect(output).not.toContain("internal detail")
  expect(output.endsWith("still here")).toBe(true)
  expect(saved).toEqual([])
})

test("bounds the links read, the files saved and the text kept from one result", async () => {
  const links = await give(Array.from({ length: 7 }, (_, index) => link(`n${index}`)))
  expect(links.match(/contents of/g)).toHaveLength(5)
  expect(links.match(/only 5 linked resources are read/g)).toHaveLength(2)
  await give(Array.from({ length: 12 }, () => embedded({ blob: "AAAA" })))
  expect(saved).toHaveLength(10)
  const text = await give(Array.from({ length: 3 }, () => embedded({ text: "z".repeat(90_000) })))
  expect(text).toContain("this result's resources are over 200000 characters")
  expect(text.length).toBeLessThan(200_000)
})

test("bounds the time spent on the resources of one result", async () => {
  const started = performance.now()
  const output = await give([link("slow"), link("after")])
  expect(performance.now() - started).toBeLessThan(5000)
  expect(output).toContain("test://docs/slow not read: the time limit for resources was reached")
  expect(output).toContain("test://docs/after not read: the time limit for resources was reached")
})

test("a failed call reads and saves nothing", async () => {
  const failed = await give([link("guide"), embedded({ blob: "AAAA" })], { isError: true }).catch(
    (cause: unknown) => cause,
  )
  expect(failed).toBeInstanceOf(Tool.Error)
  expect((failed as Error).message).not.toContain("contents of")
  expect(saved).toEqual([])
})
