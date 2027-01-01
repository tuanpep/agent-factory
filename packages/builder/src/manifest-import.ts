export * as ManifestImport from "./manifest-import"

import type { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import type { Manifest } from "@xone/contracts/manifest"
import { Manifest as ManifestSchema } from "@xone/contracts/manifest"
import { Memory } from "@xone/contracts/memory"
import type { Registry } from "@xone/contracts/registry"

type FieldError = AgentSpecContract.FieldError
type PartKind = "prompt" | "skill" | "policy"
type LockKind = PartKind | "agent"

interface VersionInfo {
  version: number
  hash: string
}

interface Issue {
  code: string
  path: readonly PropertyKey[]
  message: string
  keys?: string[]
}

/** The target install lookups an agent import needs to resolve names and verify a lock. */
export interface AgentLookup {
  findItem(kind: PartKind, name: string): Registry.Item | undefined
  versions(itemID: string): Promise<VersionInfo[]>
  version(itemID: string, version: number): Promise<VersionInfo | undefined>
  findAgent(name: string): AgentSpecContract.Info | undefined
  agentVersions(agentID: string): Promise<VersionInfo[]>
  agentVersion(agentID: string, version: number): Promise<VersionInfo | undefined>
  agentLabels?(agentID: string): Promise<Record<string, number>>
  /** The ID of a model provider with that name, ignoring case. */
  provider(name: string): string | undefined
  /** The ID of a toolbox with that name, ignoring case. */
  toolbox(name: string): string | undefined
}

export type ParsedRegistry = { input: Manifest.RegistryImportInput } | { errors: FieldError[] }
export type ParsedAgent = { input: Manifest.AgentImportInput } | { errors: FieldError[] }

/** Parse a registry import body once, reporting invalid fields at their manifest path. */
export function parseRegistry(value: unknown): ParsedRegistry {
  const parsed = ManifestSchema.RegistryImportInput.safeParse(value)
  return parsed.success ? { input: parsed.data } : { errors: importErrors(parsed.error.issues) }
}

/** Parse an agent import body once, reporting invalid fields at their manifest path. */
export function parseAgent(value: unknown): ParsedAgent {
  const parsed = ManifestSchema.AgentImportInput.safeParse(value)
  return parsed.success ? { input: parsed.data } : { errors: importErrors(parsed.error.issues) }
}

/** Convert an agent manifest to a stored agent input, resolving every name in the target install. */
export async function agentInput(
  manifest: Manifest.AgentInfo,
  locked: boolean,
  lookup: AgentLookup,
): Promise<{ input: AgentSpecContract.Input } | { errors: FieldError[] }> {
  const errors: FieldError[] = []
  const lock = new Map<string, Manifest.LockEntry>()
  for (const entry of manifest.lock ?? []) lock.set(`${entry.kind}:${entry.name.toLowerCase()}`, entry)

  const resolveItem = async (
    kind: PartKind,
    field: "prompts" | "skills" | "policies",
    index: number,
    name: string,
    selector: { label: string } | { version: number },
  ): Promise<string | undefined> => {
    const item = lookup.findItem(kind, name)
    if (!item) {
      errors.push({ path: [field, index], message: `The ${kind} '${name}' does not exist` })
      return undefined
    }
    if ("label" in selector) {
      const labels: Registry.Labels = "labels" in item && item.labels ? item.labels : {}
      if (labels[selector.label] === undefined) {
        errors.push({
          path: [field, index, "label"],
          message: `The ${kind} '${item.name}' has no label '${selector.label}'`,
        })
        return undefined
      }
    } else if (!(await lookup.version(item.id, selector.version))) {
      errors.push({
        path: [field, index, "version"],
        message: `The ${kind} '${item.name}' has no version ${selector.version}`,
      })
      return undefined
    }
    if (locked) {
      const lockedErrors = await verifyLock({
        kind,
        field,
        index,
        name: item.name,
        selector,
        entry: lock.get(`${kind}:${name.toLowerCase()}`),
        versions: () => lookup.versions(item.id),
        version: (version) => lookup.version(item.id, version),
      })
      errors.push(...lockedErrors)
      if (lockedErrors.length) return undefined
    }
    return item.id
  }

  const resolveSubagent = async (
    index: number,
    name: string,
    selector: { label: string } | { version: number },
  ): Promise<string | undefined> => {
    const agent = lookup.findAgent(name)
    if (!agent) {
      errors.push({ path: ["subagents", index], message: `The subagent '${name}' does not exist` })
      return undefined
    }
    if ("label" in selector) {
      const labels = await lookup.agentLabels?.(agent.id)
      if (labels !== undefined ? labels[selector.label] === undefined : selector.label !== "production") {
        errors.push({
          path: ["subagents", index, "label"],
          message: `The subagent '${agent.name}' has no label '${selector.label}'`,
        })
        return undefined
      }
    } else if (!(await lookup.agentVersion(agent.id, selector.version))) {
      errors.push({
        path: ["subagents", index, "version"],
        message: `The subagent '${agent.name}' has no version ${selector.version}`,
      })
      return undefined
    }
    if (locked) {
      const lockedErrors = await verifyLock({
        kind: "agent",
        field: "subagents",
        index,
        name: agent.name,
        selector,
        entry: lock.get(`agent:${name.toLowerCase()}`),
        versions: () => lookup.agentVersions(agent.id),
        version: (version) => lookup.agentVersion(agent.id, version),
      })
      errors.push(...lockedErrors)
      if (lockedErrors.length) return undefined
    }
    return agent.id
  }

  const prompts: AgentSpecContract.PromptRef[] = []
  for (const [index, ref] of manifest.prompts.entries()) {
    const selector: { label: string } | { version: number } =
      "label" in ref ? { label: ref.label } : { version: ref.version }
    const id = await resolveItem("prompt", "prompts", index, ref.prompt, selector)
    if (id)
      prompts.push(
        "label" in selector ? { prompt: id, label: selector.label } : { prompt: id, version: selector.version },
      )
  }
  const skills: AgentSpecContract.SkillRef[] = []
  for (const [index, ref] of manifest.skills.entries()) {
    const selector: { label: string } | { version: number } =
      "label" in ref ? { label: ref.label } : { version: ref.version }
    const id = await resolveItem("skill", "skills", index, ref.skill, selector)
    if (id)
      skills.push("label" in selector ? { skill: id, label: selector.label } : { skill: id, version: selector.version })
  }
  const policies: AgentSpecContract.PolicyRef[] = []
  for (const [index, ref] of manifest.policies.entries()) {
    const selector: { label: string } | { version: number } =
      "label" in ref ? { label: ref.label } : { version: ref.version }
    const id = await resolveItem("policy", "policies", index, ref.policy, selector)
    if (id)
      policies.push(
        "label" in selector ? { policy: id, label: selector.label } : { policy: id, version: selector.version },
      )
  }
  const subagents: AgentSpecContract.SubagentRef[] = []
  for (const [index, ref] of manifest.subagents.entries()) {
    const selector: { label: string } | { version: number } =
      "label" in ref ? { label: ref.label } : { version: ref.version }
    const id = await resolveSubagent(index, ref.agent, selector)
    if (!id) continue
    subagents.push(
      "label" in selector
        ? selector.label === "production"
          ? id
          : { agent: id, label: selector.label }
        : { agent: id, version: selector.version },
    )
  }

  const tools: AgentSpecContract.ToolRef[] = []
  for (const [index, ref] of manifest.tools.entries()) {
    const id = lookup.toolbox(ref.toolbox)
    if (id === undefined) {
      errors.push({ path: ["tools", index, "toolbox"], message: `The toolbox '${ref.toolbox}' does not exist` })
      continue
    }
    tools.push({
      toolbox: id,
      version: ref.version,
      ...(ref.tools === undefined ? {} : { tools: [...ref.tools] }),
      ...(ref.discover === undefined ? {} : { discover: ref.discover }),
      ...(ref.auth === undefined ? {} : { auth: structuredClone(ref.auth) }),
    })
  }

  let provider: string | undefined
  if (manifest.provider !== undefined) {
    provider = lookup.provider(manifest.provider)
    if (provider === undefined)
      errors.push({ path: ["provider"], message: `The model provider '${manifest.provider}' does not exist` })
  }

  if (errors.length) return { errors }
  return {
    input: {
      name: manifest.name,
      description: manifest.description,
      category: manifest.category,
      prompts,
      prompt: manifest.prompt,
      skills,
      policies,
      guardrails: [],
      subagents,
      tools,
      permission: manifest.permission,
      memory: Memory.Settings.parse(manifest.memory),
      limits: manifest.limits,
      mode: manifest.mode,
      fallbacks: [],
      scoring: { scorers: [] },
      ...(provider === undefined ? {} : { provider }),
      ...(manifest.model === undefined ? {} : { model: manifest.model }),
      ...(manifest.effort === undefined ? {} : { effort: manifest.effort }),
      ...(manifest.thinkingBudget === undefined ? {} : { thinkingBudget: manifest.thinkingBudget }),
      ...(manifest.maxOutputTokens === undefined ? {} : { maxOutputTokens: manifest.maxOutputTokens }),
      ...(manifest.io === undefined ? {} : { io: manifest.io }),
    },
  }
}

interface LockCheck {
  kind: LockKind
  field: "prompts" | "skills" | "policies" | "subagents"
  index: number
  name: string
  selector: { label: string } | { version: number }
  entry: Manifest.LockEntry | undefined
  versions(): Promise<VersionInfo[]>
  version(version: number): Promise<VersionInfo | undefined>
}

async function verifyLock(check: LockCheck): Promise<FieldError[]> {
  const { kind, field, index, name, selector, entry } = check
  const noun = kind === "agent" ? "subagent" : kind
  if (!entry) return [{ path: [field, index], message: `The lock has no entry for ${kind} '${name}'` }]
  if ("label" in selector) {
    if (entry.label !== selector.label)
      return [
        {
          path: [field, index, "label"],
          message: `The lock entry for ${kind} '${name}' does not match the reference label '${selector.label}'`,
        },
      ]
    const latest = (await check.versions()).at(-1)
    if (!latest)
      return [{ path: [field, index], message: `The ${noun} '${name}' has no published version for the lock` }]
    if (latest.version !== entry.version)
      return [
        {
          path: [field, index],
          message: `The label '${selector.label}' on ${noun} '${name}' now resolves to version ${latest.version}, but the lock expects version ${entry.version}`,
        },
      ]
    if (latest.hash !== entry.hash)
      return [
        {
          path: [field, index],
          message: `The ${noun} '${name}' version ${latest.version} does not match the lock hash`,
        },
      ]
    return []
  }
  if (entry.label !== undefined)
    return [
      {
        path: [field, index, "version"],
        message: `The lock entry for ${kind} '${name}' names label '${entry.label}', but the reference pins version ${selector.version}`,
      },
    ]
  if (entry.version !== selector.version)
    return [
      {
        path: [field, index, "version"],
        message: `The lock pins version ${entry.version} of ${noun} '${name}', but the reference pins version ${selector.version}`,
      },
    ]
  const record = await check.version(entry.version)
  if (!record)
    return [{ path: [field, index, "version"], message: `The ${noun} '${name}' has no version ${entry.version}` }]
  if (record.hash !== entry.hash)
    return [
      {
        path: [field, index],
        message: `The ${noun} '${name}' version ${entry.version} does not match the lock hash`,
      },
    ]
  return []
}

function importErrors(issues: readonly Issue[]): FieldError[] {
  return issues.flatMap((issue) => {
    const raw = issue.path[0] === "manifest" ? issue.path.slice(1) : issue.path
    const path = raw.map((part) => (typeof part === "number" ? part : String(part)))
    if (issue.code === "unrecognized_keys" && issue.keys)
      return issue.keys.map((key) => ({ path: [...path, key], message: `Unrecognized key: "${key}"` }))
    return [{ path, message: issue.message }]
  })
}
