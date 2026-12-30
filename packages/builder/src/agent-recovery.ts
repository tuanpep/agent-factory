export * as AgentRecovery from "./agent-recovery"

import type { Agent } from "@xone/agent/agent"
import { AgentSpec } from "@xone/agent/agent-spec"
import { Engine } from "@xone/agent/engine"
import type { Tool } from "@xone/agent/tool"
import { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import type { Registry } from "@xone/contracts/registry"
import type { Release as ReleaseContract } from "@xone/contracts/release"
import type { Run } from "@xone/contracts/run"
import type { Toolbox } from "@xone/contracts/toolbox"
import { Native } from "@xone/tools/native"

import type { AgentCompiler } from "./agent-compiler"
import type { AgentFreeze } from "./agent-freeze"
import type { AgentParts } from "./agent-parts"
import type { AgentStore } from "./agent-store"
import type { Builder } from "./builder"
import { Definitions } from "./domains/definitions"
import { compileKey, subagentRefID } from "./domains/shared"
import { Hash } from "./hash"
import type { Toolboxes } from "./toolboxes"

type ToolboxDomain = Awaited<ReturnType<typeof Toolboxes.create>>

/** What a stored run is rebuilt from: published versions, pins and the toolbox builds it recorded. */
export interface Input {
  options: Pick<Builder.Options, "agents" | "registry">
  definitions: Awaited<ReturnType<typeof Definitions.agents>>
  parts: ReturnType<typeof AgentParts.create>
  compiler: ReturnType<typeof AgentCompiler.create>
  compileNode: ReturnType<typeof AgentFreeze.create>["compileNode"]
  items: ReadonlyMap<string, Registry.Item>
  recoverPins: ToolboxDomain["recoverPins"]
  operationNameForPin: ToolboxDomain["operationNameForPin"]
  versionsOf: ToolboxDomain["versionsOf"]
}

export function create(deps: Input) {
  const { options, items, compileNode, recoverPins, operationNameForPin, versionsOf } = deps
  const { specs } = deps.definitions
  const { pinnedItem } = deps.parts
  const { compile, subagentRefKey } = deps.compiler
  const { versionRecordOfAgent, agentWithCurrentName } = Definitions.queries(deps.definitions)

  function recoverNonToolboxPins(
    pins: Toolbox.ToolPin[],
    tools: Tool.Info[],
    agentName: string,
  ): { path: (string | number)[]; message: string }[] {
    const errors: { path: (string | number)[]; message: string }[] = []
    pins.forEach((pin, index) => {
      if (pin.toolboxID) return
      const at = ["pins", index]
      const live = tools.find(
        (candidate) =>
          candidate.name === pin.toolName &&
          candidate.pin?.sourceID === pin.sourceID &&
          candidate.pin?.toolboxID === undefined,
      )
      if (!live) {
        errors.push({
          path: [...at, "toolName"],
          message: `Agent '${agentName}' no longer includes pinned tool '${pin.toolName}'`,
        })
        return
      }
      if (!Native.accepts(live, pin.definitionHash)) {
        errors.push({
          path: [...at, "definitionHash"],
          message: `Tool '${pin.toolName}' is incompatible: its definition hash changed`,
        })
      }
    })
    return errors
  }

  /**
   * Rebuilds what a run was accepted with: its pinned definition, delegation targets and limits. Runs stored without a
   * snapshot recover from their pins alone.
   */
  async function restoreAgent(
    info: Agent.RouteFacts & {
      agentID: string
      pins?: Toolbox.ToolPin[]
      parts?: Run.PartPin[]
      snapshot?: Run.Snapshot
    },
  ): Promise<Agent.Recovery> {
    const snapshot = info.snapshot
    if (!snapshot) return recoverAgent(info)
    const target = snapshot.target
    if (target.kind === "draft")
      return { errors: [{ path: ["snapshot"], message: "The draft this run used was not retained" }] }
    const agentPin = info.parts?.find((pin) => pin.kind === "agent" && pin.id === info.agentID)
    if (agentPin?.version !== target.version || agentPin.hash !== target.hash)
      return { errors: [{ path: ["parts"], message: `The run has no pin for agent version ${target.version}` }] }
    const dependencies = snapshot.dependencies ?? []
    const record = versionRecordOfAgent(info.agentID, target.version)
    if (record?.release) return restoreRelease(info, record, record.release, snapshot)
    const restored = new Map<string, Agent.Info>()
    const errors: Agent.RecoveryErrors = []
    const restore = async (agent: Agent.Info): Promise<Agent.Info> => {
      const refs = dependencies.filter((entry) => entry.parentID === agent.id)
      if (!refs.length) return agent
      const children: Agent.Info[] = []
      for (const ref of refs) {
        const key = compileKey(ref.agentID, ref.version)
        const known = restored.get(key)
        if (known) {
          children.push(known)
          continue
        }
        const found = await recoverAgent(ref, dependencies)
        if ("errors" in found) {
          errors.push(...found.errors)
          continue
        }
        const child = {
          ...agentWithCurrentName(ref.agentID, found),
          model: ref.model,
          target: { kind: "version" as const, version: ref.version, hash: ref.hash },
          children: [] as Agent.Info[],
        }
        restored.set(key, child)
        child.children.push(...((await restore(child)).children ?? []))
        children.push(child)
      }
      return { ...agent, children }
    }
    const root = await recoverAgent(info, dependencies)
    if ("errors" in root) return root
    const agent = await restore(withinLimits(root, snapshot))
    return errors.length ? { errors } : agent
  }

  /** A run of a release is rebuilt from the manifest it was accepted with. */
  async function restoreRelease(
    info: Agent.RouteFacts & { pins?: Toolbox.ToolPin[]; parts?: Run.PartPin[] },
    record: AgentStore.VersionRecord,
    release: ReleaseContract.Info,
    snapshot: Run.Snapshot,
  ): Promise<Agent.Recovery> {
    const errors = recoverPins(info.pins ?? [])
    if (errors.length) return { errors }
    const built = compileNode(release.manifest.agent, record.spec, {
      agentVersion: record.version,
      accepted: { parts: info.parts ?? [], dependencies: snapshot.dependencies ?? [] },
    })
    if ("errors" in built) return built
    const routed = await restoreRoute(built.agent, info, snapshot.route)
    if ("errors" in routed) return routed
    // Every part the run recorded must still be what it compiles from; a session's own policies only narrow.
    const compiled = routed.parts ?? []
    const missing = (info.parts ?? []).find(
      (pin) =>
        pin.kind !== "policy" &&
        !compiled.some((part) => part.id === pin.id && part.version === pin.version && part.hash === pin.hash),
    )
    if (missing) return { errors: [{ path: ["parts"], message: `The run's ${missing.kind} pin does not match` }] }
    return withinLimits(routed, snapshot)
  }

  /**
   * Applies the routing choice a run was accepted with, only while current authority still selects it: a run whose
   * user would now be routed elsewhere, or whose model was revoked, is refused and never moved.
   */
  async function restoreRoute(
    agent: Agent.Info,
    facts: Agent.RouteFacts,
    pinned: Run.Route | undefined,
  ): Promise<Agent.Recovery> {
    if (!agent.route && !pinned) return agent
    const refused = (message: string) => ({ errors: [{ path: ["route"], message }] })
    if (!agent.route || !pinned) return refused("The run's routing choice does not match its release")
    return agent.route(agent, facts).then(
      (routed) =>
        Hash.sha256(routed.routed) === Hash.sha256(pinned)
          ? routed
          : refused("The run's user is no longer routed to the choice it was accepted with"),
      (cause: unknown) => {
        if (cause instanceof Engine.ConflictError) return refused(cause.message)
        throw cause
      },
    )
  }

  /** Limits may have tightened since; they never loosen for an accepted run. */
  function withinLimits(root: Agent.Info, snapshot: Run.Snapshot): Agent.Info {
    const budget = {
      ...root.budget,
      ...(snapshot.limits.maxTokens === undefined
        ? {}
        : { maxTokens: Math.min(snapshot.limits.maxTokens, root.budget?.maxTokens ?? Infinity) }),
      ...(snapshot.limits.maxCost === undefined
        ? {}
        : { maxCost: Math.min(snapshot.limits.maxCost, root.budget?.maxCost ?? Infinity) }),
    }
    return {
      ...root,
      maxSteps: Math.min(root.maxSteps, snapshot.limits.maxSteps),
      ...(Object.keys(budget).length ? { budget } : {}),
    }
  }

  async function recoverAgent(
    info: { agentID: string; pins?: Toolbox.ToolPin[]; parts?: Run.PartPin[] },
    dependencies: readonly Run.Dependency[] = [],
  ) {
    const pins = info.pins ?? []
    const errors = recoverPins(pins)
    if (errors.length) return { errors }
    const resolved = await resolvePartPins(info)
    if ("errors" in resolved) return { errors: resolved.errors }
    const spec = resolved.spec
    const overrides = {
      items: resolved.items,
      versions: resolved.versions,
      ...(resolved.agentVersion === undefined ? {} : { agentVersion: resolved.agentVersion }),
      ...(resolved.ceiling === undefined ? {} : { ceiling: resolved.ceiling }),
      ...(resolved.guardrails === undefined ? {} : { guardrails: resolved.guardrails }),
      ...subagentOverrides(spec, dependencies),
    }
    const base = compile(spec, undefined, overrides)
    if ("errors" in base) return { errors: base.errors }
    const liveTools = [...base.agent.tools, ...(base.agent.deferred ?? [])]
    const nonToolboxErrors = recoverNonToolboxPins(pins, liveTools, spec.name)
    if (nonToolboxErrors.length) return { errors: nonToolboxErrors }
    const pinnedByToolbox = new Map<string, { version: number; operations: string[] }>()
    for (const pin of pins) {
      if (!pin.toolboxID || pin.toolboxVersion === undefined) continue
      const version = versionsOf(pin.toolboxID).find(
        (entry) => entry.version === pin.toolboxVersion && entry.status === "published",
      )
      const operationName = version
        ? operationNameForPin(version.spec, pin.toolName, pin.toolboxID, pin.toolboxVersion)
        : undefined
      if (!version || !operationName) continue
      const existing = pinnedByToolbox.get(pin.toolboxID)
      if (existing) {
        if (existing.version !== pin.toolboxVersion)
          return {
            errors: [
              {
                path: ["pins"],
                message: `Toolbox '${pin.toolboxID}' has conflicting pinned versions`,
              },
            ],
          }
        if (!existing.operations.includes(operationName)) existing.operations.push(operationName)
      } else {
        pinnedByToolbox.set(pin.toolboxID, { version: pin.toolboxVersion, operations: [operationName] })
      }
    }
    if (!pinnedByToolbox.size) return base.agent
    const liveToolNames = new Set(liveTools.map((tool) => tool.name))
    const mismatched = pins
      .map((pin, index) => ({ pin, index }))
      .filter(({ pin }) => pin.toolboxID && !liveToolNames.has(pin.toolName))
    if (mismatched.length)
      return {
        errors: mismatched.map(({ pin, index }) => ({
          path: ["pins", index, "toolName"],
          message: `Agent '${spec.name}' no longer includes pinned tool '${pin.toolName}'`,
        })),
      }
    const seen = new Set<string>()
    const tools = spec.tools.flatMap((ref): AgentSpecContract.ToolRef[] => {
      if (!("toolbox" in ref)) return [ref]
      const pinned = pinnedByToolbox.get(ref.toolbox)
      if (!pinned) return [ref]
      seen.add(ref.toolbox)
      return [
        {
          toolbox: ref.toolbox,
          version: pinned.version,
          tools: pinned.operations,
          ...(ref.discover ? { discover: true } : {}),
          ...(ref.auth ? { auth: ref.auth } : {}),
        },
      ]
    })
    for (const [toolboxID, pinned] of pinnedByToolbox) {
      if (!seen.has(toolboxID)) tools.push({ toolbox: toolboxID, version: pinned.version, tools: pinned.operations })
    }
    const result = compile({ ...spec, tools }, undefined, overrides)
    return "errors" in result ? { errors: result.errors } : result.agent
  }

  /** Checks delegation refs against the versions a run captured, not against where their labels point now. */
  function subagentOverrides(spec: AgentSpecContract.Info, dependencies: readonly Run.Dependency[]) {
    const targets = new Map(
      spec.subagents.flatMap((ref) => {
        const found = dependencies.find((entry) => entry.parentID === spec.id && entry.agentID === subagentRefID(ref))
        const record = found && versionRecordOfAgent(found.agentID, found.version)
        return record ? [[subagentRefKey(ref), { spec: record.spec, version: record.version }] as const] : []
      }),
    )
    return targets.size ? { subagentTargets: targets } : {}
  }

  /** Loads the agent, prompt, skill and ceiling policy versions a run pinned, refusing mismatched content. */
  async function resolvePartPins(info: { agentID: string; parts?: Run.PartPin[] }): Promise<
    | {
        spec: AgentSpecContract.Info
        items: Map<string, Registry.Item>
        versions: Map<string, number>
        agentVersion?: number
        ceiling?: Registry.Item
        guardrails?: string[]
      }
    | { errors: { path: (string | number)[]; message: string }[] }
  > {
    const pins = info.parts ?? []
    const pinnedItems = new Map<string, Registry.Item>()
    const versions = new Map<string, number>()
    const errors: { path: (string | number)[]; message: string }[] = []
    let spec: AgentSpecContract.Info | undefined
    let agentVersion: number | undefined
    for (const [index, pin] of pins.entries()) {
      const at = ["parts", index]
      if (pin.kind === "agent") {
        if (pin.id !== info.agentID) {
          errors.push({
            path: [...at, "id"],
            message: `Agent pin '${pin.id}' does not match the run's agent '${info.agentID}'`,
          })
          continue
        }
        if (agentVersion !== undefined) {
          if (agentVersion !== pin.version)
            errors.push({ path: [...at, "version"], message: `Agent '${pin.id}' has conflicting pinned versions` })
          continue
        }
        const record = await options.agents.version(pin.id, pin.version)
        if (!record) {
          errors.push({
            path: [...at, "version"],
            message: `Agent '${pin.id}' has no published version ${pin.version}`,
          })
          continue
        }
        if (record.hash !== pin.hash) {
          errors.push({
            path: [...at, "hash"],
            message: `Agent '${pin.id}' is incompatible: its content hash changed`,
          })
          continue
        }
        spec = record.spec
        agentVersion = record.version
        continue
      }
      const live = items.get(pin.id)
      if (live && live.kind !== pin.kind) {
        errors.push({
          path: [...at, "kind"],
          message: `Item '${live.name}' is a ${live.kind}, not a ${pin.kind}`,
        })
        continue
      }
      const existing = versions.get(pin.id)
      if (existing !== undefined) {
        if (existing !== pin.version)
          errors.push({
            path: [...at, "version"],
            message: `Registry item '${pin.id}' has conflicting pinned versions`,
          })
        continue
      }
      const record = await options.registry.version(pin.id, pin.version)
      if (!record) {
        errors.push({
          path: [...at, "version"],
          message: `Registry item '${live?.name ?? pin.id}' has no published version ${pin.version}`,
        })
        continue
      }
      if (record.hash !== pin.hash) {
        errors.push({
          path: [...at, "hash"],
          message: `Item '${live?.name ?? pin.id}' is incompatible: its content hash changed`,
        })
        continue
      }
      const item = pinnedItem(pin, record.spec, live)
      if (!item) {
        errors.push({
          path: [...at, "kind"],
          message: `Registry item '${live?.name ?? pin.id}' cannot be rebuilt as a ${pin.kind}`,
        })
        continue
      }
      pinnedItems.set(pin.id, item)
      versions.set(pin.id, record.version)
    }
    if (errors.length) return { errors }
    if (!spec) {
      spec = specs.get(info.agentID)
      if (!spec) return { errors: [{ path: ["agentID"], message: `Agent '${info.agentID}' is missing` }] }
    }
    // A pinned policy the agent itself does not list is the ceiling policy it ran under.
    const ceilingPin = pins.find(
      (pin) => pin.kind === "policy" && !spec.policies.some((ref) => AgentSpec.partID(ref) === pin.id),
    )
    const ceiling = ceilingPin ? pinnedItems.get(ceilingPin.id) : undefined
    // Guardrail pins are recorded in evaluation order, so recovery replays exactly that ordered set.
    const guardrails = [...new Set(pins.filter((pin) => pin.kind === "guardrail").map((pin) => pin.id))]
    return {
      spec,
      items: pinnedItems,
      versions,
      ...(agentVersion === undefined ? {} : { agentVersion }),
      ...(ceiling === undefined ? {} : { ceiling }),
      ...(guardrails.length ? { guardrails } : {}),
    }
  }

  return { restoreAgent }
}
