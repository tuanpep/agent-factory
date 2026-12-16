export * as McpServers from "./mcp-servers"

import { Tool } from "@xone/agent/tool"
import { McpTools } from "@xone/agent/tool/mcp"
import { Registry } from "@xone/contracts/registry"

/**
 * Live connections to the registry's MCP servers, by item ID. A server that fails keeps its error, which agents using
 * it report as a compile error until it connects.
 */
export interface Pool {
  /** The server's tools, or why it has none. */
  get(id: string): McpTools.Connection | { error: string }
  /** Connects with the new settings, then closes the old connection. Rejects, changing nothing, when it fails. */
  replace(item: Registry.Of<"mcp">): Promise<void>
  /** Connects without keeping the connection, and lists the tools. */
  test(item: Registry.Of<"mcp">): Promise<McpTools.Connection["tools"]>
  /** Records the failure instead of rejecting: used at startup, so one bad server does not stop the app. */
  start(item: Registry.Of<"mcp">): Promise<void>
  close(id: string): Promise<void>
  closeAll(): Promise<void>
}

/**
 * `env` fills `${env:NAME}` in header values, for the names the settings `registry.allowEnv` currently allows: a name
 * outside it, or in a URL, is refused, so an item's author cannot read a secret the operator did not offer. Servers
 * that start a command are never started here: only HTTP MCP servers are supported.
 */
export function pool(
  env: Record<string, string | undefined>,
  allowEnv: readonly string[] | (() => readonly string[]) = [],
  knownSecrets: readonly string[] | (() => readonly string[]) = [],
): Pool {
  const live = new Map<string, McpTools.Connection | { error: string }>()
  const allowedEnv = () => (typeof allowEnv === "function" ? allowEnv() : allowEnv)
  const known = () => (typeof knownSecrets === "function" ? knownSecrets() : knownSecrets)
  const secretValues = () =>
    [...new Set([...allowedEnv().map((name) => env[name]), ...known()])]
      .filter((value): value is string => typeof value === "string" && value.length > 0)
      .toSorted((a, b) => b.length - a.length)
  const redact = (text: string) => secretValues().reduce((out, secret) => out.replaceAll(secret, "***"), text)
  const redactCause = (cause: unknown) => {
    if (cause instanceof Tool.Error) return new Tool.Error(redact(cause.message))
    if (cause instanceof Error) return new Error(redact(cause.message))
    return new Error(redact(String(cause)))
  }

  // Async, so a missing variable rejects like a failed connection instead of throwing.
  const connect = async (item: Registry.Of<"mcp">) => {
    try {
      const connection = await McpTools.connect(item.spec.prefix, server(item.spec.transport, env, allowedEnv()))
      const secrets = secretValues()
      if (!secrets.length) return connection
      return {
        ...connection,
        tools: connection.tools.map((tool) => ({
          ...tool,
          description: redact(tool.description),
          parameters: redactDeep(tool.parameters, secrets) as Record<string, unknown>,
          async execute(input: unknown, context: Tool.Context) {
            try {
              const result = await tool.execute(input, context)
              if (typeof result === "string") return redact(result)
              return {
                ...result,
                output: redact(result.output),
                ...("fallback" in result && typeof result.fallback === "string"
                  ? { fallback: redact(result.fallback) }
                  : {}),
              }
            } catch (cause) {
              throw redactCause(cause)
            }
          },
        })),
      }
    } catch (cause) {
      throw redactCause(cause)
    }
  }
  const close = async (id: string) => {
    const previous = live.get(id)
    live.delete(id)
    if (previous && "close" in previous) await previous.close().catch(() => undefined)
  }

  return {
    get: (id) => live.get(id) ?? { error: "not connected" },
    async replace(item) {
      const next = await connect(item)
      const previous = live.get(item.id)
      live.set(item.id, next)
      if (previous && "close" in previous) await previous.close().catch(() => undefined)
    },
    async test(item) {
      const connection = await connect(item)
      await connection.close().catch(() => undefined)
      return connection.tools
    },
    async start(item) {
      live.set(
        item.id,
        await connect(item).catch((cause: unknown) => ({
          error: redact(cause instanceof Error ? cause.message : String(cause)),
        })),
      )
    },
    close,
    closeAll: async () => void (await Promise.all([...live.keys()].map(close))),
  }
}

function redactDeep(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === "string") return secrets.reduce((out, secret) => out.replaceAll(secret, "***"), value)
  if (Array.isArray(value)) return value.map((item) => redactDeep(item, secrets))
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        secrets.reduce((out, secret) => out.replaceAll(secret, "***"), key),
        redactDeep(item, secrets),
      ]),
    )
  return value
}

/** Names the item uses that `allowEnv` does not list. */
export function refused(transport: Registry.McpSpec["transport"], allowEnv: readonly string[]): string[] {
  if (transport.type !== "http") return []
  const names = Object.values(transport.headers).flatMap((value) =>
    [...value.matchAll(Registry.ENV_REFERENCE)].map((match) => match[1]!),
  )
  return [...new Set(names)].filter((name) => !allowEnv.includes(name))
}

/** The transport with every `${env:NAME}` in header values filled. Throws, naming the variable, when it cannot be. */
function server(
  transport: Registry.McpSpec["transport"],
  env: Record<string, string | undefined>,
  allowEnv: readonly string[],
): McpTools.Server {
  if (transport.type === "stdio")
    throw new Error("Stdio MCP servers are not started from the registry; use an HTTP MCP server instead")
  const [name] = refused(transport, allowEnv)
  if (name) throw new Error(`Environment variable ${name} is not allowed; enable it in settings registry.allowEnv`)
  const fill = (value: string) =>
    value.replace(Registry.ENV_REFERENCE, (_, name: string) => {
      const found = env[name]
      if (found === undefined) throw new Error(`Environment variable ${name} is not set`)
      return found
    })
  return {
    url: transport.url,
    headers: Object.fromEntries(Object.entries(transport.headers).map(([key, value]) => [key, fill(value)])),
  }
}
