export * as McpServers from "./mcp-servers"

import { McpTools } from "@xone/agent/tool/mcp"
import type { Registry } from "@xone/contracts/registry"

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

/** `env` fills `${env:NAME}` in a server's command arguments, environment, URL and headers. */
export function pool(env: Record<string, string | undefined>): Pool {
  const live = new Map<string, McpTools.Connection | { error: string }>()

  // Async, so a missing variable rejects like a failed connection instead of throwing.
  const connect = async (item: Registry.Of<"mcp">) =>
    McpTools.connect(item.spec.prefix, server(item.spec.transport, env))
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

/** The transport with every `${env:NAME}` filled. Throws, naming the variable, when one is not set. */
function server(transport: Registry.McpSpec["transport"], env: Record<string, string | undefined>): McpTools.Server {
  const fill = (value: string) =>
    value.replace(/\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name: string) => {
      const found = env[name]
      if (found === undefined) throw new Error(`Environment variable ${name} is not set`)
      return found
    })
  const fillAll = (record: Record<string, string>) =>
    Object.fromEntries(Object.entries(record).map(([key, value]) => [key, fill(value)]))
  return transport.type === "stdio"
    ? {
        command: fill(transport.command),
        args: transport.args.map(fill),
        // Left out when empty, so the server gets the SDK's default environment (PATH and the like).
        ...(Object.keys(transport.env).length ? { env: fillAll(transport.env) } : {}),
      }
    : { url: fill(transport.url), headers: fillAll(transport.headers) }
}
