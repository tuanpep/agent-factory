import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { z } from "zod"

/** A tiny real MCP server over stdio for the adapter tests. */
const server = new McpServer({ name: "echo", version: "1.0.0" })

server.registerTool(
  "echo",
  { description: "Echo the text back.", inputSchema: { text: z.string() }, annotations: { readOnlyHint: true } },
  async ({ text }) => ({ content: [{ type: "text", text }] }),
)
server.registerTool(
  "add",
  { description: "Add two numbers.", inputSchema: { a: z.number(), b: z.number() } },
  async ({ a, b }) => ({
    content: [
      { type: "text", text: String(a + b) },
      { type: "image", data: "AAAA", mimeType: "image/png" },
    ],
  }),
)
server.registerTool("fail", { description: "Always fails." }, async () => ({
  isError: true,
  content: [{ type: "text", text: "nope" }],
}))
server.registerTool("slow", { description: "Never answers quickly." }, async ({ signal }) => {
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 30_000)
    signal.addEventListener("abort", () => (clearTimeout(timer), resolve(undefined)))
  })
  return { content: [{ type: "text", text: "late" }] }
})

await server.connect(new StdioServerTransport())
