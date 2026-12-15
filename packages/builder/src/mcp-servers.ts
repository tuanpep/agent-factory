export * as McpServers from "./mcp-servers"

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
 * `env` fills `${env:NAME}` in header values, for the names in `allowEnv` only: a name outside it, or in a URL, is
 * refused, so an item's author cannot read a secret the operator did not offer. Servers that start a command are
 * never started here: they belong in xone.json.
 */
export function pool(env: Record<string, string | undefined>, allowEnv: readonly string[] = []): Pool {
  const live = new Map<string, McpTools.Connection | { error: string }>()

  // Async, so a missing variable rejects like a failed connection instead of throwing.
  const connect = async (item: Registry.Of<"mcp">) =>
    McpTools.connect(item.spec.prefix, server(item.spec.transport, env, allowEnv))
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
          error: cause instanceof Error ? cause.message : String(cause),
        })),
      )
    },
    close,
    closeAll: async () => void (await Promise.all([...live.keys()].map(close))),
  }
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
    throw new Error("Stdio MCP servers are not started from the registry; define them in xone.json (mcp)")
  const [name] = refused(transport, allowEnv)
  if (name) throw new Error(`Environment variable ${name} is not allowed; list it in xone.json registry.allowEnv`)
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
