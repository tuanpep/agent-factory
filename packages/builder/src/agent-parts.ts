export * as AgentParts from "./agent-parts"

import { AgentSpec } from "@xone/agent/agent-spec"
import type { Agent as AgentContract } from "@xone/contracts/agent"
import { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import type { Permission } from "@xone/contracts/permission"
import { Registry } from "@xone/contracts/registry"
import type { Run } from "@xone/contracts/run"
import type { Settings } from "@xone/contracts/settings"

import { SkillFiles } from "./file-store/skill-files"
import { Hash } from "./hash"
import type { RegistryStore } from "./registry-store"

type FieldError = AgentSpecContract.FieldError

export type PartKind = "prompt" | "skill" | "policy"
export interface ResolvedPart {
  kind: PartKind
  id: string
  name: string
  version: number
  label?: string
  hash: string
  item: Registry.Item
  deprecated: boolean
}
export type PartResolution =
  { kind: "ok"; part: ResolvedPart } | { kind: "wrong"; item: Registry.Item } | { kind: "error"; message: string }

/** The registry items an agent is made of: their versions, the pins that record them and the ceiling over them. */
export interface Input {
  items: ReadonlyMap<string, Registry.Item>
  itemHistory: ReadonlyMap<string, ReadonlyMap<number, RegistryStore.VersionRecord>>
  itemVersions: ReadonlyMap<string, number>
  settings: () => Settings.Info
  ceilingID: () => string | null
}

export function create(deps: Input) {
  const { items, itemHistory, itemVersions } = deps

  /** Rebuild a live registry item's body from an immutable published version snapshot without changing the head. */
  function itemAtVersion(
    live: Registry.Item,
    record: RegistryStore.VersionRecord,
  ): { item: Registry.Item } | { error: string } {
    if (live.kind === "skill") {
      const body = typeof record.spec.body === "string" ? record.spec.body : ""
      const description = typeof record.spec.description === "string" ? record.spec.description : live.description
      return {
        item: {
          ...live,
          description,
          spec: { body, files: SkillFiles.fromSnapshot(record.spec), ...Registry.skillTerms(record.spec) },
        },
      }
    }
    if (live.kind === "prompt") {
      const parsed = Registry.PromptSpec.safeParse(record.spec)
      if (!parsed.success) return { error: `Invalid prompt snapshot for version ${record.version}` }
      return { item: { ...live, spec: parsed.data } }
    }
    if (live.kind === "policy") {
      const parsed = Registry.PolicySpec.safeParse(record.spec)
      if (!parsed.success) return { error: `Invalid policy snapshot for version ${record.version}` }
      return { item: { ...live, spec: parsed.data } }
    }
    return { item: live }
  }

  /** Resolves one registry part reference to the item snapshot at its label pointer or exact version. */
  function resolvePartRef(ref: AgentSpecContract.PartRef, kind: PartKind): PartResolution {
    const id = AgentSpec.partID(ref)
    if (typeof ref === "string") return resolvePart(id, kind, { label: Registry.DEFAULT_LABEL })
    if ("label" in ref) return resolvePart(id, kind, { label: ref.label })
    return resolvePart(id, kind, { version: ref.version })
  }

  function resolvePart(id: string, kind: PartKind, target: { label: string } | { version: number }): PartResolution {
    const live = items.get(id)
    if (!live) return { kind: "error", message: `Unknown ${kind} '${id}'` }
    if (live.kind !== kind) return { kind: "wrong", item: live }
    const labels = "labels" in live && live.labels ? live.labels : {}
    const version = "version" in target ? target.version : labels[target.label]
    if (version === undefined)
      return {
        kind: "error",
        message: `The ${kind} '${live.name}' has no label '${"label" in target ? target.label : ""}'`,
      }
    const record = itemHistory.get(id)?.get(version)
    if (!record)
      return {
        kind: "error",
        message:
          "version" in target
            ? `The ${kind} '${live.name}' has no published version ${version}`
            : `The ${kind} '${live.name}' label '${target.label}' points at missing version ${version}`,
      }
    const item = versionItem(kind, id, record.spec, live)
    if (!item) return { kind: "error", message: `The ${kind} '${live.name}' version ${version} cannot be rebuilt` }
    return {
      kind: "ok",
      part: {
        kind,
        id,
        name: live.name,
        version,
        ...("label" in target ? { label: target.label } : {}),
        hash: record.hash,
        item,
        deprecated: Boolean(record.deprecated || record.deprecatedAt),
      },
    }
  }

  function resolveSpecParts(spec: AgentSpecContract.Info, versions?: ReadonlyMap<string, number>) {
    const resolvedItems = new Map<string, Registry.Item>()
    const failedIds = new Set<string>()
    const failures = new Map<string, FieldError>()
    const resolved = new Map<string, ResolvedPart>()
    const pins: ResolvedPart[] = []
    const warnings: FieldError[] = []
    const fail = (path: (string | number)[], message: string, id?: string) => {
      failures.set(path.join("."), { path, message })
      if (id !== undefined) failedIds.add(id)
    }
    const accept = (part: ResolvedPart, path: (string | number)[]) => {
      if (!resolvedItems.has(part.id)) resolvedItems.set(part.id, part.item)
      const existing = resolved.get(part.id)
      if (existing) {
        if (existing.version !== part.version)
          fail(
            path,
            `The ${part.kind} '${part.name}' is referenced at conflicting versions ${existing.version} and ${part.version}`,
            part.id,
          )
        else if (part.deprecated)
          warnings.push({ path, message: `The ${part.kind} '${part.name}' version ${part.version} is deprecated` })
        return
      }
      resolved.set(part.id, part)
      pins.push(part)
      if (part.deprecated)
        warnings.push({ path, message: `The ${part.kind} '${part.name}' version ${part.version} is deprecated` })
    }
    const resolveList = (refs: readonly AgentSpecContract.PartRef[], kind: PartKind, field: string) => {
      refs.forEach((ref, index) => {
        const path = [field, index]
        const id = AgentSpec.partID(ref)
        const version = versions?.get(id)
        const result = version === undefined ? resolvePartRef(ref, kind) : resolvePart(id, kind, { version })
        if (result.kind === "error") return fail(path, result.message, id)
        if (result.kind === "wrong") {
          if (!resolvedItems.has(id)) resolvedItems.set(id, result.item)
          return
        }
        accept(result.part, path)
      })
    }
    resolveList(spec.prompts, "prompt", "prompts")
    resolveList(spec.skills, "skill", "skills")
    resolveList(spec.policies, "policy", "policies")
    let ceilingItem: Registry.Item | null = null
    const ceilingID = deps.ceilingID()
    if (ceilingID) {
      const version = versions?.get(ceilingID)
      const result = resolvePart(
        ceilingID,
        "policy",
        version === undefined ? { label: Registry.DEFAULT_LABEL } : { version },
      )
      if (result.kind === "error") fail(["policies"], result.message, ceilingID)
      else if (result.kind === "ok") {
        ceilingItem = result.part.item
        accept(result.part, ["policies"])
      }
    }
    return { items: resolvedItems, failedIds, failures, pins, warnings, ceilingItem }
  }

  /** Rebuilds a registry item from its published version snapshot. */
  function versionItem(
    kind: PartKind | "guardrail",
    id: string,
    snapshot: Record<string, unknown>,
    live: Registry.Item | undefined,
  ): Registry.Item | undefined {
    const base = {
      id,
      name: live?.name ?? id,
      category: live?.category ?? Registry.DEFAULT_CATEGORY,
      description: live?.description ?? "",
      createdAt: live?.createdAt ?? "1970-01-01T00:00:00.000Z",
      updatedAt: live?.updatedAt ?? "1970-01-01T00:00:00.000Z",
    }
    const spec =
      kind === "skill"
        ? {
            body: typeof snapshot.body === "string" ? snapshot.body : "",
            files: snapshot.files ?? [],
            ...Registry.skillTerms(snapshot),
          }
        : snapshot
    const description =
      kind === "skill" && typeof snapshot.description === "string" ? snapshot.description : base.description
    const parsed = Registry.Item.safeParse({ ...base, description, kind, spec })
    return parsed.success ? parsed.data : undefined
  }

  function pinnedItem(
    pin: Run.PartPin,
    snapshot: Record<string, unknown>,
    live: Registry.Item | undefined,
  ): Registry.Item | undefined {
    if (pin.kind === "agent") return undefined
    return versionItem(pin.kind, pin.id, snapshot, live)
  }

  function resolvedPartPins(
    spec: AgentSpecContract.Info,
    parts: readonly ResolvedPart[],
    agentVersion?: number,
  ): Run.PartPin[] {
    const pins: Run.PartPin[] = []
    if (agentVersion !== undefined) {
      pins.push({ kind: "agent", id: spec.id, version: agentVersion, hash: Hash.agent(spec) })
    }
    for (const part of parts) {
      pins.push({
        kind: part.kind,
        id: part.id,
        version: part.version,
        ...(part.label === undefined ? {} : { label: part.label }),
        hash: part.hash,
      })
    }
    return pins
  }

  function guardrailPins(
    ids: readonly string[],
    resolveItem: (id: string) => Registry.Item | undefined,
    versions?: Map<string, number>,
  ): Run.PartPin[] {
    const pins: Run.PartPin[] = []
    const seen = new Set<string>()
    for (const id of ids) {
      if (seen.has(id)) continue
      const item = resolveItem(id)
      const version = versions?.get(id) ?? itemVersions.get(id)
      if (!item || item.kind !== "guardrail" || version === undefined) continue
      seen.add(id)
      pins.push({ kind: "guardrail", id, version, hash: Hash.item(item) })
    }
    return pins
  }

  /** The exact agent, prompt, skill, policy and guardrail versions this compilation resolved. */
  function partPins(
    spec: AgentSpecContract.Info,
    resolveItem: (id: string) => Registry.Item | undefined,
    versions?: Map<string, number>,
    agentVersion?: number,
    ceilingID: string | null = deps.ceilingID(),
    guardrailIDs: readonly string[] = [...deps.settings().guardrails, ...spec.guardrails],
  ): Run.PartPin[] {
    const pins: Run.PartPin[] = []
    const seen = new Set<string>()
    const addItem = (kind: "prompt" | "skill" | "policy" | "guardrail", id: string) => {
      if (seen.has(id)) return
      const item = resolveItem(id)
      const version = versions?.get(id) ?? itemVersions.get(id)
      if (!item || item.kind !== kind || version === undefined) return
      seen.add(id)
      pins.push({ kind, id, version, hash: Hash.item(item) })
    }
    if (agentVersion !== undefined) {
      pins.push({ kind: "agent", id: spec.id, version: agentVersion, hash: Hash.agent(spec) })
    }
    spec.prompts.forEach((ref) => addItem("prompt", AgentSpec.partID(ref)))
    spec.skills.forEach((ref) => addItem("skill", AgentSpec.partID(ref)))
    spec.policies.forEach((ref) => addItem("policy", AgentSpec.partID(ref)))
    if (ceilingID) addItem("policy", ceilingID)
    // Guardrail pins follow evaluation order: platform guardrails first, then the agent's own.
    guardrailIDs.forEach((id) => addItem("guardrail", id))
    return pins
  }

  /**
   * The ruleset that caps every agent, and its tools that are never remembered. A registry ceiling also covers every
   * key of settings `permission`, which the engine layers under each agent: otherwise a key only settings sets would
   * decide calls the ceiling leaves to its `*`.
   */
  function ceiling(
    pinned?: Registry.Item | null,
    permission = deps.settings().permission,
  ): {
    policy: Permission.Ruleset
    noRemember: string[]
    source: AgentContract.Effective["ceiling"]
  } {
    const chosen =
      pinned === null ? undefined : (pinned ?? (deps.ceilingID() ? items.get(deps.ceilingID()!) : undefined))
    if (chosen?.kind !== "policy")
      return {
        policy: AgentSpec.normalizeRules(permission),
        noRemember: [],
        source: { source: "server" },
      }
    const rules = AgentSpec.normalizeRules(chosen.spec.rules)
    const settings = AgentSpec.normalizeRules(permission)
    const fallback = rules["*"] ?? "ask"
    const covered = Object.fromEntries(Object.keys(settings).map((key) => [key, rules[key] ?? fallback]))
    return {
      policy: { ...covered, ...rules, "*": fallback },
      noRemember: AgentSpec.normalizeNoRemember(chosen.spec.noRemember),
      source: { source: "registry", name: chosen.name },
    }
  }

  return {
    itemAtVersion,
    resolvePartRef,
    resolvePart,
    resolveSpecParts,
    versionItem,
    pinnedItem,
    resolvedPartPins,
    guardrailPins,
    partPins,
    ceiling,
  }
}
