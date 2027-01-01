export * as McpServers from "./mcp-servers"

import { Redact } from "@xone/agent/redact"
import { Tool } from "@xone/agent/tool"
import { McpTools } from "@xone/agent/tool/mcp"
import { Registry } from "@xone/contracts/registry"
import type { Toolbox } from "@xone/contracts/toolbox"
import { HttpFetch } from "@xone/tools/http-fetch"

import { Secrets } from "./secrets"

/** One HTTP MCP server to connect to: a toolbox source, keyed by `id`. */
export interface Target {
  id: string
  prefix: string
  transport: Toolbox.McpSource["transport"]
  /** Whether `${env:NAME}` may be filled now. Asked at connect and on every call, as the owner's role can change. */
  mayUseEnv(): boolean
  /** Whether an admin turned MCP apps on for this toolbox: only then is the server told this client shows them. */
  apps?: boolean
}

/**
 * Live connections to MCP servers, by target key. A server that fails keeps its error, which agents using it report
 * as a compile error until it connects.
 */
export interface Pool {
  /** The server's tools, or why it has none. */
  get(id: string): McpTools.Connection | { error: string }
  /** Connects with the new settings, then closes the old connection. Rejects, changing nothing, when it fails. */
  replace(item: Target): Promise<void>
  /** Connects without keeping the connection, and lists the tools. */
  test(item: Target): Promise<McpTools.Connection["tools"]>
  /** Like `test`, and reads the interfaces of the tools `select` keeps, when the target has apps on. */
  discover(item: Target, select: (tools: Tool.Info[]) => Tool.Info[]): Promise<Discovery>
  /**
   * Connects with current settings and closes the old connection, recording the failure instead of rejecting: used
   * at startup and when settings change, so one bad server does not stop the app.
   */
  start(item: Target): Promise<void>
  close(id: string): Promise<void>
  closeAll(): Promise<void>
}

export interface Discovery {
  tools: Tool.Info[]
  /** By tool name: the HTML and declaration of each selected tool's app that could be read. */
  apps: Map<string, McpTools.AppDocument>
  /** Why an app could not be read, by tool name. The tool still works as text. */
  failures: Map<string, string>
}

/**
 * `env` fills `${env:NAME}` in header values, for the names the settings `registry.allowEnv` currently allows: a name
 * outside it, or in a URL, is refused, so an author cannot read a secret the operator did not offer. The name also
 * needs a target that `mayUseEnv`: the author picks the server, so whoever fills a name can read its value.
 */
export function pool(
  env: Record<string, string | undefined>,
  allowEnv: readonly string[] | (() => readonly string[]) = [],
  knownSecrets: readonly string[] | (() => readonly string[]) = [],
  approvedInternalHosts: readonly string[] | (() => readonly string[]) = [],
  saveFile?: McpTools.SaveFile,
  gate?: (url: URL) => void,
): Pool {
  const live = new Map<string, McpTools.Connection | { error: string }>()
  const allowedEnv = () => (typeof allowEnv === "function" ? allowEnv() : allowEnv)
  const known = () => (typeof knownSecrets === "function" ? knownSecrets() : knownSecrets)
  const allowedInternal = () =>
    typeof approvedInternalHosts === "function" ? approvedInternalHosts() : approvedInternalHosts
  const mcpFetch = HttpFetch.create({ policy: () => ({ approvedInternalHosts: allowedInternal(), gate }) })
  const secretsList = (extra: readonly string[] = []) =>
    [...new Set([...allowedEnv().map((name) => env[name]), ...known(), ...extra])]
      .filter((value): value is string => typeof value === "string" && value.length > 0)
      .toSorted((a, b) => b.length - a.length)
  const redactCauseWith = (cause: unknown, secrets: readonly string[]) => {
    const redact = (text: string) => Redact.text(text, secrets)
    if (cause instanceof Tool.Error) return new Tool.Error(redact(cause.message))
    if (cause instanceof Error) return new Error(redact(cause.message))
    return new Error(redact(String(cause)))
  }

  // A file cannot be redacted, so one holding a known secret is not stored.
  const saveSafely: McpTools.SaveFile | undefined =
    saveFile &&
    (async (file, context) => {
      const text = Buffer.from(file.content, "base64").toString()
      const secrets = secretsList()
      if (Redact.text(text, secrets) !== text) throw new Tool.Error("it contains a secret value")
      return saveFile({ ...file, filename: Redact.text(file.filename, secrets) }, context)
    })

  // Async, so a missing variable rejects like a failed connection instead of throwing.
  const connect = async (item: Target) => {
    try {
      const connection = await McpTools.connect(item.prefix, server(item, env, allowedEnv(), mcpFetch), {
        saveFile: saveSafely,
        ...(item.apps ? { apps: true } : {}),
      })
      // The open connection holds the filled headers, so losing the right to them has to stop its calls too.
      const usesEnv = envNames(item.transport).length > 0
      const checkEnv = () => {
        if (usesEnv && !item.mayUseEnv()) throw new Tool.Error(OWNER_NEEDS_ADMIN)
      }
      // Keep the secrets resolved at connect time redacted until this connection closes, while also redacting any
      // newly known secret values from later settings or toolbox updates.
      const resolved = secretsList()
      const activeSecrets = () => secretsList(resolved)
      const redact = (text: string) => Redact.text(text, activeSecrets())
      // Structured content cannot be rewritten in step with the text, so one holding a secret is dropped.
      const redactResult = (result: Awaited<ReturnType<Tool.Info["execute"]>>) => {
        if (typeof result === "string") return redact(result)
        const { structured, ...rest } = result
        return {
          ...rest,
          output: redact(result.output),
          ...("fallback" in result && typeof result.fallback === "string" ? { fallback: redact(result.fallback) } : {}),
          ...(structured !== undefined && Bun.deepEquals(Redact.value(structured, activeSecrets()), structured)
            ? { structured }
            : {}),
        } as Awaited<ReturnType<Tool.Info["execute"]>>
      }
      return {
        ...connection,
        async readApp(uri: string) {
          const found = await connection.readApp(uri).catch((cause: unknown) => {
            throw redactCauseWith(cause, activeSecrets())
          })
          return { ...found, html: redact(found.html) }
        },
        tools: connection.tools.map((tool) => {
          const redacted: Tool.Info = {
            ...tool,
            name: redact(tool.name),
            ...(tool.remoteName === undefined ? {} : { remoteName: redact(tool.remoteName) }),
            description: redact(tool.description),
            parameters: Redact.value(tool.parameters, activeSecrets()) as Record<string, unknown>,
            ...(tool.outputSchema === undefined
              ? {}
              : { outputSchema: Redact.value(tool.outputSchema, activeSecrets()) as Record<string, unknown> }),
            ...(tool.annotations === undefined
              ? {}
              : { annotations: Redact.value(tool.annotations, activeSecrets()) as Record<string, unknown> }),
            ...(tool.resources === undefined
              ? {}
              : { resources: (input: unknown) => tool.resources?.(input).map(redact) ?? [] }),
            ...(tool.rebindRemote === undefined
              ? {}
              : {
                  rebindRemote: (remoteName: string) => {
                    const rebound = tool.rebindRemote!(remoteName)
                    return {
                      ...rebound,
                      name: redact(rebound.name),
                      ...(rebound.remoteName === undefined ? {} : { remoteName: redact(rebound.remoteName) }),
                      description: redact(rebound.description),
                      parameters: Redact.value(rebound.parameters, activeSecrets()) as Record<string, unknown>,
                      ...(rebound.outputSchema === undefined
                        ? {}
                        : {
                            outputSchema: Redact.value(rebound.outputSchema, activeSecrets()) as Record<
                              string,
                              unknown
                            >,
                          }),
                      ...(rebound.annotations === undefined
                        ? {}
                        : {
                            annotations: Redact.value(rebound.annotations, activeSecrets()) as Record<string, unknown>,
                          }),
                      async execute(input: unknown, context: Tool.Context) {
                        checkEnv()
                        try {
                          return redactResult(await rebound.execute(input, context))
                        } catch (cause) {
                          throw redactCauseWith(cause, activeSecrets())
                        }
                      },
                    }
                  },
                }),
            async execute(input: unknown, context: Tool.Context) {
              checkEnv()
              try {
                return redactResult(await tool.execute(input, context))
              } catch (cause) {
                throw redactCauseWith(cause, activeSecrets())
              }
            },
          }
          return redacted
        }),
      }
    } catch (cause) {
      throw redactCauseWith(cause, secretsList())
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
    async discover(item, select) {
      const connection = await connect(item)
      const apps = new Map<string, McpTools.AppDocument>()
      const failures = new Map<string, string>()
      // One at a time, and an address shared by several tools is read once.
      const read = new Map<string, Promise<McpTools.AppDocument>>()
      for (const tool of item.apps ? select(connection.tools) : []) {
        const uri = tool.ui?.resourceUri
        if (!uri) continue
        const document = read.get(uri) ?? connection.readApp(uri)
        read.set(uri, document)
        await document.then(
          (found) => apps.set(tool.name, found),
          (cause: unknown) => failures.set(tool.name, cause instanceof Error ? cause.message : String(cause)),
        )
      }
      await connection.close().catch(() => undefined)
      return { tools: connection.tools, apps, failures }
    },
    async start(item) {
      const next = await connect(item).catch((cause: unknown) => ({
        error: Redact.text(cause instanceof Error ? cause.message : String(cause), secretsList()),
      }))
      const previous = live.get(item.id)
      live.set(item.id, next)
      if (previous && "close" in previous) await previous.close().catch(() => undefined)
    },
    close,
    closeAll: async () => void (await Promise.all([...live.keys()].map(close))),
  }
}

export const OWNER_NEEDS_ADMIN = "Environment variables work only in toolboxes whose owner is an admin"

/** Names the source's headers take from the environment. */
export function envNames(transport: Toolbox.McpSource["transport"]): string[] {
  const names = Object.values(transport.headers).flatMap((value) =>
    [...value.matchAll(Registry.ENV_REFERENCE)].map((match) => match[1]!),
  )
  return [...new Set(names)]
}

/** Names the source uses that `allowEnv` does not list, or that are the server's own configuration. */
export function refused(transport: Toolbox.McpSource["transport"], allowEnv: readonly string[]): string[] {
  return envNames(transport).filter((name) => Secrets.reservedEnv(name) || !allowEnv.includes(name))
}

/** The transport with every `${env:NAME}` in header values filled. Throws, naming the variable, when it cannot be. */
function server(
  { transport, mayUseEnv }: Target,
  env: Record<string, string | undefined>,
  allowEnv: readonly string[],
  fetch: McpTools.Fetch,
): McpTools.Server {
  if (envNames(transport).length && !mayUseEnv()) throw new Error(OWNER_NEEDS_ADMIN)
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
    fetch,
  }
}
