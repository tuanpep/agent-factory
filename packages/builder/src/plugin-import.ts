export * as PluginImport from "./plugin-import"

import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { AgentPlugin } from "@xone/contracts/agent-plugin"
import type { Auth } from "@xone/contracts/auth"
import type { Manifest } from "@xone/contracts/manifest"
import { Registry } from "@xone/contracts/registry"
import { Toolbox } from "@xone/contracts/toolbox"

import { Access } from "./access"
import { AgentPluginFolder } from "./agent-plugin-folder"
import { Extract } from "./extract"
import { Hash } from "./hash"
import type { RegistryStore } from "./registry-store"

type FieldError = { path: (string | number)[]; message: string }
type Refusal = { reason: AgentPlugin.Reason; message: string }

/** What a save of one draft came to. Undefined when the draft it was to update is gone. */
type Saved = { id: string; revision: number } | { message: string } | undefined

export interface Input {
  links: Pick<RegistryStore.Store, "pluginLinks" | "savePluginLink">
  /** Brings the cached definitions up to date with what other processes wrote. */
  sync(): Promise<void>
  /** Skill drafts, with the permissions of creating or importing one by hand. */
  skills: {
    target(id: string): { name: string; category: string; revision: number } | undefined
    check(name: string, targetID: string | undefined, actor: Auth.Actor): Refusal | undefined
    save(
      manifest: Manifest.Skill,
      previous: { id: string; revision: number } | undefined,
      actor: Auth.Actor,
    ): Promise<Saved>
  }
  /** MCP server toolbox drafts, with the permissions of creating one by hand. */
  servers: {
    target(id: string): { spec: Toolbox.Spec; revision: number } | undefined
    check(spec: Toolbox.Spec, targetID: string | undefined, actor: Auth.Actor): Refusal | undefined
    save(spec: Toolbox.Spec, previous: { id: string; revision: number } | undefined, actor: Auth.Actor): Promise<Saved>
  }
}

export interface Info {
  /** What applying would do. Saves nothing and contacts nothing. */
  preview(input: AgentPlugin.Upload, actor: Auth.Actor): Promise<AgentPlugin.Preview | { errors: FieldError[] }>
  /**
   * Writes drafts and never publishes. An item that cannot be written is reported and the rest go on. `skills: false`
   * refuses every skill, for a caller who may not write one right now.
   */
  apply(
    input: AgentPlugin.ApplyInput,
    actor: Auth.Actor,
    options?: { skills: boolean },
  ): Promise<AgentPlugin.Preview | { errors: FieldError[] }>
}

/** An item of the preview and, when it can be written or its record refreshed, how. */
interface Planned {
  item: AgentPlugin.Item
  link?: Pick<RegistryStore.PluginLink, "kind" | "name" | "digest">
  previous?: RegistryStore.PluginLink
  save?: () => Promise<Saved>
}

export function create(deps: Input): Info {
  // One apply at a time, so a second one sees the records the first one wrote and creates nothing twice.
  let applying: Promise<unknown> = Promise.resolve()

  async function plan(
    upload: AgentPlugin.Upload,
    actor: Auth.Actor,
  ): Promise<{ errors: FieldError[] } | { plugin: AgentPlugin.Preview["plugin"]; items: Planned[] }> {
    const read = await readUpload(upload.files)
    if (!read.ok) return { errors: read.invalid.map((issue) => ({ path: [issue.path], message: issue.message })) }
    await deps.sync()
    const { name: plugin, version } = read.manifest
    const links = await deps.links.pluginLinks(plugin)
    const linked = (kind: RegistryStore.PluginLink["kind"], name: string) =>
      links.find((link) => link.kind === kind && link.name === name)
    const skills = []
    for (const skill of read.skills) skills.push(await planSkill(skill, linked("skill", skill.name), actor))
    const names = new Set<string>()
    const servers = read.servers.map((server) => planServer(server, linked("mcp", server.name), plugin, names, actor))
    const rest: Planned[] = [
      ...read.skipped.map((entry) => ({
        item: {
          key: `${entry.path.startsWith("hooks.json") ? "hook" : "mcp"}:${entry.name}`,
          kind: entry.path.startsWith("hooks.json") ? ("hook" as const) : ("mcp" as const),
          name: entry.name,
          path: entry.path,
          action: "skipped" as const,
          reason: entry.code,
          message: entry.reason,
        },
      })),
      ...read.invalid.map((issue) => ({
        item: {
          key: `file:${issue.path}`,
          kind: "file" as const,
          name: issue.path,
          path: issue.path,
          action: "skipped" as const,
          reason: "invalid" as const,
          message: issue.message,
        },
      })),
    ]
    return {
      plugin: { name: plugin, ...(version === undefined ? {} : { version }), source: upload.source },
      items: [...skills, ...servers, ...rest],
    }
  }

  async function planSkill(
    skill: Manifest.Skill,
    link: RegistryStore.PluginLink | undefined,
    actor: Auth.Actor,
  ): Promise<Planned> {
    const target = link && deps.skills.target(link.targetID)
    const previous = target ? link : undefined
    const id = previous?.targetID
    const item = {
      key: `skill:${skill.name}`,
      kind: "skill" as const,
      name: skill.name,
      path: `skills/${skill.name}`,
      files: skill.files.map((file) => file.name),
    }
    const manifest = target
      ? { ...skill, name: target.name, metadata: { ...skill.metadata, category: target.category } }
      : skill
    const digest = Hash.sha256({
      description: skill.description,
      body: skill.body,
      files: skill.files.map((file) => [file.name, file.content]),
      ...Registry.skillTerms(skill),
    })
    const refusal = deps.skills.check(manifest.name, id, actor) ?? (await unreadable(skill.files))
    return planned({
      item,
      refusal,
      link: { kind: "skill", name: skill.name, digest },
      previous,
      revision: target?.revision,
      save: () => deps.skills.save(manifest, target && { id: id!, revision: target.revision }, actor),
    })
  }

  function planServer(
    server: AgentPlugin.Server,
    link: RegistryStore.PluginLink | undefined,
    plugin: string,
    names: Set<string>,
    actor: Auth.Actor,
  ): Planned {
    const target = link && deps.servers.target(link.targetID)
    const previous = target ? link : undefined
    const entries = Object.entries(server.headers)
    const secretHeaders = entries.filter(([name, value]) => AgentPlugin.looksSecret(name, value)).map(([name]) => name)
    const headers = Object.fromEntries(entries.filter(([name]) => !secretHeaders.includes(name)))
    const item = {
      key: `mcp:${server.name}`,
      kind: "mcp" as const,
      name: server.name,
      path: `mcp.json#mcpServers.${server.name}`,
      url: server.url,
      ...(secretHeaders.length ? { secretHeaders } : {}),
    }
    const conflict = (refusal: Refusal): Planned => ({ item: { ...item, action: "conflict", ...refusal } })
    const found = target?.spec.sources.find((source) => source.type === "mcp")
    if (target && !found) return conflict({ reason: "invalid", message: "The toolbox no longer has an MCP source" })
    // A secret added here goes on being sent only while the server stays on the same origin.
    const kept =
      found && URL.canParse(found.transport.url) && new URL(found.transport.url).origin === new URL(server.url).origin
        ? Object.fromEntries(
            Object.entries(found.transport.headers).filter(([name]) =>
              secretHeaders.some((secret) => secret.toLowerCase() === name.toLowerCase()),
            ),
          )
        : {}
    const transport = { type: "http" as const, url: server.url, headers: { ...headers, ...kept } }
    const slug = server.name.replace(/[^a-z0-9_-]+/gi, "-").replace(/^[-_]+|[-_]+$/g, "")
    const spec = Toolbox.Spec.safeParse(
      target
        ? { ...target.spec, sources: [{ ...found!, transport }] }
        : {
            name: slug,
            description: [
              `Imported from the ${plugin} plugin.`,
              ...(secretHeaders.length ? [`Needs a secret for: ${secretHeaders.join(", ")}.`] : []),
            ].join(" "),
            prefix: slug
              .toLowerCase()
              .replace(/[^a-z0-9-]+/g, "-")
              .slice(0, 24),
            sources: [{ type: "mcp", transport }],
          },
    )
    if (!spec.success)
      return conflict({ reason: "invalid", message: "No toolbox name or prefix can be made from the server name" })
    const claims = [`name:${spec.data.name.toLowerCase()}`, `prefix:${spec.data.prefix}`]
    if (claims.some((claim) => names.has(claim)))
      return conflict({ reason: "name_taken", message: "Another server in this package takes the same name" })
    claims.forEach((claim) => names.add(claim))
    return planned({
      item,
      refusal: deps.servers.check(spec.data, previous?.targetID, actor),
      link: { kind: "mcp", name: server.name, digest: Hash.sha256({ url: server.url, headers, secretHeaders }) },
      previous,
      revision: target?.revision,
      save: () => deps.servers.save(spec.data, target && { id: previous!.targetID, revision: target.revision }, actor),
    })
  }

  return {
    async preview(input, actor) {
      const found = await plan(input, actor)
      return "errors" in found ? found : { plugin: found.plugin, items: found.items.map((entry) => entry.item) }
    },
    apply(input, actor, options = { skills: true }) {
      const next = applying.then(async () => {
        const found = await plan(input, actor)
        if ("errors" in found) return found
        const chosen = input.items && new Set(input.items)
        const items: AgentPlugin.Item[] = []
        for (const entry of found.items) {
          const { item, link, previous, save } = entry
          const writes = item.action === "create" || item.action === "update"
          const selected = chosen ? chosen.has(item.key) : !item.edited
          if (!link || !selected || (!writes && item.action !== "unchanged")) {
            items.push(item)
            continue
          }
          if (writes && item.kind === "skill" && !options.skills) {
            items.push({ ...item, action: "conflict", reason: "not_permitted", message: "Admin role required" })
            continue
          }
          // Unchanged content is not written again; only the record of where it now comes from is.
          const saved = writes
            ? await save!().catch((cause: unknown) => {
                if (cause instanceof Access.ForbiddenError) return { message: cause.message }
                throw cause
              })
            : { id: previous!.targetID, revision: previous!.revision }
          if (!saved || "message" in saved) {
            const message = saved?.message ?? "The draft changed while importing; preview again"
            items.push({ ...item, action: "conflict", reason: "invalid", message })
            continue
          }
          await deps.links.savePluginLink({
            plugin: found.plugin.name,
            ...link,
            targetID: saved.id,
            ...(found.plugin.version === undefined ? {} : { version: found.plugin.version }),
            source: found.plugin.source,
            revision: saved.revision,
          })
          items.push(writes ? { ...item, targetID: saved.id, applied: true } : item)
        }
        return { plugin: found.plugin, items }
      })
      applying = next.catch(() => undefined)
      return next
    },
  }
}

/** Turns what was found about one entry into its preview action. */
function planned(input: {
  item: Omit<AgentPlugin.Item, "action">
  refusal: Refusal | undefined
  link: NonNullable<Planned["link"]>
  previous: RegistryStore.PluginLink | undefined
  revision: number | undefined
  save: () => Promise<Saved>
}): Planned {
  const { item, refusal, link, previous, revision, save } = input
  // Nothing is said about a draft the caller may not know of.
  if (refusal?.reason === "name_taken" || refusal?.reason === "prefix_taken")
    return { item: { ...item, action: "conflict", ...refusal } }
  const known = previous && {
    targetID: previous.targetID,
    previous: { ...(previous.version === undefined ? {} : { version: previous.version }), source: previous.source },
  }
  if (refusal) return { item: { ...item, ...known, action: "conflict", ...refusal } }
  const action = !previous ? "create" : previous.digest === link.digest ? "unchanged" : "update"
  const edited = action === "update" && previous!.revision !== revision
  return {
    item: { ...item, ...known, action, ...(edited ? { edited } : {}) },
    link,
    previous,
    save,
  }
}

/** Why the registry could not store one of a skill's files. */
async function unreadable(files: readonly Manifest.SkillFile[]): Promise<Refusal | undefined> {
  for (const file of files) {
    const bytes = new Uint8Array(Buffer.from(file.content, "base64"))
    if (bytes.byteLength > Registry.MAX_FILE_BYTES)
      return { reason: "invalid", message: `The file '${file.name}' is too large` }
    const text = await Extract.skillFile(bytes, file.name).catch((cause: unknown) => cause as Error)
    if (text instanceof Error) return { reason: "invalid", message: text.message }
  }
}

/** Writes the uploaded files to a new private folder and reads it as any package folder. */
async function readUpload(files: AgentPlugin.Upload["files"]): Promise<AgentPlugin.Result> {
  const fail = (at: string, message: string): AgentPlugin.Result => ({ ok: false, invalid: [{ path: at, message }] })
  const decoded = files.map((file) => ({ path: file.path, bytes: Buffer.from(file.content, "base64") }))
  if (decoded.reduce((total, file) => total + file.bytes.byteLength, 0) > AgentPlugin.MAX_PACKAGE_BYTES)
    return fail(".", `The package is larger than ${AgentPlugin.MAX_PACKAGE_BYTES} bytes`)
  // Checked before anything is written: only a plain relative path stays inside the folder.
  const unsafe = decoded.find(
    (file) => /[\u0000-\u001f\u007f]/.test(file.path) || AgentPlugin.segments(file.path)?.join("/") !== file.path,
  )
  if (unsafe) return fail(unsafe.path, "Use a relative path with / and no empty, . or .. parts")
  if (new Set(decoded.map((file) => file.path.toLowerCase())).size !== decoded.length)
    return fail(".", "Use each file path once")

  const root = await mkdtemp(path.join(tmpdir(), "xone-plugin-"))
  try {
    for (const file of decoded) {
      const target = path.join(root, file.path)
      const written = await mkdir(path.dirname(target), { recursive: true })
        .then(() => Bun.write(target, file.bytes))
        .then(
          () => true,
          () => false,
        )
      if (!written) return fail(file.path, "The path cannot be both a file and a folder, or a name is too long")
    }
    return await AgentPluginFolder.read(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
