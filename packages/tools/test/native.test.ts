import { describe, expect, test } from "bun:test"

import { Tool } from "@xone/agent/tool"
import { Toolbox } from "@xone/contracts/toolbox"

import { Native } from "../src/native"
import { call, memoryStore, tmpWorkspace } from "./lib/project"

const spec = (sources: object[]) => Toolbox.Spec.parse({ name: "core", prefix: "core", sources })

const native = (tools: string[], overrides: object = {}) =>
  Toolbox.NativeSource.parse({ type: "native", tools, ...overrides })

describe("Native.validateSpec", () => {
  test("requires exactly one native source and at least one tool", () => {
    expect(Native.validateSpec(spec([native(["read_file"])]))).toEqual([])
    expect(Native.validateSpec(spec([]))).toMatchObject([
      { path: ["sources"], message: expect.stringContaining("exactly one source") },
    ])
    expect(Native.validateSpec(spec([native([], { tools: [] })]))).toMatchObject([
      { path: ["sources", 0, "tools"], message: "Choose at least one core tool" },
    ])
    expect(Native.validateSpec(spec([native(["read_file", "read_file"])]))).toMatchObject([
      { path: ["sources", 0, "tools", 1], message: expect.stringContaining("listed twice") },
    ])
    expect(
      Native.validateSpec(spec([{ type: "api", baseUrl: "https://orders.example", operations: [] }])),
    ).toMatchObject([{ path: ["sources", 0, "type"] }])
  })
})

describe("Native.tools", () => {
  test("offers only selected core tools once, in source order, with pins and category", () => {
    const source = native(["get_current_time", "read_file", "get_current_time"], {
      id: "core",
    })
    const tools = Native.tools({
      source,
      toolboxID: "tbx_00000000-0000-7000-8000-000000000001",
      toolboxVersion: 3,
      category: "common",
      workspaceDir: "workspace",
    })
    expect(tools.map((tool) => tool.name)).toEqual(["get_current_time", "read_file"])
    for (const tool of tools) {
      expect(tool.category).toBe("common")
      expect(tool.pin).toEqual({
        toolboxID: "tbx_00000000-0000-7000-8000-000000000001",
        toolboxVersion: 3,
        sourceID: "core",
        toolName: tool.name,
        definitionHash: Tool.hash(tool),
      })
    }
    expect(tools[0]?.readOnly).toBe(true)
  })

  test("reads files, offers memory tools and exposes http_fetch host resources", async () => {
    await using project = await tmpWorkspace()
    const memory = memoryStore()
    const tools = Native.tools({
      source: native(["read_file", "memory_save", "memory_search", "memory_forget", "http_fetch"], {
        allowHosts: ["api.example.com"],
      }),
      workspaceDir: project.workspaceDir,
      memory: memory.store,
    })
    expect(tools.map((tool) => tool.name)).toEqual([
      "read_file",
      "memory_save",
      "memory_search",
      "memory_forget",
      "http_fetch",
    ])
    const file = await call(tools, "read_file", { filename: "expenses.csv" })
    expect(file.isError).toBe(false)
    expect(file.output).toContain("Hotel")
    const context = {
      userID: "usr_alice",
      agentID: "agt_assistant",
      memory: { scope: "user_agent" as const, shared: { access: "none" as const } },
    }
    const saved = await call(tools, "memory_save", { text: "Remember this." }, context)
    expect(saved.output).toBe("ok")
    expect((await call(tools, "memory_search", {}, context)).output).toContain("Remember this.")

    const http = tools.find((tool) => tool.name === "http_fetch")!
    expect(http.resources?.({ url: "https://api.example.com/data" })).toEqual(["api.example.com"])
  })

  test("labels core tools trusted or untrusted by default", () => {
    const tools = Native.tools({
      source: native([
        "get_current_time",
        "list_files",
        "read_file",
        "write_file",
        "memory_save",
        "memory_search",
        "memory_forget",
        "http_fetch",
      ]),
      workspaceDir: "workspace",
    })
    expect(Object.fromEntries(tools.map((tool) => [tool.name, tool.trust]))).toEqual({
      get_current_time: "trusted",
      list_files: "untrusted",
      read_file: "untrusted",
      write_file: "trusted",
      memory_save: "trusted",
      memory_search: "trusted",
      memory_forget: "trusted",
      http_fetch: "untrusted",
    })
  })

  test("leaves out a toolbox version and identifier when they are absent", () => {
    const [tool] = Native.tools({
      source: native(["get_current_time"]),
      workspaceDir: "workspace",
    })
    expect(tool?.pin).toEqual({
      sourceID: "core",
      toolName: "get_current_time",
      definitionHash: Tool.hash(tool!),
    })
    expect(tool?.category).toBeUndefined()
  })
})
