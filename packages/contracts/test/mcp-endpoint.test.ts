import { describe, expect, test } from "bun:test"

import { Api } from "../src/api"
import { McpEndpoint } from "../src/mcp-endpoint"

describe("McpEndpoint contracts", () => {
  test("names one tool per agent as ask_<agent>", () => {
    expect(McpEndpoint.TOOL_PREFIX).toBe("ask_")
    expect(McpEndpoint.toolName("researcher")).toBe("ask_researcher")
  })

  test("defaults the label to production and refuses an empty or huge one", () => {
    expect(McpEndpoint.Query.parse({})).toEqual({ label: "production" })
    expect(McpEndpoint.Query.parse({ label: " staging " })).toEqual({ label: "staging" })
    expect(McpEndpoint.Query.safeParse({ label: "" }).success).toBe(false)
    expect(McpEndpoint.Query.safeParse({ label: "x".repeat(65) }).success).toBe(false)
  })

  test("trims the task and refuses an empty or huge one", () => {
    expect(McpEndpoint.CallInput.parse({ task: "  say hi  " })).toEqual({ task: "say hi" })
    expect(McpEndpoint.CallInput.safeParse({ task: "  " }).success).toBe(false)
    expect(McpEndpoint.CallInput.safeParse({ task: "x".repeat(100_001) }).success).toBe(false)
  })

  test("builds the MCP tool a client sees from an agent's name and description", () => {
    expect(McpEndpoint.tool({ name: "researcher", description: "Finds sources." })).toEqual({
      name: "ask_researcher",
      description: "Finds sources.",
      inputSchema: McpEndpoint.TASK_INPUT_SCHEMA,
    })
  })

  test("parses a run result and exposes the endpoint routes", () => {
    expect(
      McpEndpoint.RunResult.parse({
        runID: "run_1",
        agent: "researcher",
        status: "completed",
        answer: "Done.",
      }),
    ).toMatchObject({ runID: "run_1", status: "completed" })
    expect(Api.routes.mcp.post).toMatchObject({ method: "POST", path: "/api/mcp" })
    expect(Api.routes.mcp.stream).toMatchObject({ method: "GET", path: "/api/mcp" })
    expect(Api.routes.mcp.remove).toMatchObject({ method: "DELETE", path: "/api/mcp" })
  })
})
