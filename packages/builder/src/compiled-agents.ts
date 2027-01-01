export * as CompiledAgents from "./compiled-agents"

import type { Agent } from "@xone/agent/agent"
import { AgentSpec } from "@xone/agent/agent-spec"
import type { Host } from "@xone/agent/host"
import { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import { Registry } from "@xone/contracts/registry"
import type { Release as ReleaseContract } from "@xone/contracts/release"
import type { Run } from "@xone/contracts/run"
import type { Session } from "@xone/contracts/session"
import type { Settings } from "@xone/contracts/settings"
import type { AgentRecord } from "@xone/contracts/agent-record"

import type { AgentCompiler } from "./agent-compiler"
import { Governance } from "./governance"
import type { AgentFreeze } from "./agent-freeze"
import type { AgentParts } from "./agent-parts"
import type { AgentStore } from "./agent-store"
import type { Builder } from "./builder"
import { Definitions } from "./domains/definitions"
import { compileKey, subagentRefID, type AgentSelector } from "./domains/shared"
import { Hash } from "./hash"
import { Release } from "./release"

type FieldError = AgentSpecContract.FieldError

type RegistryWithResolve = Agent.Registry & {
  get(id: string, selector?: AgentSelector): Agent.Info | undefined
  resolveAgent(id: string, selector?: AgentSelector): Promise<Agent.Info | undefined>
}

/** What the compiled agents are built from, and how the engine reads them. */
export interface Input {
  options: Pick<Builder.Options, "agents" | "registry" | "random">
  definitions: Awaited<ReturnType<typeof Definitions.agents>>
  parts: ReturnType<typeof AgentParts.create>
  compiler: ReturnType<typeof AgentCompiler.create>
  compileNode: ReturnType<typeof AgentFreeze.create>["compileNode"]
  items: ReadonlyMap<string, Registry.Item>
  settings: () => Settings.Info
  ceilingID: () => string | null
  /** Rebuilds what a run was accepted with. */
  recover: NonNullable<Agent.Registry["recover"]>
  /** Tier runs currently use, and whether governance is enforced. */
  govern?: (agentID: string) => {
    tier: AgentRecord.RiskTier | null
    enforce: boolean
    earned?: Governance.Earned
  }
  /** Whether new sessions may be routed to this version. */
  runnable?: (agentID: string, version: number) => boolean
}

export function create(deps: Input) {
  const { options, items, compileNode } = deps
  const { specs, specRevisions, agentVersionRecords, agentLabels, agentRouting } = deps.definitions
  const { pinnedItem } = deps.parts
  const { compile, resolveSubagentRef } = deps.compiler
  const { versionRecordOfAgent, latestVersionOfAgent, agentWithCurrentName } = Definitions.queries(deps.definitions)
  const routingRandom = options.random ?? Math.random
  /** Every agent draft and published version as it last compiled. */
  const compiled = new Map<string, Builder.CompiledInfo>()
  /** The same compilations before the tier and the launch write rule are applied. */
  const ungoverned = new Map<string, Builder.CompiledInfo>()
  const pinnedCompiled = new Map<string, Builder.CompiledInfo | null>()
  const broken = new Map<string, FieldError[]>()

  const registry: RegistryWithResolve = {
    get(id: string, selector?: AgentSelector) {
      const found = compiledFor(id, selector)
      return found && agentWithCurrentName(id, found.agent)
    },
    resolveAgent: (id, selector) => resolveAgentFor(id, selector),
    list: () =>
      [...specs.keys()].flatMap((id) => {
        const found = compiledFor(id)
        return found ? [agentWithCurrentName(id, found.agent)] : []
      }),
    default() {
      // Nobody's default is another person's personal agent.
      const primary = registry
        .list()
        .filter((agent) => agent.mode !== "subagent" && !deps.definitions.personalOwners.has(agent.id))
      return primary.find((agent) => agent.name === deps.settings().defaultAgent) ?? primary[0]
    },
    recover(info) {
      return deps.recover(info)
    },
  }

  function subagentCompiledErrors(spec: AgentSpecContract.Info): FieldError[] {
    return spec.subagents.flatMap((ref, index) => {
      const resolved = resolveSubagentRef(ref)
      if ("error" in resolved) return []
      const id = subagentRefID(ref)
      return compiled.has(compileKey(id, resolved.version))
        ? []
        : [{ path: ["subagents", index], message: `Subagent '${specs.get(id)?.name ?? id}' cannot run` }]
    })
  }

  /**
   * Picks the label routing split for a new session that did not name an explicit label or version, resolving the
   * default (`production`) label. Returns the chosen label and its version, or undefined when routing does not apply.
   */
  function pickSessionRoute(input: Session.CreateInput): { label: string; version: number } | undefined {
    if (input.label !== undefined || input.version !== undefined) return undefined
    const agentID = input.agentID ?? registry.default()?.id
    if (agentID === undefined) return undefined
    if (agentLabels.get(agentID)?.production === undefined) return undefined
    const weights = agentRouting.get(agentID)
    if (!weights || !Object.keys(weights).length) return undefined
    const versions = agentLabels.get(agentID) ?? {}
    const candidates = Object.entries(weights)
      .flatMap(([label, weight]) => {
        if (weight <= 0) return []
        const version = versions[label]
        if (version === undefined) return []
        if (!versionRecordOfAgent(agentID, version)) return []
        if (!compiled.get(compileKey(agentID, version))) return []
        if (deps.runnable && !deps.runnable(agentID, version)) return []
        return [{ label, weight, version }]
      })
      .toSorted((left, right) => left.label.localeCompare(right.label))
    if (!candidates.length) return undefined
    const total = candidates.reduce((sum, candidate) => sum + candidate.weight, 0)
    let roll = routingRandom() * total
    let chosen = candidates[candidates.length - 1]!
    for (const candidate of candidates) {
      if (roll < candidate.weight) {
        chosen = candidate
        break
      }
      roll -= candidate.weight
    }
    return { label: chosen.label, version: chosen.version }
  }

  function selectorTarget(id: string, selector?: AgentSelector): number | "draft" | undefined {
    if (selector === undefined) {
      const versions = agentVersionRecords.get(id) ?? []
      if (!versions.length) return "draft"
      return agentLabels.get(id)?.production
    }
    if (typeof selector === "number") return selector
    if (selector === "draft" || selector.draft) return "draft"
    if (selector.version !== undefined) return selector.version
    if (selector.label !== undefined) return agentLabels.get(id)?.[selector.label]
    const versions = agentVersionRecords.get(id) ?? []
    if (!versions.length) return "draft"
    return agentLabels.get(id)?.production
  }

  function pinnedPolicies(selector: AgentSelector | undefined): Run.PartPin[] | undefined {
    if (typeof selector !== "object" || selector === null) return undefined
    const pins = selector.policyPins?.filter((pin) => pin.kind === "policy")
    return pins?.length ? pins : undefined
  }

  function pinnedKey(id: string, target: number | "draft", pins: readonly Run.PartPin[]): string {
    return JSON.stringify([id, target, pins.map((pin) => [pin.kind, pin.id, pin.version, pin.hash])])
  }

  function compiledFor(id: string, selector?: AgentSelector): Builder.CompiledInfo | undefined {
    const target = selectorTarget(id, selector)
    if (target === undefined) return undefined
    // A release already fixes its policies; only the other targets are rebuilt from a session's policy pins.
    const pins = releaseOf(id, target) ? undefined : pinnedPolicies(selector)
    if (pins) return pinnedCompiled.get(pinnedKey(id, target, pins)) ?? undefined
    return compiled.get(compileKey(id, target))
  }

  /**
   * Resolves an agent for a run selector. Live parts follow the registry's current version; pinned policies compile
   * from their exact published versions instead, so a promotion cannot change a session's permissions mid-conversation.
   */
  async function resolveAgentFor(id: string, selector?: AgentSelector): Promise<Agent.Info | undefined> {
    if (!specs.has(id)) return undefined
    const target = selectorTarget(id, selector)
    const pins = pinnedPolicies(selector)
    if (target === undefined) return undefined
    const record =
      target === "draft" ? undefined : (versionRecordOfAgent(id, target) ?? (await options.agents.version(id, target)))
    // The draft is read after every await below, so its spec, revision and parts come from one moment.
    const candidate = (found: Builder.CompiledInfo, spec: AgentSpecContract.Info) =>
      withChildren(agentWithCurrentName(id, found.agent), spec)
    const specOf = () => (target === "draft" ? specs.get(id) : record?.spec)
    if (record?.release) {
      const found = compiledFor(id, selector)
      return found && (await withSessionPolicies(agentWithCurrentName(id, found.agent), record.release, pins ?? []))
    }
    if (!pins) {
      const found = compiledFor(id, selector)
      const spec = specOf()
      return found && spec && candidate(found, spec)
    }
    const key = pinnedKey(id, target, pins)
    if (pinnedCompiled.has(key)) {
      const cached = pinnedCompiled.get(key)
      const spec = specOf()
      return cached && spec ? candidate(cached, spec) : undefined
    }
    const pinnedItems = new Map<string, Registry.Item>()
    const pinnedVersions = new Map<string, number>()
    for (const pin of pins) {
      const existing = pinnedVersions.get(pin.id)
      if (existing !== undefined) {
        if (existing !== pin.version) {
          pinnedCompiled.set(key, null)
          return undefined
        }
        continue
      }
      const record = await options.registry.version(pin.id, pin.version)
      if (!record || record.hash !== pin.hash) {
        pinnedCompiled.set(key, null)
        return undefined
      }
      const live = items.get(pin.id)
      if (live && live.kind !== "policy") {
        pinnedCompiled.set(key, null)
        return undefined
      }
      const item = pinnedItem(pin, record.spec, live)
      if (!item) {
        pinnedCompiled.set(key, null)
        return undefined
      }
      pinnedItems.set(pin.id, item)
      pinnedVersions.set(pin.id, pin.version)
    }
    const spec = specOf()
    if (!spec) return undefined
    // A pinned policy the agent does not list is the ceiling policy it ran under.
    const ceilingPin = pins.find((pin) => !spec.policies.some((ref) => AgentSpec.partID(ref) === pin.id))
    const ceilingItem = ceilingPin ? pinnedItems.get(ceilingPin.id) : undefined
    const result = compile(spec, undefined, {
      items: pinnedItems,
      versions: pinnedVersions,
      ...(target === "draft" ? {} : { agentVersion: target }),
      ...(ceilingItem ? { ceiling: ceilingItem } : {}),
    })
    const identity = target === "draft" ? draftTarget(spec) : record && versionTarget(record)
    const resolved = "errors" in result || !identity ? null : identified(governed(id, result), identity)
    pinnedCompiled.set(key, resolved)
    return resolved ? candidate(resolved, spec) : undefined
  }

  function releaseOf(id: string, target: number | "draft"): ReleaseContract.Info | undefined {
    return target === "draft" ? undefined : versionRecordOfAgent(id, target)?.release
  }

  /** A session's policy pins the release does not share only ever narrow it. */
  async function withSessionPolicies(
    agent: Agent.Info,
    release: ReleaseContract.Info,
    pins: readonly Run.PartPin[],
  ): Promise<Agent.Info | undefined> {
    const node = release.manifest.agent
    const held = [...node.parts, ...(node.platform.ceiling ? [node.platform.ceiling] : [])]
    let narrowed = agent
    for (const pin of pins) {
      if (held.some((part) => part.id === pin.id && part.version === pin.version)) continue
      const record = await options.registry.version(pin.id, pin.version)
      if (!record || record.hash !== pin.hash) return undefined
      const policy = Registry.PolicySpec.safeParse(record.spec)
      if (!policy.success) return undefined
      narrowed = {
        ...narrowed,
        permission: Release.narrow(narrowed.permission ?? {}, AgentSpec.normalizeRules(policy.data.rules)),
      }
    }
    return narrowed
  }

  function draftTarget(spec: AgentSpecContract.Info): Run.Target {
    return { kind: "draft", revision: specRevisions.get(spec.id) ?? 1, hash: Hash.agent(spec) }
  }

  function versionTarget(record: AgentStore.VersionRecord): Run.Target {
    return { kind: "version", version: record.version, hash: record.hash }
  }

  function governed<T extends { agent: Agent.Info }>(agentID: string, result: T): T {
    const rule = deps.govern?.(agentID)
    if (!rule) return result
    return { ...result, agent: Governance.hold(result.agent, rule.tier, rule.enforce, rule.earned) }
  }

  /** A rebuilt agent and its delegation targets, each held to its own tier. */
  function governedAgent(agent: Agent.Info): Agent.Info {
    const held = governed(agent.id, { agent }).agent
    return held.children ? { ...held, children: held.children.map(governedAgent) } : held
  }

  /** Stamps a compilation with the saved definition it came from, so both are always read together. */
  function identified(result: Builder.CompiledInfo, target: Run.Target): Builder.CompiledInfo {
    return { ...result, agent: { ...result.agent, target } }
  }

  /**
   * Binds each delegation ref to the version it names now, down to the last descendant, so a later label move changes
   * only later runs. Undefined when a target cannot run.
   */
  function withChildren(agent: Agent.Info, spec: AgentSpecContract.Info): Agent.Info | undefined {
    const bound = new Map<string, Agent.Info>()
    let missing = false
    const bind = (parent: Agent.Info, refs: readonly AgentSpecContract.SubagentRef[]): Agent.Info => {
      if (!refs.length) return parent
      const children: Agent.Info[] = []
      const node = { ...parent, children }
      for (const ref of refs) {
        const id = subagentRefID(ref)
        const target = resolveSubagentRef(ref)
        const key = "error" in target ? undefined : compileKey(id, target.version)
        const found = key === undefined ? undefined : compiled.get(key)
        if ("error" in target || key === undefined || !found) {
          missing = true
          continue
        }
        const known = bound.get(key)
        if (known) {
          children.push(known)
          continue
        }
        const child = { ...agentWithCurrentName(id, found.agent), children: [] as Agent.Info[] }
        bound.set(key, child)
        child.children.push(...(bind(child, target.spec.subagents).children ?? []))
        children.push(child)
      }
      return node
    }
    const result = bind(agent, spec.subagents)
    return missing ? undefined : result
  }

  /** Compiles one stored agent draft and its published versions, replacing their cached results. */
  function recompileAgent(spec: AgentSpecContract.Info) {
    pinnedCompiled.clear()
    const draftKey = compileKey(spec.id, "draft")
    compiled.delete(draftKey)
    ungoverned.delete(draftKey)
    broken.delete(draftKey)
    const result = compile(spec)
    if ("errors" in result) broken.set(draftKey, result.errors)
    else {
      const plain = identified(result, draftTarget(spec))
      ungoverned.set(draftKey, plain)
      compiled.set(draftKey, identified(governed(spec.id, result), draftTarget(spec)))
    }
    for (const record of agentVersionRecords.get(spec.id) ?? []) {
      const versionKey = compileKey(spec.id, record.version)
      compiled.delete(versionKey)
      ungoverned.delete(versionKey)
      broken.delete(versionKey)
      const versionResult = record.release
        ? compileNode(record.release.manifest.agent, record.spec, { agentVersion: record.version })
        : compile(record.spec, undefined, { agentVersion: record.version })
      if ("errors" in versionResult) broken.set(versionKey, versionResult.errors)
      else {
        ungoverned.set(versionKey, identified(versionResult, versionTarget(record)))
        compiled.set(versionKey, identified(governed(spec.id, versionResult), versionTarget(record)))
      }
    }
  }

  /** Recompiles everything: a rename or an item edit changes what agents see. */
  function refresh() {
    compiled.clear()
    ungoverned.clear()
    pinnedCompiled.clear()
    broken.clear()
    specs.forEach(recompileAgent)
  }

  function refsFollowLabel(refs: readonly AgentSpecContract.PartRef[], id: string, label: string) {
    return refs.some((ref) => {
      if (AgentSpec.partID(ref) !== id) return false
      if (typeof ref === "string") return label === Registry.DEFAULT_LABEL
      return "label" in ref && ref.label === label
    })
  }

  /** Recompiles only the agents that follow one moved label, plus every agent when it is the ceiling policy. */
  function recompileLabelFollowers(id: string, label: string) {
    const followers = [...specs.values()].filter(
      (spec) =>
        (id === deps.ceilingID() && label === Registry.DEFAULT_LABEL) ||
        refsFollowLabel(AgentSpecContract.promptRefs(spec), id, label) ||
        refsFollowLabel(spec.skills, id, label) ||
        refsFollowLabel(spec.policies, id, label),
    )
    followers.forEach(recompileAgent)
  }

  /** Recompiles agents whose parts use an item whose version content or lifecycle state changed. */
  function recompileItemConsumers(id: string) {
    const consumers = [...specs.values()].filter(
      (spec) =>
        id === deps.ceilingID() ||
        AgentSpecContract.promptRefs(spec).some((ref) => AgentSpec.partID(ref) === id) ||
        spec.skills.some((ref) => AgentSpec.partID(ref) === id) ||
        spec.policies.some((ref) => AgentSpec.partID(ref) === id),
    )
    consumers.forEach(recompileAgent)
  }

  /** Gives a new session the label routing split that applies to it, and records the label it was given. */
  function routeSessions(engine: Host.Info["engine"], record: AgentStore.Store["recordSessionLabel"]) {
    const baseCreateSession = engine.createSession
    engine.createSession = async (input = {}, userID) => {
      const route = pickSessionRoute(input)
      const created = route
        ? await baseCreateSession({ ...input, version: route.version }, userID)
        : await baseCreateSession(input, userID)
      if (route) await record(created.id, route.label)
      return route ? { ...created, label: route.label } : created
    }
  }

  return {
    registry,
    refresh,
    recompileLabelFollowers,
    recompileItemConsumers,
    compiledFor,
    governedAgent,
    ungovernedFor: (agentID: string) =>
      ungoverned.get(compileKey(agentID, latestVersionOfAgent(agentID)?.version ?? "draft")),
    resolveAgentFor,
    withChildren,
    subagentCompiledErrors,
    routeSessions,
    draftCompiled: (agentID: string) => compiled.get(compileKey(agentID, "draft")),
    draftFailure: (agentID: string) => broken.get(compileKey(agentID, "draft")),
  }
}
