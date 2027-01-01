export * as AgentCompiler from "./agent-compiler"

import { Memory } from "@xone/contracts/memory"
import type { Agent } from "@xone/agent/agent"
import { AgentSpec } from "@xone/agent/agent-spec"
import type { Guard } from "@xone/agent/guard"
import { Prompts } from "@xone/agent/prompts"
import type { Agent as AgentContract } from "@xone/contracts/agent"
import { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import type { Completion as CompletionContract } from "@xone/contracts/completion"
import type { Knowledge } from "@xone/contracts/knowledge"
import type { ModelChoice } from "@xone/contracts/model-choice"
import type { Provider } from "@xone/contracts/provider"
import type { ProviderSwitch as ProviderSwitchContract } from "@xone/contracts/provider-switch"
import { Registry } from "@xone/contracts/registry"
import type { Release as ReleaseContract } from "@xone/contracts/release"
import type { Settings } from "@xone/contracts/settings"

import type { AgentParts } from "./agent-parts"
import type { Builder } from "./builder"
import { Completion } from "./completion"
import type { Definitions } from "./domains/definitions"
import { subagentRefID } from "./domains/shared"
import { SkillFiles } from "./file-store/skill-files"
import { Hash } from "./hash"
import { OpenUI } from "./openui"
import { ProviderSwitch } from "./provider-switch"
import type { Providers } from "./providers"
import { Routing } from "./routing"
import type { Toolboxes } from "./toolboxes"

type FieldError = AgentSpecContract.FieldError
type CompiledAgent = Exclude<ReturnType<typeof AgentSpec.compile>, { errors: FieldError[] }>
type ToolboxDomain = Awaited<ReturnType<typeof Toolboxes.create>>

export interface CompileOverrides {
  items?: Map<string, Registry.Item>
  versions?: Map<string, number>
  agentVersion?: number
  ceiling?: Registry.Item
  subagentTargets?: Map<string, { spec: AgentSpecContract.Info; version?: number }>
  platformGuardrails?: string[]
  /** Exact ordered guardrail IDs from a paused run's pins; supersedes platform plus agent lists. */
  guardrails?: string[]
  /** Live resolution, except that these items are taken at these versions. */
  partVersions?: ReadonlyMap<string, number>
  /** A release's platform settings and ceiling, instead of today's. */
  platform?: ReleaseContract.Platform
  /** Knowledge base descriptions as a release froze them. */
  knowledge?: ReadonlyMap<string, string>
  /** The exact build each toolbox reference compiles from, instead of resolving its range. */
  toolboxBuilds?: ReadonlyMap<string, number>
  /** The approved switch's alternatives as a release pinned them, instead of today's profiles. */
  alternatives?: ProviderSwitchContract.Alternative[]
  /** A release's completion rules, with the judge's provider and model as it froze them. */
  completion?: CompletionContract.Policy
}

/** Everything compiling a saved spec reads. All of it is read when an agent compiles, so changes apply to the next. */
export interface Input {
  /** What an agent's memory settings come to under the admin's rule. */
  memoryFor: (agentID: string, settings: Memory.Settings) => Memory.Settings
  options: Pick<Builder.Options, "model" | "files" | "activeUser">
  definitions: Awaited<ReturnType<typeof Definitions.agents>>
  parts: ReturnType<typeof AgentParts.create>
  items: ReadonlyMap<string, Registry.Item>
  itemVersions: ReadonlyMap<string, number>
  settings: () => Settings.Info
  ceilingID: () => string | null
  fileOf: (skillID: string, fileID: string, item?: Registry.Item) => Registry.SkillFile | undefined
  knowledgeBase: (id: string) => Knowledge.Info | undefined
  providers: ReadonlyMap<string, { info: Provider.Info }>
  providerKeys: ReadonlyMap<string, string>
  providerKeyErrors: ReadonlyMap<string, string>
  capabilities: Awaited<ReturnType<typeof Providers.create>>["capabilities"]
  toolboxCatalog: ToolboxDomain["toolboxCatalog"]
  toolboxVersionCatalog: ToolboxDomain["toolboxVersionCatalog"]
  compileGuardrail: (item: Registry.Of<"guardrail">, version: number) => Guard.Guard
  /** The model a completion judge calls. The host is built later, and only a call needs it. */
  judgeModel: Completion.Providers["model"]
}

export function create(deps: Input) {
  const { options, items, itemVersions, fileOf, providerKeys, providerKeyErrors, toolboxCatalog } = deps
  const { toolboxVersionCatalog, compileGuardrail } = deps
  const { specs, agentVersionRecords, agentLabels } = deps.definitions
  const { resolveSpecParts, resolvedPartPins, guardrailPins, partPins, ceiling } = deps.parts
  const providerRecords = deps.providers
  const resolvedCapabilities = deps.capabilities
  /** What each compiled `route` selects from, so a preview can ask it about another region or role. */
  const routingTables = new WeakMap<NonNullable<Agent.Info["route"]>, Routing.Table>()

  function subagentRefSelector(ref: AgentSpecContract.SubagentRef): { label: string } | { version: number } {
    if (typeof ref === "string") return { label: "production" }
    return "version" in ref ? { version: ref.version } : { label: ref.label }
  }

  function subagentRefKey(ref: AgentSpecContract.SubagentRef): string {
    const selector = subagentRefSelector(ref)
    return "version" in selector
      ? `${subagentRefID(ref)}|version:${selector.version}`
      : `${subagentRefID(ref)}|label:${selector.label}`
  }

  function resolveSubagentRef(
    ref: AgentSpecContract.SubagentRef,
  ): { spec: AgentSpecContract.Info; version: number } | { error: string } {
    const id = subagentRefID(ref)
    const draft = specs.get(id)
    const versions = agentVersionRecords.get(id) ?? []
    if (!draft && !versions.length) return { error: `Unknown agent '${id}'` }
    const selector = subagentRefSelector(ref)
    if ("version" in selector) {
      const record = versions.find((entry) => entry.version === selector.version)
      if (!record)
        return {
          error: `Agent '${draft?.name ?? id}' has no published version ${selector.version}`,
        }
      return { spec: record.spec, version: record.version }
    }
    const version = agentLabels.get(id)?.[selector.label]
    if (version === undefined)
      return {
        error: `Agent '${draft?.name ?? id}' has no published version at label '${selector.label}'`,
      }
    const record = versions.find((entry) => entry.version === version)
    if (!record)
      return {
        error: `Agent '${draft?.name ?? id}' has no published version ${version} at label '${selector.label}'`,
      }
    return { spec: record.spec, version: record.version }
  }

  /** Rejects an agent save when the new version would make a dependent that follows a moved label fail to compile. */
  function dependentFailure(
    targetID: string,
    candidate: AgentSpecContract.Info,
    labels: readonly string[],
  ): string | undefined {
    const keyFor = (ref: AgentSpecContract.SubagentRef): string | undefined => {
      if (subagentRefID(ref) !== targetID) return undefined
      const selector = subagentRefSelector(ref)
      if (!("label" in selector) || !labels.includes(selector.label)) return undefined
      return subagentRefKey(ref)
    }
    const candidates = [...specs.values(), ...[...agentVersionRecords.values()].flat().map((record) => record.spec)]
    for (const spec of candidates) {
      if (spec.id === targetID) continue
      const keys = [
        ...new Set(
          spec.subagents.flatMap((ref) => {
            const key = keyFor(ref)
            return key ? [key] : []
          }),
        ),
      ]
      if (!keys.length) continue
      const targets = new Map(keys.map((key) => [key, { spec: candidate }]))
      if ("errors" in compile(spec, undefined, { subagentTargets: targets })) return spec.name
    }
    return undefined
  }

  /** What completion rules resolve their judge through. The host is built later, and only a call needs it. */
  function judgeProviders(): Completion.Providers {
    return {
      provider: (id) => {
        const record = providerKeys.has(id) ? providerRecords.get(id) : undefined
        return record && { models: record.info.models, pricing: record.info.pricing }
      },
      model: deps.judgeModel,
      maxTokens: () => deps.settings().maxTokens,
    }
  }

  function compileOne(
    spec: AgentSpecContract.Info,
    candidate?: AgentSpecContract.Info,
    overrides: CompileOverrides = {},
  ): { errors: FieldError[] } | (CompiledAgent & { ceilingSource: AgentContract.Effective["ceiling"] }) {
    const pinned = overrides.items !== undefined || overrides.versions !== undefined
    const resolveItem = (id: string) => overrides.items?.get(id) ?? items.get(id)
    const resolution = pinned ? undefined : resolveSpecParts(spec, overrides.partVersions)
    const platform = overrides.platform
    const ceilingChosen = platform
      ? (overrides.ceiling ?? null)
      : pinned
        ? (overrides.ceiling ?? (deps.ceilingID() ? resolveItem(deps.ceilingID()!) : undefined))
        : (resolution?.ceilingItem ?? null)
    const { source: ceilingSource, ...defaults } = ceiling(ceilingChosen, platform?.permission)
    const catalogItem = (id: string) => {
      if (pinned) return resolveItem(id)
      const found = resolution?.items.get(id)
      if (found) return found
      if (resolution?.failedIds.has(id)) return undefined
      return items.get(id)
    }
    const authModes = authModesOf(spec)
    const subagentErrors: FieldError[] = []
    const validSubagents: AgentSpecContract.SubagentRef[] = []
    const targetsByID = new Map<string, AgentSpecContract.Info>()
    for (const [index, ref] of spec.subagents.entries()) {
      const override = overrides.subagentTargets?.get(subagentRefKey(ref))
      const candidateTarget =
        candidate !== undefined && subagentRefID(ref) === candidate.id ? { spec: candidate } : undefined
      const resolved = override ? { spec: override.spec } : candidateTarget ? candidateTarget : resolveSubagentRef(ref)
      if ("error" in resolved) {
        subagentErrors.push({ path: ["subagents", index], message: resolved.error })
        continue
      }
      if (resolved.spec.mode === "primary") {
        subagentErrors.push({
          path: ["subagents", index],
          message: `'${resolved.spec.name}' has mode 'primary', so it cannot be a subagent`,
        })
        continue
      }
      validSubagents.push(ref)
      targetsByID.set(subagentRefID(ref), resolved.spec)
    }
    const readFile = async (skillID: string, fileID: string) => {
      const file = fileOf(skillID, fileID, resolution?.items.get(skillID) ?? resolveItem(skillID))
      if (!file) throw new Error(`The file ${fileID} is not attached to skill ${skillID}`)
      const blob = await options.files.get(SkillFiles.keys(file)[1])
      if (!blob) throw new Error(`The text of file ${fileID} is missing from the file store`)
      return blob.text()
    }
    const builds = overrides.toolboxBuilds
    const tools = builds
      ? spec.tools.map((ref) => ("toolbox" in ref ? { ...ref, version: builds.get(ref.toolbox) ?? ref.version } : ref))
      : spec.tools
    const result = AgentSpec.compile(
      {
        ...spec,
        tools,
        subagents: validSubagents,
        memory: deps.memoryFor(spec.id, spec.memory ?? Memory.DEFAULT_SETTINGS),
      },
      {
        agent: (id) => targetsByID.get(id) ?? (candidate?.id === id ? candidate : specs.get(id)),
        item: catalogItem,
        knowledge: (id) => {
          const base = deps.knowledgeBase(id)
          return base && { id, name: base.name, description: overrides.knowledge?.get(id) ?? base.description }
        },
        toolbox: (id, version) => toolboxCatalog(id, version, authModes.get(id)),
        toolboxVersions: (id) => toolboxVersionCatalog(id),
        readFile,
        provider: (id) => {
          const record = providerRecords.get(id)
          if (!record) return undefined
          if (!providerKeys.has(id))
            return {
              error: providerKeyErrors.get(id) ?? `The API key for model provider '${record.info.name}' is unavailable`,
            }
          return {
            name: record.info.name,
            models: record.info.models,
            ...(record.info.pricing ? { pricing: record.info.pricing } : {}),
            capabilities: resolvedCapabilities(record.info),
          }
        },
      },
      {
        maxSteps: platform?.maxSteps ?? deps.settings().maxSteps,
        maxStepsCeiling: platform?.maxStepsCeiling ?? deps.settings().maxStepsCeiling,
        maxTokensCeiling: platform?.maxTokensCeiling ?? deps.settings().maxTokensCeiling,
        ...defaults,
      },
    )
    const failures = resolution?.failures ?? new Map<string, FieldError>()
    if ("errors" in result || subagentErrors.length) {
      const errors = [...("errors" in result ? result.errors : []), ...subagentErrors].map((error) => {
        const failure = failures.get(error.path.join("."))
        return failure ? { path: error.path, message: failure.message } : error
      })
      const present = new Set(errors.map((error) => error.path.join(".")))
      for (const [key, failure] of failures) if (!present.has(key)) errors.push(failure)
      return { errors }
    }
    if (failures.size) return { errors: [...failures.values()] }
    if (options.model === undefined && spec.provider === undefined)
      return { errors: [{ path: ["provider"], message: "Select a model provider" }] }
    const platformGuardrailIDs = overrides.platformGuardrails ?? deps.settings().guardrails
    const guardrailIDs = overrides.guardrails ?? [...platformGuardrailIDs, ...spec.guardrails]
    const guardrailEntries: { item: Registry.Of<"guardrail">; version: number }[] = []
    const seenGuardrails = new Set<string>()
    const addGuardrail = (id: string) => {
      if (seenGuardrails.has(id)) return
      const item = resolveItem(id)
      if (item?.kind !== "guardrail") return
      seenGuardrails.add(id)
      guardrailEntries.push({ item, version: overrides.versions?.get(id) ?? itemVersions.get(id) ?? 1 })
    }
    guardrailIDs.forEach(addGuardrail)
    const guards = guardrailEntries.map(({ item, version }) => compileGuardrail(item, version))
    const policy = overrides.completion ?? spec.completion
    const judgeErrors = Completion.errors(policy, spec, judgeProviders())
    if (judgeErrors.length) return { errors: judgeErrors }
    const completion = Completion.compile(policy, spec, judgeProviders())
    const parts = pinned
      ? partPins(
          spec,
          resolveItem,
          overrides.versions,
          overrides.agentVersion,
          overrides.ceiling?.id ?? deps.ceilingID(),
          guardrailIDs,
        )
      : [
          ...resolvedPartPins(spec, resolution?.pins ?? [], overrides.agentVersion),
          ...guardrailPins(guardrailIDs, resolveItem, overrides.versions),
        ]
    const warnings = [...result.warnings, ...(resolution?.warnings ?? [])]
    const choice = spec.providerSwitch
    const openui = spec.openui
      ? {
          prompt: `${result.agent.prompt.trim() ? result.agent.prompt : Prompts.DEFAULT_SYSTEM}\n\n${OpenUI.PROMPT}`,
          presentAnswer: OpenUI.present,
        }
      : {}
    return {
      agent: {
        ...result.agent,
        ...openui,
        ...(guards.length ? { guards } : {}),
        ...(completion ? { completion } : {}),
        ...(parts.length ? { parts } : {}),
        ...(choice
          ? {
              approvedSwitch: {
                alternatives: overrides.alternatives ?? ProviderSwitch.alternatives(choice, switchApprovals()),
              },
            }
          : {}),
      },
      sources: result.sources,
      warnings,
      ceilingSource,
    }
  }

  /** How each referenced toolbox's auth schemes resolve for this agent. */
  function authModesOf(spec: AgentSpecContract.Info) {
    const authModes = new Map<string, Record<string, AgentSpecContract.AuthMode>>()
    for (const ref of spec.tools) {
      if (!("toolbox" in ref) || !ref.auth) continue
      authModes.set(ref.toolbox, { ...(authModes.get(ref.toolbox) ?? {}), ...ref.auth })
    }
    return authModes
  }

  function switchApprovals(): ProviderSwitch.Approvals {
    return {
      platform: deps.settings().providerSwitch,
      profiles: deps.settings().modelProfiles,
      provider: (id) => (providerKeys.has(id) ? providerRecords.get(id)?.info : undefined),
    }
  }

  function approvedModel(profileID: string, models: readonly ModelChoice.Fallback[]) {
    const profile = deps.settings().modelProfiles.find((entry) => entry.id === profileID)
    if (!profile) return false
    const approved = [profile, ...profile.fallbacks]
    return models.every((used) =>
      approved.some((entry) => entry.provider === used.provider && entry.model === used.model),
    )
  }

  async function factsOf(run: Agent.RouteFacts): Promise<Routing.Facts> {
    const user = run.userID === undefined ? undefined : await options.activeUser?.(run.userID)
    return { role: user?.role, region: user?.region, origin: run.origin?.kind, inputs: run.inputs }
  }

  /** Attaches a compiled table to an agent. The engine calls it once per run, before anything is stored. */
  function routedAgent<T extends Agent.Info>(agent: T, table: Routing.Table): T {
    const route = async (base: Agent.Info, run: Agent.RouteFacts) =>
      Routing.select(base, table, await factsOf(run), approvedModel)
    routingTables.set(route, table)
    return { ...agent, route }
  }

  /** An agent's spec with one choice applied: its blocks after the agent's own, and the profile's models. */
  function variantSpec(
    spec: AgentSpecContract.Info,
    choice: AgentSpecContract.RoutingChoice,
    model?: ReleaseContract.Model,
  ): AgentSpecContract.Info {
    const held = new Set(spec.prompts.map((ref) => JSON.stringify(ref)))
    return {
      ...spec,
      prompts: [...spec.prompts, ...choice.prompts.filter((ref) => !held.has(JSON.stringify(ref)))],
      ...(model?.provider
        ? { provider: model.provider, model: model.model ?? undefined, fallbacks: model.fallbacks }
        : {}),
    }
  }

  /** The models a choice's profile approves now, as a release records them. */
  function profileModel(profileID: string): ReleaseContract.Model | undefined {
    const profile = deps.settings().modelProfiles.find((entry) => entry.id === profileID)
    if (!profile) return undefined
    const kind = providerRecords.get(profile.provider)?.info.kind ?? "openai"
    return { provider: profile.provider, kind, model: profile.model, fallbacks: profile.fallbacks }
  }

  /** Every routing choice of a spec with its path, rules first and the default last. */
  function choicesOf(routing: AgentSpecContract.Routing) {
    return [
      ...routing.rules.map((choice, index) => ({ choice, at: ["routing", "rules", index] as (string | number)[] })),
      { choice: routing.default, at: ["routing", "default"] as (string | number)[] },
    ]
  }

  /**
   * Compiles an agent and, when it routes, every choice it can make, so an unknown block or profile is found before
   * anything runs.
   */
  function compile(
    spec: AgentSpecContract.Info,
    candidate?: AgentSpecContract.Info,
    overrides: CompileOverrides = {},
  ): ReturnType<typeof compileOne> {
    const base = compileOne(spec, candidate, overrides)
    if ("errors" in base || !spec.routing) return base
    const errors: FieldError[] = []
    const warnings = [...base.warnings]
    const choices = choicesOf(spec.routing).map(({ choice, at }): Routing.Choice => {
      const model = choice.profile === undefined ? undefined : profileModel(choice.profile)
      const empty = { prompt: base.agent.prompt, profile: choice.profile }
      if (choice.profile !== undefined && !model) {
        errors.push({ path: [...at, "profile"], message: `Unknown model profile '${choice.profile}'` })
        return empty
      }
      const built = compileOne(variantSpec(spec, choice, model), candidate, overrides)
      if ("errors" in built) {
        errors.push(
          ...built.errors.map((error) => ({
            path:
              error.path[0] === "prompts"
                ? [...at, "prompts", Math.max(0, Number(error.path[1] ?? 0) - spec.prompts.length)]
                : [...at, "profile"],
            message: error.message,
          })),
        )
        return empty
      }
      warnings.push(...built.warnings.filter((warning) => !warnings.some((seen) => seen.message === warning.message)))
      return {
        ...(choice.profile === undefined ? {} : { profile: choice.profile }),
        prompt: built.agent.prompt,
        ...(built.agent.parts ? { parts: built.agent.parts } : {}),
        ...(model
          ? { model: { provider: built.agent.provider!, model: built.agent.model, fallbacks: built.agent.fallbacks } }
          : {}),
      }
    })
    if (errors.length) return { errors }
    const table: Routing.Table = {
      revision: Hash.sha256(spec.routing),
      rules: spec.routing.rules.map((rule, index) => ({ ...choices[index]!, id: rule.id, when: rule.when })),
      default: choices.at(-1)!,
    }
    return { ...base, warnings, agent: routedAgent(base.agent, table) }
  }

  return {
    compile,
    compileOne,
    authModesOf,
    dependentFailure,
    subagentRefKey,
    resolveSubagentRef,
    judgeProviders,
    switchApprovals,
    approvedModel,
    factsOf,
    routedAgent,
    routingTables,
    variantSpec,
    profileModel,
    choicesOf,
  }
}
