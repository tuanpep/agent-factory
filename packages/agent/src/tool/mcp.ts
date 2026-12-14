export * as McpTools from "./mcp"

import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { z } from "zod"

import { Tool } from "../tool"

export type Server =
  | { command: string; args?: string[]; env?: Record<string, string>; cwd?: string }
  | { url: string; headers?: Record<string, string> }

export interface Connection {
  name: string
  /** One tool per remote tool, named `<server>_<tool>`. Their descriptions and output are untrusted text. */
  tools: Tool.Info[]
  close(): Promise<void>
}

const MAX_NAME = 64

/** Starts or reaches one MCP server and lists its tools. Rejects when the server cannot be reached. */
export async function connect(name: string, server: Server): Promise<Connection> {
  const client = new Client({ name: "xone", version: "0.1.0" })
  await client.connect(transport(server))
  const close = () => client.close()
  const listed = await client.listTools().catch(async (cause: unknown) => {
    await close().catch(() => undefined)
    throw cause
  })
  return { name, tools: listed.tools.map((remote) => adapt(name, client, remote)), close }
}

/**
 * Connects every server in parallel. A server that fails is skipped and reported on stderr by name, so the app
 * keeps running with the tools it did get.
 */
export async function connectAll(
  servers: Record<string, Server>,
): Promise<{ tools: Tool.Info[]; close(): Promise<void> }> {
  const settled = await Promise.all(
    Object.entries(servers).map(([name, server]) =>
      connect(name, server).catch((cause: unknown) => {
        console.error(`[mcp:${name}] failed to connect, skipping: ${cause instanceof Error ? cause.message : cause}`)
        return undefined
      }),
    ),
  )
  const connections = settled.filter((connection) => connection !== undefined)
  return {
    tools: connections.flatMap((connection) => connection.tools),
    close: async () =>
      void (await Promise.all(connections.map((connection) => connection.close().catch(() => undefined)))),
  }
}

function transport(server: Server) {
  return "command" in server
    ? new StdioClientTransport({
        command: server.command,
        args: server.args ?? [],
        env: server.env,
        cwd: server.cwd,
        stderr: "inherit",
      })
    : new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers: server.headers } })
}

type Remote = Awaited<ReturnType<Client["listTools"]>>["tools"][number]

function adapt(server: string, client: Client, remote: Remote): Tool.Info {
  const name = `${server}_${remote.name}`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, MAX_NAME)
  return Tool.define({
    name,
    description: `[${server}] ${remote.description ?? remote.title ?? remote.name}`,
    parameters: remote.inputSchema,
    strict: false,
    input: z.record(z.string(), z.unknown()),
    readOnly: remote.annotations?.readOnlyHint === true,
    resources: () => [remote.name],
    async execute(input, context) {
      const result = await client
        .callTool({ name: remote.name, arguments: input }, undefined, { signal: context.signal })
        .catch((cause: unknown) => {
          throw new Tool.Error(`MCP tool '${name}' failed: ${cause instanceof Error ? cause.message : cause}`)
        })
      const text = describe(result.content)
      if (result.isError) throw new Tool.Error(text || `MCP tool '${name}' reported an error.`)
      return text
    },
  })
}

/** Text parts verbatim; anything else as a short marker, because the model cannot read raw bytes here. */
function describe(content: unknown): string {
  if (!Array.isArray(content)) return ""
  return content
    .map((part: { type?: string; text?: string; mimeType?: string; resource?: { uri?: string } }) => {
      if (part.type === "text") return part.text ?? ""
      if (part.type === "image" || part.type === "audio") return `[${part.type}: ${part.mimeType}]`
      if (part.type === "resource") return `[resource: ${part.resource?.uri ?? "unknown"}]`
      if (part.type === "resource_link") return `[resource_link: ${(part as { uri?: string }).uri ?? "unknown"}]`
      return `[${part.type ?? "unknown"}]`
    })
    .join("\n")
}
