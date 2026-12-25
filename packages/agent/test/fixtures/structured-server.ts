import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { z } from "zod"

/** A real MCP server over stdio whose tools answer with `structuredContent`. */
const server = new McpServer({ name: "structured", version: "1.0.0" })

const data = { city: "Hue", temperature: 31 }

server.registerTool(
  "only",
  { description: "Structured only.", outputSchema: { city: z.string(), temperature: z.number() } },
  () => ({
    content: [],
    structuredContent: data,
  }),
)
server.registerTool("repeated", { description: "The text repeats it, formatted differently." }, () => ({
  content: [{ type: "text", text: JSON.stringify({ temperature: 31, city: "Hue" }, null, 2) }],
  structuredContent: data,
}))
server.registerTool("quoted", { description: "The text quotes it in a sentence." }, () => ({
  content: [{ type: "text", text: `Result: ${JSON.stringify(data)}` }],
  structuredContent: data,
}))
server.registerTool("summary", { description: "The text says something else." }, () => ({
  content: [{ type: "text", text: "Warm today." }],
  structuredContent: data,
}))
server.registerTool("fail", { description: "Fails with details." }, () => ({
  isError: true,
  content: [],
  structuredContent: { code: "no_station" },
}))
server.registerTool(
  "echo",
  { description: "Answers with the value as structured content.", inputSchema: { value: z.string() } },
  ({ value }) => ({ content: [{ type: "text", text: "Done." }], structuredContent: { value } }),
)

await server.connect(new StdioServerTransport())
