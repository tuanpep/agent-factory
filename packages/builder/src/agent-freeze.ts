export * as AgentFreeze from "./agent-freeze"

import type { Agent } from "@xone/agent/agent"
import { AgentSpec } from "@xone/agent/agent-spec"
import { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import type { Auth } from "@xone/contracts/auth"
import type { Knowledge } from "@xone/contracts/knowledge"
import { Provider } from "@xone/contracts/provider"
import { Registry } from "@xone/contracts/registry"
import { Release as ReleaseContract } from "@xone/contracts/release"
import type { Run } from "@xone/contracts/run"
import type { Settings } from "@xone/contracts/settings"
import type { Toolbox } from "@xone/contracts/toolbox"

import type { AgentCompiler } from "./agent-compiler"
import type { AgentParts } from "./agent-parts"
import type { Builder } from "./builder"
import { Completion } from "./completion"
import { Definitions } from "./domains/definitions"
import { subagentRefID, type ReleasedAgent } from "./domains/shared"
import { Hash } from "./hash"
import type { Processing } from "./processing"
import { ProviderSwitch } from "./provider-switch"
import { Release } from "./release"
import { Routing } from "./routing"
import type { Toolboxes } from "./toolboxes"

type FieldError = AgentSpecContract.FieldError
type ToolboxDomain = Awaited<ReturnType<typeof Toolboxes.create>>

/** What a release is resolved from when a version is published, and what it is rebuilt from when it runs. */
export interface Input {
  definitions: Awaited<ReturnType<typeof Definitions.agents>>
  parts: ReturnType<typeof AgentParts.create>
  compiler: ReturnType<typeof AgentCompiler.create>
  items: ReadonlyMap<string, Registry.Item>
  itemHistory: AgentParts.Input["itemHistory"]
  itemVersions: ReadonlyMap<string, number>
  settings: () => Settings.Info
  ceilingID: () => string | null
  providers: ReadonlyMap<string, { info: Provider.Info }>
  /** Which model services may be picked, and where they were stated to process data. */
  processing: Pick<Processing.Service, "offered" | "location">
  knowledgeBase: (id: string) => Knowledge.Info | undefined
  canReadKnowledge: (base: Knowledge.Info, actor?: Auth.Actor) => boolean
  toolboxHeads: ToolboxDomain["toolboxHeads"]
  canReadHead: ToolboxDomain["canReadHead"]
  versionsOf: ToolboxDomain["versionsOf"]
}

export function create(deps: Input) {
  const { items, itemHistory, itemVersions, toolboxHeads, canReadHead, versionsOf } = deps
  const { specs } = deps.definitions
  const { resolveSpecParts, resolvePart, versionItem, ceiling } = deps.parts
  const { compile, compileOne, switchApprovals, resolveSubagentRef, variantSpec, profileModel } = deps.compiler
  const { choicesOf, routedAgent, judgeProviders } = deps.compiler
  const subagentRefKey = deps.compiler.subagentRefKey
  const providerRecords = deps.providers
  const knowledgeCanRead = deps.canReadKnowledge
  const { versionRecordOfAgent, agentWithCurrentName } = Definitions.queries(deps.definitions)

  /**
   * Resolves everything a saved spec would run with into one manifest node. Refuses a missing dependency, a delegation
   * cycle and a resource the publisher may not read.
   */
  function resolveNode(
    spec: AgentSpecContract.Info,
    context: { actor?: Auth.Actor; path?: readonly string[]; partVersions?: ReadonlyMap<string, number> } = {},
  ): { node: ReleaseContract.Node } | { errors: FieldError[] } {
    const path = [...(context.path ?? []), spec.id]
    const errors: FieldError[] = []
    const subagents: ReleaseContract.Node["subagents"] = []
    spec.subagents.forEach((ref, index) => {
      const at = ["subagents", index]
      const id = subagentRefID(ref)
      const cycle = (ids: readonly string[]) => {
        const repeated = ids.find((entry) => path.includes(entry))
        if (repeated === undefined) return false
        const name = specs.get(repeated)?.name ?? repeated
        errors.push({ path: at, message: `Delegation cycle: '${name}' would delegate back to itself` })
        return true
      }
      if (cycle([id])) return
      const target = resolveSubagentRef(ref)
      if ("error" in target) return errors.push({ path: at, message: target.error })
      const frozen = versionRecordOfAgent(id, target.version)?.release?.manifest.agent
      if (frozen) {
        if (!cycle(Release.nodes(frozen).map((node) => node.agentID)))
          subagents.push({ ref: subagentRefKey(ref), node: { ...frozen, version: target.version } })
        return
      }
      const child = resolveNode(target.spec, { ...(context.actor ? { actor: context.actor } : {}), path })
      if ("errors" in child)
        return errors.push(
          ...child.errors.map((error) => ({ path: at, message: `'${target.spec.name}': ${error.message}` })),
        )
      subagents.push({ ref: subagentRefKey(ref), node: { ...child.node, version: target.version } })
    })
    if (errors.length) return { errors }

    const unapproved = ProviderSwitch.errors(spec, switchApprovals())
    if (unapproved.length) return { errors: unapproved }
    const unlocated = [spec.provider, ...spec.fallbacks.map((fallback) => fallback.provider)].flatMap((id, index) => {
      const info = id === undefined ? undefined : providerRecords.get(id)?.info
      if (!info || deps.processing.offered(Provider.endpoint(info))) return []
      return [
        {
          path: index === 0 ? ["provider"] : ["fallbacks", index - 1, "provider"],
          message: `Model provider '${info.name}' is not approved for processing`,
        },
      ]
    })
    if (unlocated.length) return { errors: unlocated }
    const compiled = compile(spec, undefined, { partVersions: context.partVersions })
    if ("errors" in compiled) return compiled
    const resolution = resolveSpecParts(spec, context.partVersions)
    const part = (resolved: AgentParts.ResolvedPart): ReleaseContract.Part => ({
      kind: resolved.kind,
      id: resolved.id,
      version: resolved.version,
      hash: resolved.hash,
      name: resolved.name,
      description: resolved.item.description,
    })
    const listed = new Set([...spec.prompts, ...spec.skills, ...spec.policies].map((ref) => AgentSpec.partID(ref)))
    const ceilingPart = resolution.pins.find((entry) => entry.id === deps.ceilingID())

    const guardrails: ReleaseContract.Guardrail[] = []
    for (const id of new Set([...deps.settings().guardrails, ...spec.guardrails])) {
      const at = spec.guardrails.indexOf(id)
      const fail = (message: string) => errors.push({ path: at < 0 ? ["guardrails"] : ["guardrails", at], message })
      const item = items.get(id)
      if (item?.kind !== "guardrail") {
        fail(item ? `'${item.name}' is a ${item.kind}, not a guardrail` : `Unknown guardrail '${id}'`)
        continue
      }
      const version = context.partVersions?.get(id) ?? itemVersions.get(id)
      const record = version === undefined ? undefined : itemHistory.get(id)?.get(version)
      const parsed = record && versionItem("guardrail", id, record.spec, item)
      if (!record || parsed?.kind !== "guardrail") {
        fail(`The guardrail '${item.name}' has no published version`)
        continue
      }
      const model =
        parsed.spec.type === "classifier"
          ? (parsed.spec.model ?? providerRecords.get(parsed.spec.provider)?.info.models[0])
          : undefined
      guardrails.push({
        id,
        version: record.version,
        hash: record.hash,
        name: item.name,
        ...(model === undefined ? {} : { model }),
      })
    }

    const knowledgeBases = (spec.knowledgeBases ?? []).flatMap((id, index) => {
      const base = deps.knowledgeBase(id)
      if (base && knowledgeCanRead(base, context.actor)) return [{ id, description: base.description }]
      errors.push({ path: ["knowledgeBases", index], message: `Unknown knowledge base '${id}'` })
      return []
    })
    spec.tools.forEach((ref, index) => {
      const head = "toolbox" in ref ? toolboxHeads.get(ref.toolbox) : undefined
      if (head && context.actor && !canReadHead(head, context.actor))
        errors.push({ path: ["tools", index], message: `Unknown toolbox '${head.id}'` })
    })
    if (errors.length) return { errors }

    const routed = spec.routing
      ? choicesOf(spec.routing).map(({ choice }): ReleaseContract.Choice => {
          const model = choice.profile === undefined ? undefined : profileModel(choice.profile)
          const pins = resolveSpecParts(variantSpec(spec, choice), context.partVersions).pins
          const added = new Set(choice.prompts.map((ref) => AgentSpec.partID(ref)))
          return {
            prompts: pins.filter((entry) => added.has(entry.id) && !listed.has(entry.id)).map(part),
            ...(choice.profile === undefined ? {} : { profile: choice.profile }),
            ...(model ? { model } : {}),
          }
        })
      : undefined

    const provider = spec.provider === undefined ? undefined : providerRecords.get(spec.provider)?.info
    const location = provider && deps.processing.location(Provider.endpoint(provider))
    return {
      node: {
        agentID: spec.id,
        hash: Hash.agent(spec),
        model: {
          provider: spec.provider ?? null,
          ...(provider ? { kind: provider.kind ?? "openai" } : {}),
          ...(location === undefined ? {} : { location }),
          model: spec.provider === undefined ? null : (spec.model ?? provider?.models[0] ?? null),
          fallbacks: spec.fallbacks.map((fallback) => ({ provider: fallback.provider, model: fallback.model })),
          ...(spec.providerSwitch
            ? { alternatives: ProviderSwitch.alternatives(spec.providerSwitch, switchApprovals()) }
            : {}),
        },
        parts: resolution.pins.filter((entry) => listed.has(entry.id)).map(part),
        guardrails,
        tools: toolPinsOf(compiled.agent),
        knowledgeBases,
        platform: platformNow(ceilingPart ? part(ceilingPart) : null),
        subagents,
        ...(spec.transforms?.length ? { transforms: spec.transforms } : {}),
        ...(spec.completion ? { completion: Completion.pin(spec.completion, spec, judgeProviders()) } : {}),
        ...(spec.routing && routed
          ? {
              routing: {
                rules: spec.routing.rules.map((rule, index) => ({ ...routed[index]!, id: rule.id, when: rule.when })),
                default: routed.at(-1)!,
              },
            }
          : {}),
      },
    }
  }

  function platformNow(ceilingPart: ReleaseContract.Part | null): ReleaseContract.Platform {
    const settings = deps.settings()
    return structuredClone({
      ceiling: ceilingPart,
      permission: settings.permission,
      maxSteps: settings.maxSteps,
      maxStepsCeiling: settings.maxStepsCeiling,
      maxTokens: settings.maxTokens,
      maxTokensCeiling: settings.maxTokensCeiling,
      compaction: settings.compaction,
      toolOutputMaxChars: settings.toolOutputMaxChars,
      repeatLimit: settings.repeatLimit,
    })
  }

  function toolPinsOf(agent: Agent.Info): Toolbox.ToolPin[] {
    return [...agent.tools, ...(agent.deferred ?? [])]
      .flatMap((tool) => (tool.pin ? [tool.pin] : []))
      .toSorted((a, b) => `${a.sourceID}:${a.toolName}`.localeCompare(`${b.sourceID}:${b.toolName}`))
  }

  /**
   * What a release can hold a tool to. A native tool is this server's own code, so its wording follows the build that
   * is running, like the engine's prompts: only its presence is compared.
   */
  function externalPins(pins: readonly Toolbox.ToolPin[]) {
    return pins.map((pin) => {
      const native =
        pin.toolboxID !== undefined &&
        versionsOf(pin.toolboxID).find((entry) => entry.version === pin.toolboxVersion)?.spec.sources[0]?.type ===
          "native"
      return native ? { ...pin, definitionHash: "" } : pin
    })
  }

  /**
   * Builds the agent a manifest node describes, with its delegation targets, from immutable versions only. Today's
   * platform restrictions can narrow it and never loosen it.
   */
  function compileNode(
    node: ReleaseContract.Node,
    spec: AgentSpecContract.Info,
    run: {
      agentVersion?: number
      /** A run already accepted: the parts it recorded, and its delegation targets. Unset admits a new run. */
      accepted?: { parts: readonly Run.PartPin[]; dependencies: readonly Run.Dependency[] }
    } = {},
  ): { errors: FieldError[] } | Builder.CompiledInfo {
    const fail = (path: (string | number)[], message: string) => ({ errors: [{ path, message }] })
    if (Hash.agent(spec) !== node.hash) return fail(["hash"], `Agent '${spec.name}' no longer matches its release`)
    const overrideItems = new Map<string, Registry.Item>()
    const versions = new Map<string, number>()
    const load = (
      kind: AgentParts.PartKind | "guardrail",
      entry: { id: string; version: number; hash: string; name: string; description?: string },
      intoItems = overrideItems,
      intoVersions = versions,
    ): FieldError | undefined => {
      const record = itemHistory.get(entry.id)?.get(entry.version)
      const live = items.get(entry.id)
      const item =
        record?.hash === entry.hash
          ? versionItem(kind, entry.id, record.spec, {
              ...live,
              name: entry.name,
              description: entry.description ?? live?.description ?? "",
            } as Registry.Item)
          : undefined
      if (!item)
        return { path: ["release"], message: `The ${kind} '${entry.name}' version ${entry.version} is unavailable` }
      intoItems.set(entry.id, item)
      intoVersions.set(entry.id, entry.version)
      return undefined
    }
    for (const part of [...node.parts, ...(node.platform.ceiling ? [node.platform.ceiling] : [])]) {
      const error = load(part.kind, part)
      if (error) return { errors: [error] }
    }
    // Platform guardrails only add: today's for a new run, the recorded ones for a run already accepted.
    const frozen = new Set(node.guardrails.map((guardrail) => guardrail.id))
    const added = run.accepted
      ? run.accepted.parts.filter((pin) => pin.kind === "guardrail" && !frozen.has(pin.id))
      : deps.settings().guardrails.flatMap((id): Run.PartPin[] => {
          const version = itemVersions.get(id)
          const hash = version === undefined ? undefined : itemHistory.get(id)?.get(version)?.hash
          return frozen.has(id) || version === undefined || hash === undefined
            ? []
            : [{ kind: "guardrail", id, version, hash }]
        })
    const guardrails = [
      ...node.guardrails,
      ...added.map((pin) => ({ ...pin, name: items.get(pin.id)?.name ?? pin.id, model: undefined })),
    ]
    for (const guardrail of guardrails) {
      const error = load("guardrail", guardrail)
      if (error) return { errors: [error] }
      const item = overrideItems.get(guardrail.id)
      if (item?.kind === "guardrail" && item.spec.type === "classifier" && guardrail.model !== undefined)
        overrideItems.set(guardrail.id, { ...item, spec: { ...item.spec, model: guardrail.model } })
    }

    const subagentTargets = new Map<string, { spec: AgentSpecContract.Info; version: number }>()
    const children: { node: ReleaseContract.Node; spec: AgentSpecContract.Info; version: number }[] = []
    for (const entry of node.subagents) {
      const version = entry.node.version!
      const record = versionRecordOfAgent(entry.node.agentID, version)
      if (!record) return fail(["subagents"], `Subagent version ${version} is unavailable`)
      subagentTargets.set(entry.ref, { spec: record.spec, version })
      children.push({ node: entry.node, spec: record.spec, version })
    }

    const ceilingItem = node.platform.ceiling && overrideItems.get(node.platform.ceiling.id)
    const compileOverrides: AgentCompiler.CompileOverrides = {
      items: overrideItems,
      versions,
      ...(ceilingItem ? { ceiling: ceilingItem } : {}),
      platform: node.platform,
      guardrails: guardrails.map((guardrail) => guardrail.id),
      knowledge: new Map(node.knowledgeBases.map((base) => [base.id, base.description])),
      ...(node.completion ? { completion: node.completion } : {}),
      toolboxBuilds: new Map(
        node.tools.flatMap((pin) =>
          pin.toolboxID && pin.toolboxVersion !== undefined ? [[pin.toolboxID, pin.toolboxVersion] as const] : [],
        ),
      ),
      subagentTargets,
      ...(node.model.alternatives ? { alternatives: node.model.alternatives } : {}),
    }
    const result = compileOne(spec, undefined, compileOverrides)
    if ("errors" in result) return result
    if (Hash.sha256(externalPins(toolPinsOf(result.agent))) !== Hash.sha256(externalPins(node.tools)))
      return fail(["tools"], `The tool definitions of agent '${spec.name}' changed since it was published`)

    const settings = Release.changed(node.platform.permission, deps.settings().permission)
    // The ceiling a new run is admitted under, where someone has published or chosen another since.
    const ceilingID = deps.ceilingID()
    const resolved =
      run.accepted || !ceilingID ? undefined : resolvePart(ceilingID, "policy", { label: Registry.DEFAULT_LABEL })
    const current =
      resolved?.kind === "ok" &&
      (resolved.part.id !== node.platform.ceiling?.id || resolved.part.hash !== node.platform.ceiling.hash)
        ? ceiling(resolved.part.item)
        : undefined
    const sessionPolicies = (run.accepted?.parts ?? []).flatMap((pin) => {
      if (pin.kind !== "policy" || versions.get(pin.id) === pin.version) return []
      const policy = Registry.PolicySpec.safeParse(itemHistory.get(pin.id)?.get(pin.version)?.spec)
      return policy.success ? [AgentSpec.normalizeRules(policy.data.rules)] : []
    })
    const permission = [
      AgentSpec.normalizeRules(settings),
      ...(current ? [current.policy] : []),
      ...sessionPolicies,
    ].reduce((rules, cap) => Release.narrow(rules, cap), result.agent.permission ?? {})
    const noRemember = [...new Set([...(result.agent.noRemember ?? []), ...(current?.noRemember ?? [])])]

    const bound: Agent.Info[] = []
    for (const child of children) {
      const dependency = run.accepted?.dependencies.find(
        (entry) => entry.agentID === child.node.agentID && entry.version === child.version,
      )
      const built = compileNode(child.node, child.spec, {
        agentVersion: child.version,
        ...(run.accepted
          ? { accepted: { parts: dependency?.parts ?? [], dependencies: run.accepted.dependencies } }
          : {}),
      })
      if ("errors" in built) return built
      bound.push({
        ...agentWithCurrentName(child.node.agentID, built.agent),
        target: { kind: "version", version: child.version, hash: child.node.hash },
      })
    }

    const labels = new Map(
      [...AgentSpecContract.promptRefs(spec), ...spec.skills, ...spec.policies].map((ref) => [
        AgentSpec.partID(ref),
        typeof ref === "string" ? Registry.DEFAULT_LABEL : "label" in ref ? ref.label : undefined,
      ]),
    )
    const pin = (kind: Run.PartPin["kind"], entry: { id: string; version: number; hash: string }): Run.PartPin => {
      const label = kind === "guardrail" ? undefined : labels.get(entry.id)
      return { kind, id: entry.id, version: entry.version, ...(label ? { label } : {}), hash: entry.hash }
    }
    const partsWith = (added: readonly ReleaseContract.Part[]) => [
      ...(run.agentVersion === undefined
        ? []
        : [{ kind: "agent" as const, id: spec.id, version: run.agentVersion, hash: node.hash }]),
      ...[...node.parts, ...added].map((part) => pin(part.kind, part)),
      ...(node.platform.ceiling && !node.parts.some((part) => part.id === node.platform.ceiling?.id)
        ? [pin("policy", node.platform.ceiling)]
        : []),
      ...guardrails.map((guardrail) => pin("guardrail", guardrail)),
    ]
    const parts = partsWith([])
    const choices: Routing.Choice[] = []
    if (spec.routing && node.routing) {
      const frozenChoices = [...node.routing.rules, node.routing.default]
      for (const [index, { choice }] of choicesOf(spec.routing).entries()) {
        const held = frozenChoices[index]!
        const items = new Map(overrideItems)
        const chosen = new Map(versions)
        for (const part of held.prompts) {
          const error = load("prompt", part, items, chosen)
          if (error) return { errors: [error] }
        }
        const built = compileOne(variantSpec(spec, choice, held.model), undefined, {
          ...compileOverrides,
          items,
          versions: chosen,
        })
        if ("errors" in built) return built
        choices.push({
          ...(held.profile === undefined ? {} : { profile: held.profile }),
          prompt: built.agent.prompt,
          parts: partsWith(held.prompts),
          ...(held.model?.provider
            ? {
                model: {
                  provider: held.model.provider,
                  model: held.model.model ?? undefined,
                  fallbacks: held.model.fallbacks,
                },
              }
            : {}),
        })
      }
    }
    const { maxTokens, compaction, toolOutputMaxChars, repeatLimit } = node.platform
    const budget = result.agent.budget
    const agent: ReleasedAgent = {
      ...result.agent,
      maxSteps: Math.min(result.agent.maxSteps, deps.settings().maxStepsCeiling),
      ...(budget?.maxTokens === undefined
        ? {}
        : { budget: { ...budget, maxTokens: Math.min(budget.maxTokens, deps.settings().maxTokensCeiling) } }),
      ...(node.model.provider ? { provider: node.model.provider, model: node.model.model ?? undefined } : {}),
      permission,
      ...(noRemember.length ? { noRemember } : {}),
      ...(parts.length ? { parts } : {}),
      ...(bound.length ? { children: bound } : {}),
      release: { maxTokens, compaction, toolOutputMaxChars, repeatLimit },
    }
    if (!node.routing) return { ...result, agent }
    const table: Routing.Table = {
      revision: Hash.sha256(spec.routing),
      rules: node.routing.rules.map((rule, index) => ({ ...choices[index]!, id: rule.id, when: rule.when })),
      default: choices.at(-1)!,
    }
    return { ...result, agent: routedAgent(agent, table) }
  }

  /** A release's node with some registry versions swapped, for testing them against it. */
  function withPartVersions(node: ReleaseContract.Node, versions: ReadonlyMap<string, number>): ReleaseContract.Node {
    const swap = (part: ReleaseContract.Part): ReleaseContract.Part => {
      const version = versions.get(part.id)
      const record = version === undefined ? undefined : itemHistory.get(part.id)?.get(version)
      return record ? { ...part, version: record.version, hash: record.hash } : part
    }
    const swapChoice = <T extends ReleaseContract.Choice>(choice: T): T => ({
      ...choice,
      prompts: choice.prompts.map(swap),
    })
    return {
      ...node,
      ...(node.routing
        ? { routing: { rules: node.routing.rules.map(swapChoice), default: swapChoice(node.routing.default) } }
        : {}),
      parts: node.parts.map(swap),
      platform: { ...node.platform, ceiling: node.platform.ceiling && swap(node.platform.ceiling) },
    }
  }

  /** The release a publish of this spec would store, checked to run. Nothing is stored. */
  function freeze(
    spec: AgentSpecContract.Info,
    actor?: Auth.Actor,
  ): { release: Pick<ReleaseContract.Info, "digest" | "manifest"> } | { errors: FieldError[] } {
    const resolved = resolveNode(spec, actor ? { actor } : {})
    if ("errors" in resolved) return resolved
    const manifest = ReleaseContract.Manifest.parse({ compiler: ReleaseContract.COMPILER, agent: resolved.node })
    const built = compileNode(manifest.agent, spec)
    if ("errors" in built) return built
    return { release: { digest: Release.digest(manifest), manifest } }
  }

  return { resolveNode, compileNode, withPartVersions, freeze }
}
