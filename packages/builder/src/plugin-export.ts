export * as PluginExport from "./plugin-export"

import { Redact } from "@xone/agent/redact"
import { AgentPlugin } from "@xone/contracts/agent-plugin"
import type { Auth } from "@xone/contracts/auth"
import type { Manifest } from "@xone/contracts/manifest"
import { Id } from "@xone/contracts/id"
import type { Toolbox } from "@xone/contracts/toolbox"

import { ManifestExport } from "./manifest-export"

type FieldError = { path: (string | number)[]; message: string }

export interface Input {
  /** Undefined when the actor sees no skill with this ID; no `manifest` when it has no such published version. */
  skill(
    id: string,
    version: number | undefined,
    actor: Auth.Actor,
  ): Promise<{ name: string; version?: number; manifest?: Manifest.Skill; error?: string } | undefined>
  /** Likewise for a toolbox, with the values that may not appear in what is written from it. */
  toolbox(
    id: string,
    version: number | undefined,
    actor: Auth.Actor,
  ): Promise<{ name: string; version?: number; spec?: Toolbox.Spec; secretValues?: string[] } | undefined>
  /** Whether the actor can see an item of a kind a package cannot hold. */
  visible(id: string, actor: Auth.Actor): boolean
  /** The secret values known to the platform and to the actor. */
  secretValues(actor: Auth.Actor): string[]
}

export interface Info {
  /** Published skills and HTTP MCP servers as an Agent Plugins package. Saves and contacts nothing. */
  export(query: AgentPlugin.ExportQuery, actor: Auth.Actor): Promise<AgentPlugin.Export | { errors: FieldError[] }>
}

interface PackageFile {
  path: string
  bytes: Uint8Array
}

interface Server {
  type: "streamable-http"
  url: string
  headers?: Record<string, string>
}

/** What one asked item adds to the package and to its report. */
interface Part {
  files?: PackageFile[]
  server?: { name: string; entry: Server }
  included?: AgentPlugin.Export["included"]
  omitted?: AgentPlugin.Omitted[]
}

export function create(deps: Input): Info {
  async function skillPart(id: string, requested: number | undefined, actor: Auth.Actor): Promise<Part> {
    const found = await deps.skill(id, requested, actor)
    if (!found) return omit(id, "not_found", "No item with that ID")
    const leave = (reason: AgentPlugin.OmitReason, message: string) => omit(id, reason, message, found.name)
    if (found.error) return leave("invalid", found.error)
    if (!found.manifest || !found.version) return leave("not_published", "No such published version")
    const { name, description, compatibility, body, files, metadata } = found.manifest
    // The same rules our reader holds a package to, so nothing written here is refused when it is read.
    const checked = AgentPlugin.parseSkill(name, { name, description, compatibility }, body, files)
    if (!checked.skill) return leave("invalid", checked.invalid[0]!.message)
    if (files.some((file) => file.name.split("/").some((part) => part.toLowerCase() === ".git")))
      return leave("invalid", "A file in .git is not part of a package")
    // The version and ID belong to this installation, so only the category travels.
    const markdown = ManifestExport.skillMarkdown({ ...found.manifest, metadata: { category: metadata.category } })
    const written = [
      { path: `skills/${name}/SKILL.md`, bytes: Buffer.from(markdown) },
      ...files.map((file) => ({ path: `skills/${name}/${file.name}`, bytes: Buffer.from(file.content, "base64") })),
    ]
    if (written[0]!.bytes.byteLength > AgentPlugin.MAX_DOCUMENT_BYTES) return leave("invalid", "SKILL.md is too large")
    const secrets = deps.secretValues(actor)
    const leaked = written.find(
      (file) => Redact.contains(file.path, secrets) || Redact.contains(file.bytes.toString("utf8"), secrets),
    )
    if (leaked) return leave("secret", "It contains a secret value")
    return { files: written, included: [{ id, kind: "skill", name, version: found.version }] }
  }

  async function toolboxPart(id: string, requested: number | undefined, actor: Auth.Actor): Promise<Part[]> {
    const found = await deps.toolbox(id, requested, actor)
    if (!found) return [omit(id, "not_found", "No item with that ID")]
    const { spec, version } = found
    if (!spec || !version) return [omit(id, "not_published", "No such published version", found.name)]
    const secrets = [...deps.secretValues(actor), ...(found.secretValues ?? [])]
    const note = (reason: AgentPlugin.OmitReason, message: string, field: string) =>
      omit(id, reason, message, found.name, field)
    const sources = spec.sources.filter((source) => source.type === "mcp")
    const rest: Part[] = [
      ...spec.sources
        .filter((source) => source.type !== "mcp")
        .map((source) =>
          note("unsupported_source", `A package cannot hold ${source.type} operations`, `sources.${source.id}`),
        ),
      ...(spec.auth?.length ? [note("unsupported_setting", "Sign-in requirements are not carried", "auth")] : []),
      ...(spec.tests?.length ? [note("unsupported_setting", "Saved tests are not carried", "tests")] : []),
    ]
    const servers = sources.map((source): Part[] => {
      const key = sources.length > 1 ? `${spec.name}-${source.id}` : spec.name
      const server = portable(source.transport, secrets)
      const notes = [
        ...(source.tools ? [note("unsupported_setting", "The tool selection is not carried", "tools")] : []),
        ...server.left.map((left) => note(left.reason, left.message, left.field)),
      ]
      if (!server.entry || Redact.contains(key, secrets)) return notes
      return [
        { server: { name: key, entry: server.entry }, included: [{ id, kind: "mcp", name: key, version }] },
        ...notes,
      ]
    })
    return [...servers.flat(), ...rest]
  }

  return {
    async export(query, actor) {
      // These go into plugin.json as typed. The value is not repeated in the error.
      const typed = (["name", "version", "description"] as const).filter((field) =>
        Redact.contains(query[field] ?? "", deps.secretValues(actor)),
      )
      if (typed.length)
        return { errors: typed.map((field) => ({ path: [field], message: "It contains a secret value" })) }
      const refs = new Map(
        query.items.split(",").map((ref) => {
          const [id, version] = ref.split("@") as [string, string?]
          return [id, version === undefined ? undefined : Number(version)]
        }),
      )
      const parts: Part[] = []
      for (const [id, version] of refs) {
        if (id.startsWith(`${Id.prefixes.skill}_`)) parts.push(await skillPart(id, version, actor))
        else if (id.startsWith(`${Id.prefixes.toolbox}_`)) parts.push(...(await toolboxPart(id, version, actor)))
        else
          parts.push(
            deps.visible(id, actor)
              ? omit(id, "unsupported_kind", "A package holds only skills and MCP servers")
              : omit(id, "not_found", "No item with that ID"),
          )
      }

      const included: AgentPlugin.Export["included"] = []
      const omitted = parts.flatMap((part) => part.omitted ?? [])
      const files: PackageFile[] = []
      const servers: Record<string, Server> = {}
      const taken = new Set<string>()
      for (const part of parts) {
        const added = part.included ?? []
        const clash = added.find((item) => taken.has(`${item.kind}:${item.name.toLowerCase()}`))
        if (clash) {
          omitted.push({ id: clash.id, name: clash.name, reason: "name_taken", message: "Another item has this name" })
          continue
        }
        added.forEach((item) => taken.add(`${item.kind}:${item.name.toLowerCase()}`))
        included.push(...added)
        files.push(...(part.files ?? []))
        if (part.server) servers[part.server.name] = part.server.entry
      }

      const manifest = {
        $schema: AgentPlugin.PLUGIN_SCHEMA,
        name: query.name,
        ...(query.version === undefined ? {} : { version: query.version }),
        ...(query.description === undefined ? {} : { description: query.description }),
      }
      const mcp = Object.keys(servers).length
        ? [json("mcp.json", { $schema: AgentPlugin.MCP_SCHEMA, mcpServers: servers })]
        : []
      const all = [json("plugin.json", manifest), ...mcp, ...files]
      const fail = (message: string) => ({ errors: [{ path: ["items"], message }] })
      // The limits our reader applies, so a package it could not take back is never handed out.
      if (all.reduce((total, file) => total + file.bytes.byteLength, 0) > AgentPlugin.MAX_PACKAGE_BYTES)
        return fail(`The package would be larger than ${AgentPlugin.MAX_PACKAGE_BYTES} bytes; export fewer items`)
      if (all.length > AgentPlugin.MAX_ENTRIES || entries(files) > AgentPlugin.MAX_ENTRIES)
        return fail(`The package would hold more than ${AgentPlugin.MAX_ENTRIES} files; export fewer items`)
      if (mcp.some((file) => file.bytes.byteLength > AgentPlugin.MAX_DOCUMENT_BYTES))
        return fail("mcp.json would be too large; export fewer items")
      return {
        plugin: { name: query.name, ...(query.version === undefined ? {} : { version: query.version }) },
        files: all.map((file) => ({ path: file.path, content: Buffer.from(file.bytes).toString("base64") })),
        included,
        omitted,
      }
    },
  }
}

/**
 * The server entry a package may hold: no header or query value that is or looks like a secret, and nothing that reads
 * the environment. No `entry` when the address itself cannot be written.
 */
function portable(transport: Toolbox.McpSource["transport"], secrets: string[]) {
  const left: { reason: AgentPlugin.OmitReason; message: string; field: string }[] = []
  const drop = (reason: AgentPlugin.OmitReason, message: string, field: string) =>
    void left.push({ reason, message, field })
  const refuse = (reason: AgentPlugin.OmitReason, message: string) => {
    drop(reason, message, "url")
    return { entry: undefined, left }
  }

  if (!URL.canParse(transport.url)) return refuse("invalid", "The address is not a URL")
  const url = new URL(transport.url)
  if (url.username || url.password) drop("secret", "User information was removed from the address", "url")
  url.username = ""
  url.password = ""
  url.hash = ""
  const query = [...url.searchParams]
  const unsafe = query.filter(
    ([name, value]) =>
      AgentPlugin.looksSecret(name, value) || Redact.contains(value, secrets) || Redact.contains(name, secrets),
  )
  for (const [name] of unsafe) {
    url.searchParams.delete(name)
    // A secret may be the name itself, so it is not repeated in the report.
    drop("credential_in_url", "A query value that is or looks like a credential was removed", queryField(name, secrets))
  }
  // An untouched address is written as it is, so that exporting an import changes nothing.
  const original = new URL(transport.url)
  const changed = unsafe.length || original.username || original.password || original.hash
  const address = changed ? url.href : transport.url
  if (AgentPlugin.pathLooksSecret(url.href))
    return refuse("credential_in_url", "The address path looks like it holds a credential")
  if (Redact.contains(address, secrets)) return refuse("secret", "The address contains a secret value")
  if (!AgentPlugin.ServerUrl.safeParse(address).success)
    return refuse("invalid", "A package takes only HTTPS addresses, or HTTP on loopback, without a fragment")

  const headers = Object.fromEntries(
    Object.entries(transport.headers).filter(([name, value]) => {
      const field = `headers.${name}`
      // A secret may be the header name itself, so it is not repeated in the report.
      if (Redact.contains(name, secrets)) drop("secret", "A header name contains a secret value", "headers")
      else if (value.includes("${env:")) drop("env_reference", "It is read from the environment", field)
      else if (AgentPlugin.looksSecret(name, value) || Redact.contains(value, secrets))
        drop("secret", "It is or looks like a credential", field)
      else if (!AgentPlugin.Headers.safeParse({ [name]: value }).success)
        drop("invalid", "It is not a header a package can hold", field)
      else return true
      return false
    }),
  )
  if (!AgentPlugin.Headers.safeParse(headers).success) return refuse("invalid", "A header is listed twice")
  const entry: Server = {
    type: "streamable-http",
    url: address,
    ...(Object.keys(headers).length ? { headers } : {}),
  }
  return { entry, left }
}

function queryField(name: string, secrets: string[]) {
  return Redact.contains(name, secrets) || AgentPlugin.looksSecret("", name) ? "url.query" : `url.query.${name}`
}

/** Files and folders under `skills/`, as the reader counts them. */
function entries(files: PackageFile[]) {
  return new Set(
    files.flatMap((file) => {
      const parts = file.path.split("/").slice(1)
      return parts.map((_, depth) => parts.slice(0, depth + 1).join("/"))
    }),
  ).size
}

function omit(id: string, reason: AgentPlugin.OmitReason, message: string, name?: string, field?: string): Part {
  const item = {
    id,
    ...(name === undefined ? {} : { name }),
    ...(field === undefined ? {} : { field }),
    reason,
    message,
  }
  return { omitted: [item] }
}

function json(path: string, value: unknown): PackageFile {
  return { path, bytes: Buffer.from(`${JSON.stringify(value, null, 2)}\n`) }
}
