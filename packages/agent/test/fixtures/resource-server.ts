import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { z } from "zod"

/** A real MCP server over stdio whose tool returns the resource parts asked for. */
const server = new McpServer({ name: "resources", version: "1.0.0" })

server.registerResource(
  "doc",
  new ResourceTemplate("test://docs/{name}", { list: undefined }),
  {},
  async (uri, { name }) => {
    const text = (value: string) => ({ contents: [{ uri: uri.href, mimeType: "text/plain", text: value }] })
    if (name === "missing") throw new Error("no such document")
    if (name === "huge") return text("x".repeat(100_001))
    if (name === "empty") return { contents: [] }
    if (name === "slow") await Bun.sleep(30_000)
    if (name === "logo.png") return { contents: [{ uri: uri.href, mimeType: "image/png", blob: "iVBORw==" }] }
    return text(`contents of ${String(name)}`)
  },
)

server.registerTool(
  "give",
  {
    description: "Returns the given content parts.",
    inputSchema: {
      content: z.array(z.record(z.string(), z.unknown())),
      isError: z.boolean().optional(),
      /** Adds an embedded binary resource of this size, made here so the arguments stay small. */
      binaryBytes: z.number().optional(),
    },
  },
  async ({ content, isError, binaryBytes }) => {
    const binary = binaryBytes && {
      type: "resource",
      resource: { uri: "test://files/big", blob: Buffer.alloc(binaryBytes).toString("base64") },
    }
    return { content: [...content, ...(binary ? [binary] : [])] as never, ...(isError ? { isError } : {}) }
  },
)

await server.connect(new StdioServerTransport())
