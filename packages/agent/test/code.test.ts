import { describe, expect, test } from "bun:test"
import { z } from "zod"

import { CodeMode } from "../src/tool/code"
import { Tool } from "../src/tool"

const files: Record<string, string> = { "a.csv": "1,2", "b.csv": "3,4,5" }

const tools = [
  Tool.define({
    name: "list_files",
    readOnly: true,
    description: "List files.",
    parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
    input: z.object({}),
    execute: async () => Object.keys(files).join("\n"),
  }),
  Tool.define({
    name: "read_file",
    readOnly: true,
    description: "Read one file.\nIt fails when the file is missing.",
    parameters: {
      type: "object",
      properties: {
        filename: { type: "string", description: "Name in the workspace." },
        mode: { type: "string", enum: ["text", "bytes"] },
        lines: { type: ["integer", "null"] },
        tags: { type: "array", items: { type: "string" } },
        range: {
          type: "object",
          properties: { from: { type: "number" }, to: { type: "number" } },
          required: ["from"],
          additionalProperties: false,
        },
      },
      required: ["filename", "mode"],
      additionalProperties: false,
    },
    input: z.object({ filename: z.string(), mode: z.enum(["text", "bytes"]) }).passthrough(),
    async execute(input) {
      const text = files[input.filename]
      if (text === undefined) throw new Tool.Error(`No such file: ${input.filename}`)
      return text
    },
  }),
  Tool.define({
    name: "delete_file",
    description: "Delete a file.",
    parameters: {
      type: "object",
      properties: { filename: { type: "string" } },
      required: ["filename"],
      additionalProperties: false,
    },
    input: z.object({ filename: z.string() }),
    async execute(input) {
      delete files[input.filename]
      return "deleted"
    },
  }),
]

const context = { runID: "run_1", callID: "c1" }

function run(code: string, options: Partial<CodeMode.Options> = {}) {
  const mode = CodeMode.create({ tools, ...options })
  return mode.tool.execute(mode.tool.input.parse({ code }), context)
}

describe("api text", () => {
  test("declares exposed tools with docs, optional fields, enums, arrays and nested objects", () => {
    const { api } = CodeMode.create({ tools })
    expect(api).toStartWith("declare const api: {")
    expect(api).toContain("list_files(input: {}): Promise<string>")
    expect(api).toContain(" * Read one file.")
    expect(api).toContain(" * Name in the workspace.")
    expect(api).toContain("filename: string")
    expect(api).toContain('mode: "text" | "bytes"')
    expect(api).toContain("lines?: number | null")
    expect(api).toContain("tags?: string[]")
    expect(api).toContain("from: number")
    expect(api).toContain("to?: number")
  })

  test("a tool that changes things is left out unless it is named", () => {
    expect(CodeMode.create({ tools }).api).not.toContain("delete_file")
    expect(CodeMode.create({ tools, expose: ["delete_file"] }).api).toContain("delete_file(input: {")
    expect(() => CodeMode.create({ tools, expose: ["nope"] })).toThrow("unknown tools: nope")
  })

  test("the tool carries the api in its description and a strict schema", () => {
    const { tool, api } = CodeMode.create({ tools })
    expect(tool.name).toBe("run_code")
    expect(tool.readOnly).toBeFalsy()
    expect(tool.description).toContain(api)
    expect(tool.parameters).toMatchObject({ required: ["code"], additionalProperties: false })
  })
})

describe("run_code", () => {
  test("a program calls two tools and prints", async () => {
    const output = await run(`
      const names = (await api.list_files({})).split("\\n")
      const sizes = []
      for (const name of names) sizes.push((await api.read_file({ filename: name, mode: "text" })).split(",").length)
      console.log(names.length, "files", sizes)
    `)
    expect(output).toContain("2 files [\n  2,\n  3\n]")
    expect(output).toEndWith("(3 tool calls)")
  })

  test("prints a note when nothing is printed", async () => {
    expect(await run("const x = 1")).toContain("printed nothing")
  })

  test("a synchronous infinite loop stops", async () => {
    const error = await run("while (true) {}", { timeoutMs: 100 }).catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(Tool.Error)
    expect((error as Error).message).toContain("timed out")
  })

  test("a promise that never resolves stops", async () => {
    const error = await run("await new Promise(() => {})", { timeoutMs: 100 }).catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(Tool.Error)
    expect((error as Error).message).toContain("timed out")
  })

  test("a thrown error comes back as a tool error with the output so far", async () => {
    const error = await run(`console.log("before"); throw new Error("boom")`).catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(Tool.Error)
    expect((error as Error).message).toContain("boom")
    expect((error as Error).message).toContain("before")
  })

  test("a syntax error comes back as a tool error", async () => {
    const error = await run("const = ;").catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(Tool.Error)
  })

  test("long output is cut with a note", async () => {
    const output = await run(`console.log("x".repeat(500))`, { maxOutputChars: 50 })
    expect(output).toContain("output cut: 450 more characters")
    expect(output.length).toBeLessThan(150)
  })

  test("a tool error is an exception inside the program", async () => {
    const output = await run(`
      try { await api.read_file({ filename: "missing.csv", mode: "text" }) } catch (error) { console.log("caught:", error.message) }
    `)
    expect(output).toContain("caught: No such file: missing.csv")
  })

  test("invalid arguments are an exception inside the program", async () => {
    const output = await run(`
      try { await api.read_file({ filename: 1 }) } catch (error) { console.log(error.message) }
    `)
    expect(output).toContain("Invalid arguments for 'read_file'")
  })

  test("a tool that is not exposed cannot be called", async () => {
    const output = await run(`console.log(typeof api.delete_file)`)
    expect(output).toContain("undefined")
    const error = await run(`await api.delete_file({ filename: "a.csv" })`).catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(Tool.Error)
    expect(files["a.csv"]).toBe("1,2")
  })

  test("an exposed tool that changes things runs when named", async () => {
    const output = await run(`console.log(await api.delete_file({ filename: "b.csv" }))`, { expose: ["delete_file"] })
    expect(output).toContain("deleted")
    expect(files["b.csv"]).toBeUndefined()
  })

  test("the sandbox has no process, require or Bun, and host objects do not leak them", async () => {
    const output = await run(`
      console.log(typeof process, typeof require, typeof Bun, typeof globalThis.process, typeof fetch)
      let escaped = "no"
      try { escaped = typeof api.list_files.constructor.constructor("return process")().env } catch {}
      console.log(escaped)
    `)
    expect(output).toContain("undefined undefined undefined undefined undefined")
    expect(output).toContain("\nno\n")
  })

  test("inner calls get their own call ids from the outer context", async () => {
    const seen: string[] = []
    const probe = Tool.define({
      name: "probe",
      readOnly: true,
      description: "Probe.",
      parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
      input: z.object({}),
      async execute(_input, inner) {
        seen.push(`${inner.runID}:${inner.callID}`)
        return "ok"
      },
    })
    const mode = CodeMode.create({ tools: [probe] })
    await mode.tool.execute({ code: "await api.probe({}); await api.probe({})" }, context)
    expect(seen).toEqual(["run_1:c1.1", "run_1:c1.2"])
  })

  test("a host error never reaches the program, so it cannot climb to the host realm", async () => {
    const { tool } = CodeMode.create({ tools })
    const output = await tool.execute(
      {
        code: `try { await api.list_files(() => 1) } catch (e) {
  let escaped = "no"
  try { escaped = typeof e.constructor.constructor("return process")()?.pid } catch {}
  console.log(e.message, "|", escaped)
}`,
      },
      { runID: "r", callID: "c" },
    )
    expect(output).toContain("Arguments must be plain JSON values. | no")
  })
})
