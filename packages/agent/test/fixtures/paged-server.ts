import { Server } from "@modelcontextprotocol/sdk/server/index.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js"

/**
 * A real MCP server over stdio that lists `pages` of tool names one page at a time; with `endless` it keeps returning a
 * cursor after the last page. Tools named `typed*` declare an output schema and answer without structured content.
 */
const { pages, endless } = JSON.parse(process.argv[2]!) as { pages: string[][]; endless?: boolean }
const server = new Server({ name: "paged", version: "1.0.0" }, { capabilities: { tools: {} } })

server.setRequestHandler(ListToolsRequestSchema, (request) => {
  const index = Number(request.params?.cursor ?? 0)
  return {
    tools: (pages[index] ?? []).map((name) => ({
      name,
      inputSchema: { type: "object" as const },
      ...(name.startsWith("typed") ? { outputSchema: { type: "object" as const } } : {}),
    })),
    ...(endless || index + 1 < pages.length ? { nextCursor: String(index + 1) } : {}),
  }
})
server.setRequestHandler(CallToolRequestSchema, (request) => ({
  content: [{ type: "text" as const, text: request.params.name }],
}))

await server.connect(new StdioServerTransport())
