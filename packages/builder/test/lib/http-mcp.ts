/**
 * A tiny real MCP server over streamable HTTP, answering with plain JSON. It keeps the headers of every request, so
 * tests can see what a client sent.
 */
export interface ToolDefinition {
  name: string
  description?: string
  inputSchema?: Record<string, unknown>
  outputSchema?: Record<string, unknown>
  annotations?: Record<string, unknown>
  _meta?: Record<string, unknown>
}

export function httpMcp(
  options: {
    names?: () => string[]
    tools?: () => ToolDefinition[]
    description?: () => string
    inputSchema?: () => Record<string, unknown>
    outputSchema?: () => Record<string, unknown> | undefined
    annotations?: () => Record<string, unknown> | undefined
    /** What `resources/read` answers for an address. */
    resource?: (uri: string) => Record<string, unknown>[]
    /** What `tools/call` answers with. */
    call?: (name: string, args: unknown) => Record<string, unknown>
  } = {},
) {
  const seen: Headers[] = []
  const called: string[] = []
  const capabilities: unknown[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      seen.push(request.headers)
      if (request.method !== "POST") return new Response(null, { status: 405 })
      const message = (await request.json()) as {
        id?: number
        method: string
        params?: {
          protocolVersion?: string
          name?: string
          arguments?: unknown
          uri?: string
          capabilities?: unknown
          _meta?: Record<string, unknown>
        }
      }
      if (message.method === "initialize") capabilities.push(message.params?.capabilities)
      if (message.id === undefined) return new Response(null, { status: 202 })
      const result =
        message.method === "initialize"
          ? {
              protocolVersion: message.params?.protocolVersion,
              capabilities: { tools: {}, ...(options.resource ? { resources: {} } : {}) },
              serverInfo: { name: "http-echo", version: "1.0.0" },
            }
          : message.method === "tools/list"
            ? {
                tools: (
                  options.tools?.() ?? (options.names?.() ?? ["ping", "add"]).map((name): ToolDefinition => ({ name }))
                ).map((definition) => {
                  const outputSchema = "outputSchema" in definition ? definition.outputSchema : options.outputSchema?.()
                  const annotations = "annotations" in definition ? definition.annotations : options.annotations?.()
                  return {
                    name: definition.name,
                    description: definition.description ?? options.description?.() ?? "Answer.",
                    inputSchema: definition.inputSchema ?? options.inputSchema?.() ?? { type: "object" },
                    ...(outputSchema === undefined ? {} : { outputSchema }),
                    ...(annotations === undefined ? {} : { annotations }),
                    ...(definition._meta === undefined ? {} : { _meta: definition._meta }),
                  }
                }),
              }
            : message.method === "tools/call"
              ? (() => {
                  const name = message.params?.name ?? ""
                  called.push(name)
                  return (
                    options.call?.(name, message.params?.arguments) ?? {
                      content: [{ type: "text", text: `called:${name}` }],
                    }
                  )
                })()
              : message.method === "resources/read"
                ? { contents: options.resource?.(message.params?.uri ?? "") ?? [] }
                : {}
      return Response.json({ jsonrpc: "2.0", id: message.id, result })
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}/mcp`,
    seen,
    called,
    capabilities,
    [Symbol.asyncDispose]: () => server.stop(true),
  }
}
