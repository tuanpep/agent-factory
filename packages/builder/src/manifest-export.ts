export * as ManifestExport from "./manifest-export"

import { AgentSpec } from "@xone/agent/agent-spec"
import type { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import { Manifest } from "@xone/contracts/manifest"
import { Registry } from "@xone/contracts/registry"

import type { AgentStore } from "./agent-store"
import { type RegistryStore, versionSnapshot } from "./registry-store"

type FieldError = AgentSpecContract.FieldError

/** A ready-to-send exported file and the metadata a handler needs for its headers. */
export interface Encoded {
  content: Uint8Array
  contentType: string
  filename: string
}

export type RegistryExport =
  | (Encoded & { kind: "skill"; manifest: Manifest.Skill })
  | (Encoded & { kind: "prompt"; manifest: Manifest.Prompt })
  | (Encoded & { kind: "policy"; manifest: Manifest.Policy })
export type AgentExport = Encoded & { manifest: Manifest.AgentInfo }

/** Undefined when the item or version does not exist; errors when the export is refused or invalid. */
export type ExportedRegistry = RegistryExport | { errors: FieldError[] } | undefined
/** Undefined when the agent or version does not exist; errors when the export is refused or invalid. */
export type ExportedAgent = AgentExport | { errors: FieldError[] } | undefined

/** The registry lookups an export needs, kept small so callers and tests can provide them directly. */
export interface ItemSource {
  item(id: string): Registry.Item | undefined
  versions(itemID: string): Promise<RegistryStore.VersionRecord[]>
  version(itemID: string, version: number): Promise<RegistryStore.VersionRecord | undefined>
  /** The original bytes of one attached skill file. */
  file(file: Registry.SkillFile): Promise<Uint8Array | undefined>
}

/** The agent, provider and toolbox lookups an agent export needs. */
export interface AgentSource {
  agent(id: string): AgentSpecContract.Info | undefined
  versions(agentID: string): Promise<AgentStore.VersionRecord[]>
  version(agentID: string, version: number): Promise<AgentStore.VersionRecord | undefined>
  /** Label pointers of one agent, for locking a label reference. */
  labels?(agentID: string): Promise<Record<string, number>>
  providerName(id: string): string | undefined
  toolboxName(id: string): string | undefined
  /** The exact semver of a published build number, for legacy integer toolbox pins. */
  toolboxSemver(id: string, build: number): string | undefined
  item: ItemSource
}

/** Export one skill, prompt or policy as its manifest and encoded file. */
export async function exportItem(source: ItemSource, id: string, query: unknown = {}): Promise<ExportedRegistry> {
  const parsedQuery = Manifest.RegistryExportQuery.safeParse(query)
  if (!parsedQuery.success) return { errors: issuesToFieldErrors(parsedQuery.error.issues) }
  const item = source.item(id)
  if (!item) return undefined
  if (item.kind === "guardrail")
    return { errors: [{ path: ["kind"], message: "Guardrail items are not exported as manifests" }] }
  const requested = parsedQuery.data.version
  const record = requested === undefined ? undefined : await source.version(id, requested)
  if (requested !== undefined && !record) return undefined
  const version = record?.version
  const snapshot = record?.spec ?? (item.kind === "skill" ? versionSnapshot(item) : item.spec)
  if (item.kind === "skill") {
    const built = await skillManifest(source, item, snapshot, version)
    if ("errors" in built) return built
    return { kind: "skill", manifest: built.manifest, ...encodeSkill(built.manifest) }
  }
  if (item.kind === "prompt") {
    const built = promptManifest(item, snapshot, version)
    if ("errors" in built) return built
    return { kind: "prompt", manifest: built.manifest, ...encodePrompt(built.manifest) }
  }
  const built = policyManifest(item, snapshot, version)
  if ("errors" in built) return built
  return { kind: "policy", manifest: built.manifest, ...encodePolicy(built.manifest) }
}

/** Export an agent as its manifest and YAML file, optionally at one published version and with resolved lock pins. */
export async function exportAgent(source: AgentSource, id: string, query: unknown = {}): Promise<ExportedAgent> {
  const parsedQuery = Manifest.AgentExportQuery.safeParse(query)
  if (!parsedQuery.success) return { errors: issuesToFieldErrors(parsedQuery.error.issues) }
  const draft = source.agent(id)
  if (!draft) return undefined
  const record = parsedQuery.data.version === undefined ? undefined : await source.version(id, parsedQuery.data.version)
  if (parsedQuery.data.version !== undefined && !record) return undefined
  const spec = record?.spec ?? draft
  const version = record?.version
  // Dropping the rules would give an imported copy other prompts and models, so nothing is exported instead.
  if (spec.routing)
    return { errors: [{ path: ["routing"], message: "An agent with routing rules cannot be exported yet" }] }
  // Likewise: a copy without its transforms would read, send and return other values.
  if (spec.transforms?.length)
    return { errors: [{ path: ["transforms"], message: "An agent with transforms cannot be exported yet" }] }
  if (spec.providerSwitch)
    return {
      errors: [
        { path: ["providerSwitch"], message: "An agent with an approved provider switch cannot be exported yet" },
      ],
    }
  // And one without its completion rules would publish answers nothing checked.
  if (spec.completion?.enabled)
    return { errors: [{ path: ["completion"], message: "An agent with completion rules cannot be exported yet" }] }
  const includeLock = parsedQuery.data.lock === "true"
  // A released version locks what it was published with, wherever the labels point now.
  const frozen = record?.release?.manifest.agent
  const errors: FieldError[] = []
  const lock: Manifest.LockEntry[] = []

  const itemRefs = async (
    kind: "skill" | "prompt" | "policy",
    refs: readonly AgentSpecContract.PartRef[],
    field: string,
  ) => {
    const exported: unknown[] = []
    for (const [index, ref] of refs.entries()) {
      const itemID = AgentSpec.partID(ref)
      const item = source.item.item(itemID)
      if (!item || item.kind !== kind) {
        errors.push({ path: [field, index], message: `The ${kind} '${itemID}' does not exist` })
        continue
      }
      const selector: { label: string } | { version: number } =
        typeof ref === "string"
          ? { label: "production" }
          : "label" in ref
            ? { label: ref.label }
            : { version: ref.version }
      exported.push({ [kind]: item.name, ...selector })
      if (!includeLock) continue
      const part = frozen?.parts.find((entry) => entry.id === itemID)
      if (part) {
        lock.push({ kind, name: item.name, ...selector, version: part.version, hash: part.hash })
        continue
      }
      if ("label" in selector) {
        const labels: Registry.Labels = "labels" in item && item.labels ? item.labels : {}
        const version = labels[selector.label]
        if (version === undefined) {
          const published = (await source.item.versions(item.id)).length > 0
          if (typeof ref === "string" && selector.label === "production" && !published) {
            errors.push({
              path: [field, index],
              message: `The ${kind} '${item.name}' has no published version for the lock`,
            })
            continue
          }
          errors.push({
            path: [field, index, "label"],
            message: `The ${kind} '${item.name}' has no label '${selector.label}'`,
          })
          continue
        }
        const record = await source.item.version(item.id, version)
        if (!record) {
          errors.push({
            path: [field, index],
            message: `The ${kind} '${item.name}' has no published version for the lock`,
          })
          continue
        }
        lock.push({ kind, name: item.name, label: selector.label, version: record.version, hash: record.hash })
      } else {
        const record = await source.item.version(item.id, selector.version)
        if (!record) {
          errors.push({
            path: [field, index, "version"],
            message: `The ${kind} '${item.name}' has no version ${selector.version}`,
          })
          continue
        }
        lock.push({ kind, name: item.name, version: record.version, hash: record.hash })
      }
    }
    return exported
  }

  const prompts = await itemRefs("prompt", spec.prompts, "prompts")
  const skills = await itemRefs("skill", spec.skills, "skills")
  const policies = await itemRefs("policy", spec.policies, "policies")

  const subagents: unknown[] = []
  for (const [index, ref] of spec.subagents.entries()) {
    const agentID = typeof ref === "string" ? ref : ref.agent
    const sub = source.agent(agentID)
    if (!sub) {
      errors.push({ path: ["subagents", index], message: `The subagent '${agentID}' does not exist` })
      continue
    }
    const selector: { label: string } | { version: number } =
      typeof ref === "string"
        ? { label: "production" }
        : "version" in ref
          ? { version: ref.version }
          : { label: ref.label }
    subagents.push({ agent: sub.name, ...selector })
    if (!includeLock) continue
    const key = "label" in selector ? `${agentID}|label:${selector.label}` : `${agentID}|version:${selector.version}`
    const node = frozen?.subagents.find((entry) => entry.ref === key)?.node
    if (node) {
      lock.push({ kind: "agent", name: sub.name, ...selector, version: node.version!, hash: node.hash })
      continue
    }
    if ("label" in selector) {
      const labels = source.labels ? await source.labels(sub.id) : undefined
      const pointed = labels?.[selector.label]
      const record =
        pointed !== undefined
          ? await source.version(sub.id, pointed)
          : labels === undefined && selector.label === "production"
            ? (await source.versions(sub.id)).at(-1)
            : undefined
      if (!record) {
        errors.push({
          path: ["subagents", index],
          message:
            labels === undefined
              ? `The subagent '${sub.name}' has no published version for the lock`
              : `The subagent '${sub.name}' has no label '${selector.label}'`,
        })
        continue
      }
      lock.push({
        kind: "agent",
        name: sub.name,
        label: selector.label,
        version: record.version,
        hash: record.hash,
      })
      continue
    }
    const record = await source.version(sub.id, selector.version)
    if (!record) {
      errors.push({
        path: ["subagents", index, "version"],
        message: `The subagent '${sub.name}' has no version ${selector.version}`,
      })
      continue
    }
    lock.push({ kind: "agent", name: sub.name, version: record.version, hash: record.hash })
  }

  const tools: unknown[] = []
  for (const [index, ref] of spec.tools.entries()) {
    if ("mcp" in ref) {
      errors.push({
        path: ["tools", index, "mcp"],
        message: "MCP refs are not exported; use toolboxes instead",
      })
      continue
    }
    const name = source.toolboxName(ref.toolbox)
    if (name === undefined) {
      errors.push({ path: ["tools", index, "toolbox"], message: `Toolbox '${ref.toolbox}' does not exist` })
      continue
    }
    const toolboxVersion =
      typeof ref.version === "number" ? source.toolboxSemver(ref.toolbox, ref.version) : ref.version
    if (toolboxVersion === undefined) {
      errors.push({
        path: ["tools", index, "version"],
        message: `Toolbox '${name}' has no version ${ref.version}`,
      })
      continue
    }
    tools.push({
      toolbox: name,
      version: toolboxVersion,
      ...(ref.tools === undefined ? {} : { tools: [...ref.tools] }),
      ...(ref.discover === undefined ? {} : { discover: ref.discover }),
      ...(ref.auth === undefined ? {} : { auth: structuredClone(ref.auth) }),
    })
  }

  let provider: string | undefined
  if (spec.provider !== undefined) {
    provider = source.providerName(spec.provider)
    if (provider === undefined) {
      errors.push({ path: ["provider"], message: `Model provider '${spec.provider}' does not exist` })
    }
  }

  const { shared, ...memoryWithoutShared } = spec.memory
  if (errors.length) return { errors }
  const uniqueLock = [...new Map(lock.map((entry) => [`${entry.kind}:${entry.name.toLowerCase()}`, entry])).values()]
  const parsed = Manifest.AgentInfo.safeParse({
    apiVersion: Manifest.AGENT_API_VERSION,
    name: spec.name,
    description: spec.description,
    category: spec.category,
    ...(version === undefined ? {} : { version }),
    "xone-id": spec.id,
    mode: spec.mode,
    ...(provider === undefined ? {} : { provider }),
    ...(spec.model === undefined ? {} : { model: spec.model }),
    ...(spec.effort === undefined ? {} : { effort: spec.effort }),
    ...(spec.thinkingBudget === undefined ? {} : { thinkingBudget: spec.thinkingBudget }),
    ...(spec.maxOutputTokens === undefined ? {} : { maxOutputTokens: spec.maxOutputTokens }),
    prompt: spec.prompt,
    prompts,
    skills,
    policies,
    subagents,
    tools,
    permission: spec.permission,
    memory: shared.access === "none" ? memoryWithoutShared : spec.memory,
    limits: spec.limits,
    ...(spec.io === undefined ? {} : { io: spec.io }),
    ...(includeLock ? { lock: uniqueLock } : {}),
  })
  if (!parsed.success) return { errors: issuesToFieldErrors(parsed.error.issues) }
  const manifest = parsed.data
  return { manifest, ...encodeAgent(manifest) }
}

/** Encode a skill as a folder zip with `<name>/SKILL.md` and its attached files under `<name>/`. */
export function encodeSkill(manifest: Manifest.Skill): Encoded {
  const encoder = new TextEncoder()
  const entries: ZipEntry[] = [
    { name: `${manifest.name}/SKILL.md`, data: encoder.encode(skillMarkdown(manifest)) },
    ...manifest.files.map((file) => ({
      name: `${manifest.name}/${file.name}`,
      data: new Uint8Array(Buffer.from(file.content, "base64")),
    })),
  ]
  return {
    content: zipEntries(entries),
    contentType: "application/zip",
    filename: `${manifest.name}.zip`,
  }
}

/** Encode a prompt as one Markdown file with YAML frontmatter. */
export function encodePrompt(manifest: Manifest.Prompt): Encoded {
  return {
    content: new TextEncoder().encode(promptMarkdown(manifest)),
    contentType: "text/markdown; charset=utf-8",
    filename: `${manifest.name}.md`,
  }
}

/** Encode a policy as YAML. */
export function encodePolicy(manifest: Manifest.Policy): Encoded {
  return {
    content: new TextEncoder().encode(yaml(manifest)),
    contentType: "application/yaml",
    filename: `${manifest.name}.yaml`,
  }
}

/** Encode an agent as YAML. */
export function encodeAgent(manifest: Manifest.AgentInfo): Encoded {
  return {
    content: new TextEncoder().encode(yaml(manifest)),
    contentType: "application/yaml",
    filename: `${manifest.name}.yaml`,
  }
}

export function skillMarkdown(manifest: Manifest.Skill) {
  const metadata: Record<string, string> = {}
  if (manifest.metadata.version !== undefined) metadata.version = manifest.metadata.version
  metadata.category = manifest.metadata.category
  if (manifest.metadata["xone-id"] !== undefined) metadata["xone-id"] = manifest.metadata["xone-id"]
  const front = { name: manifest.name, description: manifest.description, ...Registry.skillTerms(manifest), metadata }
  return markdown(front, manifest.body)
}

function promptMarkdown(manifest: Manifest.Prompt) {
  const metadata: Record<string, string> = {}
  if (manifest.metadata.version !== undefined) metadata.version = manifest.metadata.version
  metadata.category = manifest.metadata.category
  if (manifest.metadata["xone-id"] !== undefined) metadata["xone-id"] = manifest.metadata["xone-id"]
  return markdown({ name: manifest.name, description: manifest.description, metadata }, manifest.body)
}

function markdown(front: unknown, body: string) {
  const yamlFront = Bun.YAML.stringify(front, null, 2).trimEnd()
  return `---\n${yamlFront}\n---\n${body}`
}

function yaml(value: unknown) {
  return `${Bun.YAML.stringify(value, null, 2).trimEnd()}\n`
}

export async function skillManifest(
  source: ItemSource,
  item: Registry.Of<"skill">,
  snapshot: Record<string, unknown>,
  version: number | undefined,
): Promise<{ manifest: Manifest.Skill } | { errors: FieldError[] }> {
  const files = Registry.SkillFile.array().safeParse(snapshot.files)
  if (!files.success) return { errors: issuesToFieldErrors(files.error.issues, ["files"]) }
  const description = snapshot.description
  const body = snapshot.body
  if (typeof description !== "string" || typeof body !== "string")
    return { errors: [{ path: [], message: "The skill snapshot is missing its description or body" }] }
  const encoded: Manifest.SkillFile[] = []
  const errors: FieldError[] = []
  for (const [index, file] of files.data.entries()) {
    const bytes = await source.file(file)
    if (!bytes) {
      errors.push({ path: ["files", index], message: `The bytes of skill file '${file.name}' are missing` })
      continue
    }
    encoded.push({ name: file.name, content: Buffer.from(bytes).toString("base64") })
  }
  if (errors.length) return { errors }
  const metadata: Record<string, string> = {}
  if (version !== undefined) metadata.version = String(version)
  metadata.category = item.category
  metadata["xone-id"] = item.id
  const parsed = Manifest.Skill.safeParse({
    name: item.name,
    description,
    metadata,
    body,
    files: encoded,
    ...Registry.skillTerms(snapshot),
  })
  if (!parsed.success) return { errors: issuesToFieldErrors(parsed.error.issues) }
  return { manifest: parsed.data }
}

function promptManifest(
  item: Registry.Of<"prompt">,
  snapshot: Record<string, unknown>,
  version: number | undefined,
): { manifest: Manifest.Prompt } | { errors: FieldError[] } {
  const spec = Registry.PromptSpec.safeParse(snapshot)
  if (!spec.success) return { errors: issuesToFieldErrors(spec.error.issues) }
  const metadata: Record<string, string> = {}
  if (version !== undefined) metadata.version = String(version)
  metadata.category = item.category
  metadata["xone-id"] = item.id
  const parsed = Manifest.Prompt.safeParse({
    name: item.name,
    description: item.description,
    metadata,
    body: spec.data.body,
  })
  if (!parsed.success) return { errors: issuesToFieldErrors(parsed.error.issues) }
  return { manifest: parsed.data }
}

function policyManifest(
  item: Registry.Of<"policy">,
  snapshot: Record<string, unknown>,
  version: number | undefined,
): { manifest: Manifest.Policy } | { errors: FieldError[] } {
  const spec = Registry.PolicySpec.safeParse(snapshot)
  if (!spec.success) return { errors: issuesToFieldErrors(spec.error.issues) }
  const parsed = Manifest.Policy.safeParse({
    apiVersion: Manifest.POLICY_API_VERSION,
    name: item.name,
    description: item.description,
    category: item.category,
    ...(version === undefined ? {} : { version }),
    "xone-id": item.id,
    rules: spec.data.rules,
    noRemember: spec.data.noRemember,
  })
  if (!parsed.success) return { errors: issuesToFieldErrors(parsed.error.issues) }
  return { manifest: parsed.data }
}

interface Issue {
  code: string
  path: readonly PropertyKey[]
  message: string
  keys?: string[]
}

function issuesToFieldErrors(issues: readonly Issue[], prefix: (string | number)[] = []): FieldError[] {
  return issues.flatMap((issue) => {
    const path = [...prefix, ...issue.path.map((part) => (typeof part === "number" ? part : String(part)))]
    if (issue.code === "unrecognized_keys" && issue.keys)
      return issue.keys.map((key) => ({ path: [...path, key], message: `Unrecognized key: "${key}"` }))
    return [{ path, message: issue.message }]
  })
}

interface ZipEntry {
  name: string
  data: Uint8Array
}

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
  return value >>> 0
})

function crc32(data: Uint8Array) {
  let crc = 0xffffffff
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/** A minimal stored-entry ZIP writer, enough for a skill folder. Uses fixed timestamps so exports repeat. */
function zipEntries(entries: readonly ZipEntry[]): Uint8Array {
  const encoder = new TextEncoder()
  const chunks: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const entry of entries) {
    const name = encoder.encode(entry.name)
    const data = entry.data
    const crc = crc32(data)
    const local = new Uint8Array(30 + name.length)
    const localView = new DataView(local.buffer)
    localView.setUint32(0, 0x04034b50, true)
    localView.setUint16(4, 20, true)
    localView.setUint16(6, 0x0800, true)
    localView.setUint16(8, 0, true)
    localView.setUint16(10, 0, true)
    localView.setUint16(12, 0x0021, true)
    localView.setUint32(14, crc, true)
    localView.setUint32(18, data.length, true)
    localView.setUint32(22, data.length, true)
    localView.setUint16(26, name.length, true)
    localView.setUint16(28, 0, true)
    local.set(name, 30)
    chunks.push(local, data)

    const directory = new Uint8Array(46 + name.length)
    const directoryView = new DataView(directory.buffer)
    directoryView.setUint32(0, 0x02014b50, true)
    directoryView.setUint16(4, 20, true)
    directoryView.setUint16(6, 20, true)
    directoryView.setUint16(8, 0x0800, true)
    directoryView.setUint16(10, 0, true)
    directoryView.setUint16(12, 0, true)
    directoryView.setUint16(14, 0x0021, true)
    directoryView.setUint32(16, crc, true)
    directoryView.setUint32(20, data.length, true)
    directoryView.setUint32(24, data.length, true)
    directoryView.setUint16(28, name.length, true)
    directoryView.setUint16(30, 0, true)
    directoryView.setUint16(32, 0, true)
    directoryView.setUint16(34, 0, true)
    directoryView.setUint16(36, 0, true)
    directoryView.setUint32(38, 0, true)
    directoryView.setUint32(42, offset, true)
    directory.set(name, 46)
    central.push(directory)
    offset += local.length + data.length
  }
  const centralSize = central.reduce((sum, chunk) => sum + chunk.length, 0)
  const end = new Uint8Array(22)
  const endView = new DataView(end.buffer)
  endView.setUint32(0, 0x06054b50, true)
  endView.setUint16(4, 0, true)
  endView.setUint16(6, 0, true)
  endView.setUint16(8, entries.length, true)
  endView.setUint16(10, entries.length, true)
  endView.setUint32(12, centralSize, true)
  endView.setUint32(16, offset, true)
  endView.setUint16(20, 0, true)
  const out = new Uint8Array(offset + centralSize + end.length)
  let cursor = 0
  for (const chunk of [...chunks, ...central, end]) {
    out.set(chunk, cursor)
    cursor += chunk.length
  }
  return out
}
