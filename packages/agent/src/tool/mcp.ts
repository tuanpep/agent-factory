export * as McpTools from "./mcp"

import { Client, ProtocolError, SdkHttpError, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio"
import { McpApp } from "@xone/contracts/mcp-app"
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
  /** The HTML of an app resource. Rejects when it is not one `text/html;profile=mcp-app` document within limits. */
  readApp(uri: string): Promise<AppDocument>
  close(): Promise<void>
}

export type AppDocument = { html: string; csp?: McpApp.Declared }

/** Stores a binary resource as a file of the run. */
export type SaveFile = (
  file: { filename: string; content: string; mediaType: string; encoding: "base64" },
  context: Tool.Context,
) => Promise<{ id: string; filename: string }>

export interface Options {
  /** Without it, binary resources are only named in the result. */
  saveFile?: SaveFile
  /** How long reading and saving the resources of one result may take. */
  resourceTimeoutMs?: number
  /**
   * Tell the server this client shows MCP apps. A tool that names an interface then also returns its structured
   * content, and `readApp` can fetch the interface.
   */
  apps?: boolean
}

const MAX_NAME = 64
/** Resources of one result: a server chooses how many to send, so what we read, keep and store is bounded. */
const MAX_LINKS = 5
const MAX_FILES = 10
const MAX_RESOURCE_CHARS = 100_000
const MAX_RESULT_RESOURCE_CHARS = 200_000
const MAX_RESOURCE_BYTES = 5 * 1024 * 1024
const RESOURCE_TIMEOUT_MS = 30_000
/** A server is third party, so listing its tools has to end. */
const MAX_PAGES = 100
const MAX_TOOLS = 1000

/**
 * Starts or reaches one MCP server and lists all its tools. Rejects when the server cannot be reached, lists more than
 * the page or tool limit, or lists two tools that would get the same name.
 */
export async function connect(name: string, server: Server, options: Options = {}): Promise<Connection> {
  // `auto` probes `server/discover` (2026-07-28) and falls back to `initialize` for older servers. We offer no way to
  // answer a server that asks for input, so such a result fails the call instead.
  const client = new Client(
    { name: "xone", version: "0.1.0" },
    {
      versionNegotiation: { mode: "auto" },
      inputRequired: { autoFulfill: false },
      ...(options.apps
        ? { capabilities: { extensions: { [McpApp.EXTENSION]: { mimeTypes: [McpApp.MIME_TYPE] } } } }
        : {}),
    },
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
  const readApp = (uri: string) => readDocument(client, uri).catch(refuse)
  return { name, tools: listed.map((remote) => adapt(name, client, remote, remoteServer, options)), readApp, close }
}

async function readDocument(client: Client, uri: string): Promise<AppDocument> {
  if (!uri.startsWith("ui://")) throw new Tool.Error("An app resource is a ui:// address.")
  const signal = AbortSignal.timeout(RESOURCE_TIMEOUT_MS)
  const { contents } = await client.readResource({ uri }, { signal, cacheMode: "bypass" })
  const [only] = contents as (Contents & { _meta?: unknown })[]
  if (contents.length !== 1 || !only || only.uri !== uri || only.mimeType !== McpApp.MIME_TYPE)
    throw new Tool.Error(`An app resource is one ${McpApp.MIME_TYPE} document with the requested address.`)
  const size =
    typeof only.text === "string"
      ? Buffer.byteLength(only.text)
      : typeof only.blob === "string"
        ? Buffer.byteLength(only.blob, "base64")
        : undefined
  if (size === undefined || size === 0) throw new Tool.Error("The app resource has no content.")
  if (size > McpApp.MAX_HTML_BYTES) throw new Tool.Error(`The app is over the limit of ${McpApp.MAX_HTML_BYTES} bytes.`)
  const csp = declared(only._meta)
  return {
    html: only.text ?? Buffer.from(only.blob!, "base64").toString("utf8"),
    ...(csp ? { csp } : {}),
  }
}

const UiMeta = z.object({
  resourceUri: z.string().optional(),
  visibility: z.array(McpApp.Visibility).optional(),
  csp: McpApp.Declared.optional(),
})

const uiOf = (meta: unknown) => (meta as { ui?: unknown } | undefined)?.ui

/** The hosts a resource or listing declares, dropped altogether when the declaration is not of the expected shape. */
function declared(meta: unknown) {
  return UiMeta.safeParse(uiOf(meta)).data?.csp
}

/**
 * A tool's MCP Apps facts. A `_meta.ui` that cannot be read hides the tool from the model rather than offering it:
 * the server may have meant it for its app only.
 */
function toolUi(meta: unknown): Tool.Ui | undefined {
  const raw = uiOf(meta)
  if (raw === undefined) return undefined
  const parsed = UiMeta.safeParse(raw)
  if (!parsed.success) return { visibility: [] }
  const { resourceUri, visibility, csp } = parsed.data
  return {
    visibility: visibility ?? ["model", "app"],
    ...(resourceUri?.startsWith("ui://") ? { resourceUri } : {}),
    ...(csp ? { csp } : {}),
  }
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

function adapt(server: string, client: Client, remote: Remote, remoteServer: boolean, options: Options): Tool.Info {
  const name = toolName(server, remote.name)
  const outputSchema = normalizeObject(remote.outputSchema)
  const annotations = normalizeObject(remote.annotations)
  const ui = toolUi(remote._meta)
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
        // A failed call reads and stores nothing.
        const described = await describe(result.content, context, result.isError ? {} : { client, ...options })
        const text = withStructured(described, result.content, result.structuredContent)
        if (result.isError) throw new Tool.Error(text || `MCP tool '${name}' reported an error.`)
        return options.apps && ui?.resourceUri && result.structuredContent !== undefined
          ? { output: text, structured: result.structuredContent }
          : text
      },
    })
    return { ...tool, ...(ui ? { ui } : {}), rebindRemote: (remoteName: string) => make(remoteName) }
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

type Part = {
  type?: string
  text?: string
  mimeType?: string
  uri?: string
  size?: number
  resource?: Contents
}
type Contents = { uri?: string; mimeType?: string; text?: string; blob?: string }

/**
 * Text parts and text resources verbatim, binary resources saved as files, linked resources read from the server that
 * sent the link, and anything else as a short marker. A resource that cannot be used is a note, never a failed call.
 * A link is only ever an argument of `resources/read`: we never request it ourselves.
 */
async function describe(content: unknown, context: Tool.Context, options: Options & { client?: Client }) {
  if (!Array.isArray(content)) return ""
  const timeout = AbortSignal.timeout(options.resourceTimeoutMs ?? RESOURCE_TIMEOUT_MS)
  const signal = context.signal ? AbortSignal.any([context.signal, timeout]) : timeout
  const used = { links: 0, files: 0, chars: 0 }

  const render = async (contents: Contents): Promise<string> => {
    const label = `resource ${oneLine(contents.uri)}${contents.mimeType ? ` (${oneLine(contents.mimeType)})` : ""}`
    if (typeof contents.text === "string") {
      const length = contents.text.length
      if (length > MAX_RESOURCE_CHARS)
        return `[${label} not included: ${length} characters, over the limit of ${MAX_RESOURCE_CHARS}]`
      if (used.chars + length > MAX_RESULT_RESOURCE_CHARS)
        return `[${label} not included: this result's resources are over ${MAX_RESULT_RESOURCE_CHARS} characters]`
      used.chars += length
      return `[${label}]\n${contents.text}\n[end of resource]`
    }
    if (typeof contents.blob !== "string") return `[${label} not included: it has no content]`
    const bytes = Buffer.byteLength(contents.blob, "base64")
    const refused = (reason: string) => `[${label}, ${bytes} bytes, not saved: ${reason}]`
    if (bytes > MAX_RESOURCE_BYTES) return refused(`over the limit of ${MAX_RESOURCE_BYTES} bytes`)
    if (!options.saveFile) return refused("file storage is not available")
    if (used.files >= MAX_FILES) return refused(`only ${MAX_FILES} files are saved from one result`)
    if (signal.aborted) return refused("the time limit for resources was reached")
    // One artifact per execution and call ID, so each file of a result takes its own.
    const callID = `${context.callID}#resource-${++used.files}`
    const file = {
      filename: fileName(contents.uri),
      content: contents.blob,
      mediaType: mediaType(contents.mimeType),
      encoding: "base64" as const,
    }
    return within(signal, options.saveFile(file, { ...context, callID, signal })).then(
      (saved) => `[${label}, ${bytes} bytes, saved as file "${saved.filename}", artifact ${saved.id}]`,
      (cause: unknown) =>
        refused(
          signal.aborted
            ? "the time limit for resources was reached"
            : cause instanceof Tool.Error
              ? cause.message
              : "saving it failed",
        ),
    )
  }

  const follow = async (link: Part) => {
    const label = `resource_link ${oneLine(link.uri)}`
    if (!options.client || link.uri === undefined) return `[${label}]`
    const skipped = (reason: string) => `[${label} not read: ${reason}]`
    if (used.links >= MAX_LINKS) return skipped(`only ${MAX_LINKS} linked resources are read from one result`)
    if ((link.size ?? 0) > MAX_RESOURCE_BYTES) return skipped(`over the limit of ${MAX_RESOURCE_BYTES} bytes`)
    if (signal.aborted) return skipped("the time limit for resources was reached")
    used.links++
    const read = await options.client.readResource({ uri: link.uri }, { signal, cacheMode: "bypass" }).then(
      (result) => ({ contents: result.contents as Contents[] }),
      (cause: unknown) => ({
        failed: signal.aborted ? "the time limit for resources was reached" : describeFailure(cause),
      }),
    )
    if ("failed" in read) return skipped(read.failed)
    if (!read.contents.length) return skipped("the server returned no content")
    const parts: string[] = []
    for (const contents of read.contents.slice(0, MAX_FILES)) parts.push(await render(contents))
    if (read.contents.length > MAX_FILES) parts.push(skipped(`only its first ${MAX_FILES} contents are used`))
    return parts.join("\n")
  }

  const output: string[] = []
  // In order, so the limits fall on the same parts every time.
  for (const part of content as Part[]) {
    if (part.type === "text") output.push(part.text ?? "")
    else if (part.type === "image" || part.type === "audio") output.push(`[${part.type}: ${part.mimeType}]`)
    else if (part.type === "resource" && part.resource) output.push(await render(part.resource))
    else if (part.type === "resource_link") output.push(await follow(part))
    else output.push(`[${part.type ?? "unknown"}]`)
  }
  return output.join("\n")
}

/** Rejects when the signal aborts, even if the work ignores it. */
function within<T>(signal: AbortSignal, work: Promise<T>) {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener("abort", abort, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort))
  })
}

/** A server's URI or media type as part of a note: one line, and short. */
function oneLine(value: string | undefined) {
  return (value ?? "unknown").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "").slice(0, 300)
}

/** The last segment of the URI as a plain filename. */
function fileName(uri: string | undefined) {
  const segment = (uri ?? "").split(/[?#]/)[0]!.split("/").filter(Boolean).at(-1) ?? ""
  const name = Array.from(segment.replace(/[\\\p{Cc}\p{Cf}\p{Cs}:]/gu, ""))
    .slice(-60)
    .join("")
  return name === "" || name === "." || name === ".." ? "resource" : name
}

function mediaType(value: string | undefined) {
  return value && value.length <= 200 && /^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/.test(value)
    ? value
    : "application/octet-stream"
}
