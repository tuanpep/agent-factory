export * as AgentPlugin from "./agent-plugin"

import { z } from "zod"

import { Manifest } from "./manifest"
import { Registry } from "./registry"

/**
 * Agent Plugins 1.1.0 (https://github.com/agentplugins/agent-plugins-spec): what `plugin.json`, `mcp.json`,
 * `hooks.json` and a plugin's skills may hold, and what of it we can use. A `$schema` value only selects these local
 * rules; a schema is never downloaded. `@xone/builder/agent-plugin-folder` reads a folder with them.
 */
export const PLUGIN_SCHEMA = "https://agent-plugins.org/schemas/1.1.0/plugin.schema.json"
export const MCP_SCHEMA = "https://agent-plugins.org/schemas/1.1.0/mcp.schema.json"
export const HOOKS_SCHEMA = "https://agent-plugins.org/schemas/1.1.0/hooks.schema.json"

/** Largest `plugin.json`, `mcp.json`, `hooks.json` or `SKILL.md`, the same as a JSON request body. */
export const MAX_DOCUMENT_BYTES = 1024 * 1024
/** Most bytes read from one package, the same as the largest skill upload. */
export const MAX_PACKAGE_BYTES = Registry.MAX_FILE_BYTES
/** Most files and folders looked at under `skills/`. */
export const MAX_ENTRIES = 1000

const CODE_NOT_RUN = "Package code is not run (docs/proposals/phase5-custom-code-decision.md)"

/** A namespace's contents are not ours to check; it only has to be an object. */
const Extensions = z.record(z.string(), z.record(z.string(), z.unknown()))

export const PluginName = z
  .string()
  .max(64)
  .regex(/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/, "Use a-z, 0-9, - and ., starting and ending with a letter or digit")
  .refine((name) => !name.includes("--") && !name.includes(".."), "Do not repeat - or .")

export const PluginManifest = z.strictObject({
  $schema: z.literal(PLUGIN_SCHEMA),
  name: PluginName,
  displayName: z.string().optional(),
  version: z.string().optional(),
  description: z.string().optional(),
  author: z
    .strictObject({ name: z.string().optional(), email: z.string().optional(), url: z.string().optional() })
    .optional(),
  homepage: z.string().optional(),
  repository: z.string().optional(),
  license: z.string().optional(),
  privacyPolicyUrl: z.string().optional(),
  termsOfServiceUrl: z.string().optional(),
  keywords: z.array(z.string()).optional(),
  extensions: Extensions.optional(),
})
export type PluginManifest = z.infer<typeof PluginManifest>

/** Why a preview leaves an item out or cannot write it. Clients translate the code; `message` is English detail. */
export const Reason = z.enum([
  "code_not_run",
  "sse_unsupported",
  "env_reference",
  "credential_in_url",
  "invalid",
  "name_taken",
  "prefix_taken",
  "not_permitted",
])
export type Reason = z.infer<typeof Reason>

/** Most bytes of an upload body: the package limit as base64, plus room for the paths. */
export const MAX_UPLOAD_BODY_BYTES = Math.ceil((MAX_PACKAGE_BYTES * 4) / 3) + 2 * MAX_DOCUMENT_BYTES

/**
 * A package as a list of its regular files, so it cannot hold links. `source` says where it came from (a folder or
 * archive name) and is only recorded.
 */
export const Upload = z.strictObject({
  source: z.string().min(1).max(500),
  files: z
    .array(z.strictObject({ path: z.string().min(1).max(500), content: z.base64() }))
    .min(1)
    .max(MAX_ENTRIES),
})
export type Upload = z.infer<typeof Upload>

/**
 * `items` names the preview keys to write. Without it everything to create or update is written, except updates that
 * would overwrite a draft changed here since the last import (`edited`).
 */
export const ApplyInput = Upload.extend({
  items: z
    .array(z.string())
    .max(MAX_ENTRIES * 2)
    .optional(),
})
export type ApplyInput = z.infer<typeof ApplyInput>

export const Item = z.object({
  /** `<kind>:<name>`, what `ApplyInput.items` selects. */
  key: z.string(),
  kind: z.enum(["skill", "mcp", "hook", "file"]),
  name: z.string(),
  path: z.string(),
  action: z.enum(["create", "update", "unchanged", "conflict", "skipped"]),
  reason: Reason.optional(),
  message: z.string().optional(),
  /** The draft an update, unchanged or written item points at. */
  targetID: z.string().optional(),
  /** Skills: the attached files. They are stored and never run. */
  files: z.array(z.string()).optional(),
  /** MCP servers: the address. It is not contacted until someone tests, syncs or publishes the draft. */
  url: z.string().optional(),
  /** MCP servers: headers whose values were dropped as credentials; ask for a secret for each. */
  secretHeaders: z.array(z.string()).optional(),
  /** The draft was changed here since the last import, and an update would replace that. */
  edited: z.boolean().optional(),
  /** What the draft was last imported from. */
  previous: z.object({ version: z.string().optional(), source: z.string() }).optional(),
  /** Set by apply on what it wrote. */
  applied: z.boolean().optional(),
})
export type Item = z.infer<typeof Item>

export const Preview = z.object({
  plugin: z.object({ name: z.string(), version: z.string().optional(), source: z.string() }),
  items: z.array(Item),
})
export type Preview = z.infer<typeof Preview>

const CREDENTIAL_HEADER = /auth|cookie|token|key|secret|passw|credential|session|signature|bearer|(^|-)pat($|-)/i
const CREDENTIAL_VALUE =
  /^(bearer|basic|token|apikey|digest)\s+\S|((?<![a-z])sk[-_]|gh[opsur]_|github_pat_|glpat-|xox[abprs]-|xone_pat_|AKIA|AIza|eyJ)[\w-]{8,}/i

/** Whether a header or query value looks like a credential. It errs towards yes: asking again costs little. */
export function looksSecret(name: string, value: string) {
  if (value === "") return false
  if (CREDENTIAL_HEADER.test(name) || CREDENTIAL_VALUE.test(value)) return true
  return /^[\w+=.-]{24,}$/.test(value) && /[a-z]/i.test(value) && /\d/.test(value)
}

/**
 * Whether a segment of a URL's path looks like a credential, percent-encoded or not. A long ID with letters and digits,
 * such as a UUID, counts too: a path that holds the key to a server looks just like that.
 */
export function pathLooksSecret(url: string) {
  return new URL(url).pathname.split("/").some((segment) => {
    const decoded = segment.replace(/(%[0-9a-f]{2})+/gi, (encoded) => new URLSearchParams(`v=${encoded}`).get("v")!)
    return looksSecret("", segment) || looksSecret("", decoded)
  })
}

/** Most items one export takes. */
export const MAX_EXPORT_ITEMS = 100

/**
 * What to export, in a query so that it needs only what reading does. `items` is a comma-separated list of IDs, each
 * optionally `@<version>`: a skill or toolbox without one is taken at its newest published version.
 */
export const ExportQuery = z.object({
  name: PluginName,
  version: z.string().min(1).max(100).optional(),
  description: z.string().min(1).max(1024).optional(),
  items: z
    .string()
    .regex(/^[A-Za-z0-9_-]+(@[1-9]\d{0,8})?(,[A-Za-z0-9_-]+(@[1-9]\d{0,8})?)*$/, "List IDs as id or id@version")
    .refine((items) => items.split(",").length <= MAX_EXPORT_ITEMS, `List at most ${MAX_EXPORT_ITEMS} items`),
})
export type ExportQuery = z.infer<typeof ExportQuery>

/** Why an export leaves something out. Clients translate the code; `message` is English detail. */
export const OmitReason = z.enum([
  "not_found",
  "not_published",
  "unsupported_kind",
  "unsupported_source",
  "unsupported_setting",
  "invalid",
  "name_taken",
  "secret",
  "env_reference",
  "credential_in_url",
])
export type OmitReason = z.infer<typeof OmitReason>

export const Export = z.object({
  plugin: z.object({ name: z.string(), version: z.string().optional() }),
  /** The package, as `Upload.files`. */
  files: Upload.shape.files,
  included: z.array(
    z.object({
      id: z.string(),
      kind: z.enum(["skill", "mcp"]),
      /** The skill folder or the `mcpServers` key. */
      name: z.string(),
      version: z.number().int().positive(),
    }),
  ),
  /** Everything asked for, or part of it, that the package does not hold. */
  omitted: z.array(
    z.object({
      id: z.string(),
      /** Set only for an item the caller may see. */
      name: z.string().optional(),
      /** The part left out of an item that is otherwise included or not, such as `headers.Authorization`. */
      field: z.string().optional(),
      reason: OmitReason,
      message: z.string(),
    }),
  ),
})
export type Export = z.infer<typeof Export>
export type Omitted = Export["omitted"][number]

/** A remote MCP server we could use: Streamable HTTP with literal headers. */
export interface Server {
  name: string
  url: string
  headers: Record<string, string>
}

/** Something that breaks a rule. `path` is relative to the plugin root and may name an entry after `#`. */
export interface Issue {
  path: string
  message: string
}

/** Something valid that we do not use. */
export interface Skipped {
  path: string
  name: string
  code: Reason
  reason: string
}

export type Result =
  | { ok: false; invalid: Issue[] }
  | {
      ok: true
      manifest: PluginManifest
      skills: Manifest.Skill[]
      servers: Server[]
      invalid: Issue[]
      skipped: Skipped[]
    }

/**
 * Where a relative path leads without looking at the disk: its segments under the plugin root, or undefined when it is
 * absolute or climbs out. Links are the folder reader's to check.
 */
export function segments(path: string) {
  if (path.startsWith("/") || path.includes("\\") || path.includes("\0")) return undefined
  return path.split("/").reduce<string[] | undefined>((found, part) => {
    if (!found || part === "" || part === ".") return found
    if (part !== "..") return [...found, part]
    return found.length ? found.slice(0, -1) : undefined
  }, [])
}

/** `plugin.json`. An unknown top-level field is reported and ignored; any other violation rejects the plugin. */
export function parseManifest(value: unknown): { manifest?: PluginManifest; invalid: Issue[] } {
  const object = z.record(z.string(), z.unknown()).safeParse(value)
  if (!object.success) return { invalid: [{ path: "plugin.json", message: "Expected a JSON object" }] }
  if (object.data.$schema !== PLUGIN_SCHEMA)
    return { invalid: [{ path: "plugin.json#$schema", message: `Unsupported version; use ${PLUGIN_SCHEMA}` }] }
  const known = (key: string) => Object.hasOwn(PluginManifest.shape, key)
  const unknown = Object.keys(object.data)
    .filter((key) => !known(key))
    .map((key) => ({ path: `plugin.json#${key}`, message: "Unknown field, ignored" }))
  const parsed = PluginManifest.safeParse(Object.fromEntries(Object.entries(object.data).filter(([key]) => known(key))))
  return parsed.success
    ? { manifest: parsed.data, invalid: unknown }
    : { invalid: [...unknown, ...issues("plugin.json", parsed.error)] }
}

const McpDocument = z.strictObject({
  $schema: z.literal(MCP_SCHEMA, `Unsupported or mismatched version; use ${MCP_SCHEMA}`),
  mcpServers: z.custom<Record<string, unknown>>(
    (value) => typeof value === "object" && value !== null && !Array.isArray(value),
    "Expected an object of servers",
  ),
})

const Command = z
  .string()
  .min(1)
  .refine(
    (command) => (command.startsWith("./") ? segments(command)?.length : !/[/\\\0]/.test(command)),
    "Use a bare executable name, or a path inside the package starting with ./",
  )

/** `cwd` starts at the package or at the plugin's data folder and may not climb out of either. */
const Cwd = z.string().refine((cwd) => {
  const rest = /^(?:\.(?=\/)|\$\{PLUGIN_ROOT\}|\$\{PLUGIN_DATA\})(\/.*)?$/.exec(cwd)
  return rest !== null && segments(`.${rest[1] ?? ""}`) !== undefined
}, "Use ./, ${PLUGIN_ROOT} or ${PLUGIN_DATA} and stay inside it")

/** Absolute HTTP or HTTPS without user information or a fragment; plain HTTP only on loopback. */
export const ServerUrl = z.string().refine((value) => {
  if (!/^https?:\/\/[^/?#@]+([/?][^#]*)?$/i.test(value) || /[\u0000-\u0020\\]/.test(value) || !URL.canParse(value))
    return false
  const url = new URL(value)
  const loopback = url.hostname === "localhost" || url.hostname === "[::1]" || /^127(\.\d+){3}$/.test(url.hostname)
  return url.protocol === "https:" || loopback
}, "Use an HTTPS URL without user information or a fragment (HTTP only for loopback)")

export const Headers = z
  .record(
    z.string().regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/, "Use an HTTP header name"),
    z.string().regex(/^([!-~\x80-\xff]([\t -~\x80-\xff]*[!-~\x80-\xff])?)?$/, "Use an HTTP header value"),
  )
  .refine(
    (headers) => new Set(Object.keys(headers).map((name) => name.toLowerCase())).size === Object.keys(headers).length,
    "List each header once, whatever its case",
  )

const remote = { url: ServerUrl, headers: Headers.optional(), extensions: Extensions.optional() }

const ServerEntry = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("stdio"),
    command: Command,
    args: z.array(z.string()).optional(),
    env: z
      .record(z.string(), z.string())
      .refine((env) => !("PLUGIN_ROOT" in env) && !("PLUGIN_DATA" in env), "PLUGIN_ROOT and PLUGIN_DATA are reserved")
      .optional(),
    cwd: Cwd.optional(),
    extensions: Extensions.optional(),
  }),
  z.strictObject({ type: z.literal("streamable-http"), ...remote }),
  z.strictObject({ type: z.literal("sse"), ...remote }),
])
export type ServerEntry = z.infer<typeof ServerEntry>

/** `mcp.json` without its entries, so one bad server does not take the others with it. */
export function parseMcp(value: unknown): { entries: [string, unknown][]; invalid: Issue[] } {
  const parsed = McpDocument.safeParse(value)
  return parsed.success
    ? { entries: Object.entries(parsed.data.mcpServers), invalid: [] }
    : { entries: [], invalid: issues("mcp.json", parsed.error) }
}

/** What became of one server entry. `paths` are the package paths it names, for the reader to check for links. */
export type ParsedServer =
  { invalid: Issue[] } | { server: Server; paths: string[] } | { skipped: Skipped; paths: string[] }

/** One entry of `mcpServers`. */
export function parseServer(name: string, value: unknown): ParsedServer {
  const path = `mcp.json#mcpServers.${name}`
  const parsed = ServerEntry.safeParse(value)
  if (!parsed.success) return { invalid: issues(path, parsed.error) }
  const entry = parsed.data
  const skip = (code: Reason, reason: string, paths: string[] = []) => ({
    skipped: { path, name, code, reason },
    paths,
  })
  if (entry.type === "stdio")
    return skip(
      "code_not_run",
      CODE_NOT_RUN,
      [entry.command, entry.cwd?.replace("${PLUGIN_ROOT}", ".")].filter((found) => found?.startsWith(".") === true) as [
        string,
      ],
    )
  if (entry.type === "sse") return skip("sse_unsupported", "The legacy HTTP+SSE transport is not supported")
  const headers = entry.headers ?? {}
  // A package's headers are literal text, but a toolbox would fill this in from the server's environment.
  if ([entry.url, ...Object.values(headers)].some((text) => text.includes("${env:")))
    return skip(
      "env_reference",
      "${env:NAME} would read the server's environment, so it cannot be kept as literal text",
    )
  const query = [...new URL(entry.url).searchParams]
  if (query.some(([key, value]) => looksSecret(key, value)) || pathLooksSecret(entry.url))
    return skip("credential_in_url", "The URL carries what looks like a credential")
  return { server: { name, url: entry.url, headers }, paths: [] }
}

const HooksDocument = z.strictObject({
  $schema: z.literal(HOOKS_SCHEMA, `Unsupported or mismatched version; use ${HOOKS_SCHEMA}`),
  hooks: z.record(z.string(), z.unknown()),
})

/** `hooks.json`: no handler is run, so each event is only reported. */
export function parseHooks(value: unknown): { skipped: Skipped[]; invalid: Issue[] } {
  const parsed = HooksDocument.safeParse(value)
  return parsed.success
    ? {
        skipped: Object.keys(parsed.data.hooks).map((name) => ({
          path: `hooks.json#hooks.${name}`,
          name,
          code: "code_not_run" as const,
          reason: CODE_NOT_RUN,
        })),
        invalid: [],
      }
    : { skipped: [], invalid: issues("hooks.json", parsed.error) }
}

/** What Agent Skills requires of frontmatter beyond what our registry's skill parser checks. */
const Frontmatter = z.looseObject({
  name: z
    .string()
    .max(64)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use lowercase letters, digits and single hyphens"),
  description: z.string().min(1).max(1024),
  compatibility: z.string().min(1).max(500).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
})

/**
 * One skill, through the registry's `SKILL.md` parser. Its `metadata` belongs to the package's author (a `version` such
 * as `1.0` is normal there), so only a category we understand is kept.
 */
export function parseSkill(
  folder: string,
  front: unknown,
  body: string,
  files: Manifest.SkillFile[],
): { skill?: Manifest.Skill; invalid: Issue[] } {
  const path = `skills/${folder}/SKILL.md`
  const checked = Frontmatter.safeParse(front)
  if (!checked.success) return { invalid: issues(path, checked.error) }
  if (checked.data.name !== folder) return { invalid: [{ path: `${path}#name`, message: "Name it after its folder" }] }
  const category = Registry.Category.safeParse(checked.data.metadata?.category)
  const parsed = Manifest.Skill.safeParse({
    ...checked.data,
    metadata: category.success ? { category: category.data } : {},
    body,
    files,
  })
  return parsed.success ? { skill: parsed.data, invalid: [] } : { invalid: issues(path, parsed.error) }
}

function issues(path: string, error: z.ZodError): Issue[] {
  return error.issues.map((issue) => ({
    path: issue.path.length ? `${path}#${issue.path.join(".")}` : path,
    message: issue.message,
  }))
}
