export * as McpTools from "./mcp"

import { Client, ProtocolError, SdkHttpError, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio"
import { z } from "zod"

import { Tool } from "../tool"

export type Fetch = (input: URL | Request | string, init?: RequestInit) => Promise<Response>

export type Server =
  | { command: string; args?: string[]; env?: Record<string, string>; cwd?: string }
  | { url: string; headers?: Record<string, string>; fetch?: Fetch }

export interface Connection {
  name: string
  /** One tool per remote tool, named `<server>_<tool>`. Their descriptions and output are untrusted text. */
  tools: Tool.Info[]
  close(): Promise<void>
}

const MAX_NAME = 64
/** A server is third party, so listing its tools has to end. */
const MAX_PAGES = 100
const MAX_TOOLS = 1000

/**
 * Starts or reaches one MCP server and lists all its tools. Rejects when the server cannot be reached, lists more than
 * the page or tool limit, or lists two tools that would get the same name.
 */
export async function connect(name: string, server: Server): Promise<Connection> {
  // `auto` probes `server/discover` (2026-07-28) and falls back to `initialize` for older servers. We offer no way to
  // answer a server that asks for input, so such a result fails the call instead.
  const client = new Client(
    { name: "xone", version: "0.1.0" },
    { versionNegotiation: { mode: "auto" }, inputRequired: { autoFulfill: false } },
  )
  const remoteServer = "url" in server
  // What an HTTP server answers with is not ours to repeat: it may be any service the URL reaches.
  const refuse = (cause: unknown): never => {
    throw remoteServer ? new Error(describeFailure(cause)) : cause
  }
  await client.connect(transport(server)).catch(refuse)
  const close = () => client.close()
  const listed = await list(client, name).catch(async (cause: unknown) => {
    await close().catch(() => undefined)
    return refuse(cause)
  })
  return { name, tools: listed.map((remote) => adapt(name, client, remote, remoteServer)), close }
}

/**
 * Every page of the server's tools. These errors are built only from our own facts: a tool name or a cursor is part of
 * the server's response, so tools are identified by their position in the list.
 */
async function list(client: Client, server: string) {
  const tools: Remote[] = []
  const positions = new Map<string, number>()
  let cursor: string | undefined
  let pages = 0
  do {
    if (++pages > MAX_PAGES)
      throw new Tool.Error(`MCP server '${server}' lists its tools in more than ${MAX_PAGES} pages.`)
    // `listTools()` without a cursor would walk every page itself, under its own limits.
    const page = await client.request({ method: "tools/list", params: cursor === undefined ? {} : { cursor } })
    if (tools.length + page.tools.length > MAX_TOOLS)
      throw new Tool.Error(`MCP server '${server}' lists more than ${MAX_TOOLS} tools.`)
    for (const remote of page.tools) {
      const name = toolName(server, remote.name)
      const first = positions.get(name)
      tools.push(remote)
      if (first !== undefined)
        throw new Tool.Error(
          `MCP server '${server}': tools ${first} and ${tools.length} in its list get the same name once limited to ` +
            `letters, digits, '_' and '-' and cut to ${MAX_NAME} characters. Rename one on the server.`,
        )
      positions.set(name, tools.length)
    }
    cursor = page.nextCursor
  } while (cursor !== undefined)
  return tools
}

function toolName(server: string, remoteName: string) {
  return `${server}_${remoteName}`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, MAX_NAME)
}

/** Why an HTTP server failed, built only from facts we own: never a response body or a JSON-RPC message. */
function describeFailure(cause: unknown): string {
  // Our own refusals and network errors, raised by the injected fetch.
  if (cause instanceof Tool.Error) return cause.message
  if (cause instanceof ProtocolError) return `The server answered with MCP error ${cause.code}.`
  if (cause instanceof SdkHttpError && cause.status >= 300)
    return cause.status < 400
      ? `The server answered with HTTP ${cause.status}; redirects to another origin are not followed.`
      : `The server answered with HTTP ${cause.status}.`
  // Version negotiation wraps what the probe failed with.
  const inner =
    cause instanceof Error ? (cause.cause ?? (cause as { data?: { cause?: unknown } }).data?.cause) : undefined
  if (inner !== undefined && inner !== cause) return describeFailure(inner)
  return "Could not connect, or the server sent an invalid response."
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
    : new StreamableHTTPClientTransport(new URL(server.url), {
        requestInit: { headers: server.headers },
        ...(server.fetch === undefined ? {} : { fetch: server.fetch }),
      })
}

type Remote = Awaited<ReturnType<Client["listTools"]>>["tools"][number]

function adapt(server: string, client: Client, remote: Remote, remoteServer: boolean): Tool.Info {
  const name = toolName(server, remote.name)
  const outputSchema = normalizeObject(remote.outputSchema)
  const annotations = normalizeObject(remote.annotations)
  const make = (callName: string): Tool.Info => {
    const tool = Tool.define({
      name,
      remoteName: remote.name,
      description: `[${server}] ${remote.description ?? remote.title ?? remote.name}`,
      parameters: remote.inputSchema,
      strict: false,
      trust: "untrusted",
      ...(outputSchema === undefined ? {} : { outputSchema }),
      ...(annotations === undefined ? {} : { annotations }),
      input: z.record(z.string(), z.unknown()),
      readOnly: remote.annotations?.readOnlyHint === true,
      resources: () => [remote.name],
      async execute(input, context) {
        const result = await client
          // The definition gives the SDK this tool's output schema and parameter headers, whichever page listed it.
          .callTool(
            { name: callName, arguments: input },
            { signal: context.signal, toolDefinition: { ...remote, name: callName } },
          )
          .catch((cause: unknown) => {
            // No answer from the server: the call may have reached it.
            // A JSON-RPC error is the server's answer to the call; anything else from HTTP may carry a raw body.
            const reason =
              remoteServer && !(cause instanceof ProtocolError)
                ? describeFailure(cause)
                : cause instanceof Error
                  ? cause.message
                  : String(cause)
            throw new Tool.Error(`MCP tool '${name}' failed: ${reason}`, { unknown: true })
          })
        const text = withStructured(describe(result.content), result.content, result.structuredContent)
        if (result.isError) throw new Tool.Error(text || `MCP tool '${name}' reported an error.`)
        return text
      },
    })
    return { ...tool, rebindRemote: (remoteName: string) => make(remoteName) }
  }
  return make(remote.name)
}

/** Drops undefined values and sorts object keys, so equal metadata always hashes and persists the same. */
function normalizeObject(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined
  const normalized = normalize(value)
  return normalized && typeof normalized === "object" && !Array.isArray(normalized)
    ? (normalized as Record<string, unknown>)
    : undefined
}

function normalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalize)
  if (value === null || typeof value !== "object") return value
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, item]) => [key, normalize(item)])
  return Object.fromEntries(entries)
}

/**
 * `structuredContent` as one line of JSON after the text, unless the text already holds it: servers are asked to repeat
 * it there for older clients. It is part of the output, so it is screened and shortened like the text.
 */
function withStructured(text: string, content: unknown, structured: unknown) {
  if (structured === undefined) return text
  const json = JSON.stringify(structured)
  const parts = Array.isArray(content) ? (content as { type?: string; text?: string }[]) : []
  if (text.includes(json) || parts.some((part) => part.type === "text" && holds(part.text ?? "", structured)))
    return text
  return text ? `${text}\n${json}` : json
}

function holds(text: string, value: unknown) {
  try {
    return Bun.deepEquals(JSON.parse(text), value, true)
  } catch {
    return false
  }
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
