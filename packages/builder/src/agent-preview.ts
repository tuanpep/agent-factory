export * as AgentPreviews from "./agent-preview"

import type { Agent } from "@xone/agent/agent"
import { Compaction } from "@xone/agent/compaction"
import { Engine } from "@xone/agent/engine"
import type { Host } from "@xone/agent/host"
import type { Model } from "@xone/agent/model"
import { ModelCapabilities } from "@xone/agent/model/capabilities"
import { Output } from "@xone/agent/output"
import { PermissionPolicy } from "@xone/agent/permission/policy"
import { Prompts } from "@xone/agent/prompts"
import { Tool } from "@xone/agent/tool"
import { ToolSearch } from "@xone/agent/tool/search"
import { TaskTool } from "@xone/agent/tool/task"
import type { AgentPreview } from "@xone/contracts/agent-preview"
import type { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import type { Auth } from "@xone/contracts/auth"
import type { Knowledge } from "@xone/contracts/knowledge"
import type { Permission } from "@xone/contracts/permission"
import type { Registry } from "@xone/contracts/registry"
import type { Settings } from "@xone/contracts/settings"
import type { Toolbox } from "@xone/contracts/toolbox"

import { Access } from "./access"
import type { AgentStore } from "./agent-store"
import type { Builder } from "./builder"
import type { Connections } from "./connections"
import type { Definitions } from "./domains/definitions"
import { Hash } from "./hash"
import type { Providers } from "./providers"
import { Routing } from "./routing"
import type { Secrets } from "./secrets"
import type { ToolboxStore } from "./toolbox-store"
import type { Toolboxes } from "./toolboxes"

type FieldError = AgentSpecContract.FieldError
type RoutingPreview = Builder.RoutingPreview

/** Everything the run preview needs from the Builder. */
export interface Input {
  definitions: Pick<Awaited<ReturnType<typeof Definitions.agents>>, "specs" | "specRevisions">
  settings: () => Settings.Info
  /** The model the app injected instead of the configured providers. */
  model?: Builder.Options["model"]
  engine: () => Pick<Host.Info["engine"], "modelFor" | "toolNames" | "store">
  items: ReadonlyMap<string, Registry.Item>
  providers: Awaited<ReturnType<typeof Providers.create>>["records"]
  providerKeys: ReadonlyMap<string, string>
  secrets: Pick<Secrets.Scoped, "has">
  envFallback: (ownerID: string | null, envFallback: boolean) => boolean
  toolboxHeads: ReadonlyMap<string, ToolboxStore.HeadRecord>
  versionsOf: (toolboxID: string) => ToolboxStore.VersionRecord[]
  canReadHead: (head: ToolboxStore.HeadRecord, actor: Auth.Actor) => boolean
  /** Why a person may not run a draft with these tools. */
  draftRefusal: (pins: readonly Toolbox.ToolPin[], actor: Auth.Actor) => string | undefined
  pickConnection: Awaited<ReturnType<typeof Connections.create>>["pickConnection"]
  connectionState: Awaited<ReturnType<typeof Connections.create>>["connectionState"]
  refreshConnections: () => Promise<void>
  knowledgeBase: (id: string) => Knowledge.Info | undefined
  canReadKnowledge: (base: Knowledge.Info, actor: Auth.Actor) => boolean
  versionRecordOfAgent: (agentID: string, version: number) => AgentStore.VersionRecord | undefined
  draftErrors: (agentID: string) => FieldError[]
  authModesOf: (spec: AgentSpecContract.Info) => Map<string, Record<string, AgentSpecContract.AuthMode>>
  requireRunRights: (
    spec: AgentSpecContract.Info,
    person: { transport: "api"; actor: Auth.Actor },
    draft: boolean,
  ) => void
  selectAgent: (
    agentID: string,
    selector: "draft",
    expectedDraftRevision: number | undefined,
  ) => Promise<Agent.Info | undefined>
  routingTables: WeakMap<NonNullable<Agent.Info["route"]>, Routing.Table>
  factsOf: (run: Agent.RouteFacts) => Promise<Routing.Facts>
  approvedModel: Parameters<typeof Routing.select>[3]
}

/** See `Builder.Info.agents.preview`. */
export function create(deps: Input) {
  const { items, providerKeys, secrets, toolboxHeads, versionsOf, canReadHead } = deps
  const { pickConnection, connectionState, refreshConnections, versionRecordOfAgent, draftErrors } = deps
  const { authModesOf, requireRunRights, selectAgent, routingTables, factsOf, approvedModel } = deps
  const { specs, specRevisions } = deps.definitions

  async function previewAgent(
    id: string,
    actor: Auth.Actor,
    expectedDraftRevision: number | undefined,
    routing: RoutingPreview = {},
  ): Promise<AgentPreview.Info | undefined> {
    const spec = specs.get(id)
    if (!spec) return undefined
    requireRunRights(spec, { transport: "api", actor }, true)
    const revision = specRevisions.get(id) ?? 1
    const selected = await selectAgent(id, "draft", expectedDraftRevision)
    // Routed exactly as a run would be; a region or role asked for stands in for the person's own.
    const routeAs = async (owner: Agent.Info, inputs?: Record<string, unknown>) => {
      const table = owner.route && routingTables.get(owner.route)
      if (!table) return owner
      const facts = await factsOf({ userID: actor.id, origin: routing.origin, inputs })
      return Routing.select(
        owner,
        table,
        { ...facts, region: routing.region ?? facts.region, role: routing.role ?? facts.role },
        approvedModel,
      )
    }
    const refused: AgentPreview.Problem[] = []
    const agent =
      selected &&
      (await routeAs(selected, routing.inputs).catch((cause: unknown) => {
        if (!(cause instanceof Engine.ConflictError)) throw cause
        refused.push({ path: ["routing"], message: cause.message })
        return undefined
      }))
    const denied = agent && deps.draftRefusal(Engine.toolPins(agent), actor)
    if (denied !== undefined) refused.push({ path: ["tools"], message: denied })
    const hiddenToolbox = (toolboxID: string) => {
      const head = toolboxHeads.get(toolboxID)
      return head !== undefined && !canReadHead(head, actor)
    }
    const hidden = new Set<AgentPreview.Info["hidden"][number]>()
    if (spec.tools.some((ref) => "toolbox" in ref && hiddenToolbox(ref.toolbox))) hidden.add("tools")
    if (
      (spec.knowledgeBases ?? []).some((baseID) => {
        const base = deps.knowledgeBase(baseID)
        return base !== undefined && !deps.canReadKnowledge(base, actor)
      })
    )
      hidden.add("knowledge")
    const finish = (preview: Omit<AgentPreview.Info, "fingerprint" | "hidden">): AgentPreview.Info => {
      const body = { ...preview, hidden: [...hidden].toSorted() }
      return { ...body, fingerprint: Hash.sha256(body) }
    }

    if (!agent || refused.length) {
      if (expectedDraftRevision !== undefined && expectedDraftRevision !== revision)
        throw new Engine.StaleDraftError(expectedDraftRevision, revision)
      return finish({
        agentID: id,
        revision,
        state: "blocked",
        problems: refused.length ? refused : previewProblems(spec, hiddenToolbox),
        tools: [],
        builtins: [],
        parts: [],
        knowledge: [],
        children: [],
      })
    }

    // Read what the run would capture now, before anything below waits.
    const base = deps.settings()
    const model = deps.engine().modelFor(agent).id
    const builtinNames = deps
      .engine()
      .toolNames(agent)
      .filter((name) => !agent.tools.some((tool) => tool.pin?.toolboxID && tool.name === name))
    const record = agent.provider === undefined ? undefined : deps.providers.get(agent.provider)
    const parts = (agent.parts ?? []).flatMap((pin): AgentPreview.Part[] => {
      const item = items.get(pin.id)
      return pin.kind === "agent" || !item
        ? []
        : [
            {
              kind: pin.kind,
              id: pin.id,
              name: item.name,
              version: pin.version,
              ...(pin.label === undefined ? {} : { label: pin.label }),
              hash: pin.hash,
              status: "available",
            },
          ]
    })

    await refreshConnections()
    const saved = await deps.engine().store.savedRules()
    const describeKnowledge = (owner: Agent.Info) =>
      (owner.knowledgeBases ?? []).flatMap((baseID): AgentPreview.Knowledge[] => {
        const found = deps.knowledgeBase(baseID)
        if (!found) return []
        if (!deps.canReadKnowledge(found, actor)) {
          hidden.add("knowledge")
          return []
        }
        return [
          {
            id: found.id,
            name: found.name,
            updatedAt: found.updatedAt,
            status: Access.canRetrieveKnowledge(found, actor.id) ? "available" : "denied",
          },
        ]
      })
    const approvalOf = (owner: Agent.Info, rules: Permission.Ruleset, name: string, effect: Tool.Effect) =>
      owner.noRemember?.includes(name)
        ? PermissionPolicy.evaluateAll(rules, name, [], effect)
        : PermissionPolicy.evaluateSaved(rules, saved, owner.id, name, [], actor.id, effect)
    const describeTools = async (
      owner: Agent.Info,
      ownerSpec: AgentSpecContract.Info,
      rules: Permission.Ruleset,
    ): Promise<AgentPreview.Tool[]> => {
      const authModes = authModesOf(ownerSpec)
      const offered = [
        ...owner.tools.map((tool) => ({ tool, deferred: false })),
        ...(owner.deferred ?? []).map((tool) => ({ tool, deferred: true })),
      ]
      const found: AgentPreview.Tool[] = []
      for (const { tool, deferred } of offered) {
        const pin = tool.pin
        if (!pin?.toolboxID || pin.toolboxVersion === undefined) continue
        const head = toolboxHeads.get(pin.toolboxID)
        const version = versionsOf(pin.toolboxID).find(
          (entry) => entry.version === pin.toolboxVersion && entry.status === "published",
        )
        if (!head || !version || !canReadHead(head, actor)) {
          hidden.add("tools")
          continue
        }
        const requires = await requirementsOf(version, pin.toolboxID, authModes.get(pin.toolboxID), actor, owner.id)
        const effect = Tool.effectOf(tool)
        const approval = approvalOf(owner, rules, tool.name, effect)
        found.push({
          toolboxID: pin.toolboxID,
          toolboxName: head.name,
          toolboxVersion: pin.toolboxVersion,
          sourceID: pin.sourceID,
          operationID: operationIDOf(version.spec, tool),
          name: tool.name,
          definitionHash: pin.definitionHash,
          deferred,
          effect,
          ...(tool.risk === undefined ? {} : { risk: tool.risk }),
          approval,
          conditional: typeof (rules[tool.name] ?? rules["*"]) === "object",
          requires,
          status:
            approval === "deny"
              ? "denied"
              : requires.every((need) => need.state === "connected" || need.state === "set")
                ? "available"
                : "needs_setup",
        })
      }
      return found
    }

    // A child is never allowed more than the run that started it.
    const rules = PermissionPolicy.merge(base.permission, agent.permission)
    const children: AgentPreview.Child[] = []
    const seen = new Set<string>()
    const describeChildren = async (parent: Agent.Info, parentRules: Permission.Ruleset): Promise<void> => {
      for (const child of parent.children ?? []) {
        const target = child.target
        const key = `${parent.id}:${child.id}`
        if (seen.has(key) || target?.kind !== "version") continue
        seen.add(key)
        const childSpec = versionRecordOfAgent(child.id, target.version)?.spec
        if (!childSpec) continue
        const childRules = PermissionPolicy.strictest(
          parentRules,
          PermissionPolicy.merge(base.permission, child.permission),
        )
        const childModel = deps.engine().modelFor(await routeAs(child)).id
        const tools = await describeTools(child, childSpec, childRules)
        children.push({
          parentID: parent.id,
          agentID: child.id,
          name: child.name,
          version: target.version,
          hash: target.hash,
          model: childModel,
          status: tools.some((tool) => tool.status === "needs_setup") ? "needs_setup" : "available",
          tools,
          knowledge: describeKnowledge(child),
        })
        await describeChildren(child, childRules)
      }
    }
    const tools = await describeTools(agent, spec, rules)
    await describeChildren(agent, rules)

    const windowTokens = record && ModelCapabilities.of(record.info, model).contextTokens
    return finish({
      agentID: id,
      revision: agent.target?.kind === "draft" ? agent.target.revision : revision,
      state: "ready",
      problems: [],
      model: {
        id: model,
        ...(record ? { provider: { id: record.info.id, name: record.info.name } } : {}),
        fallbacks: (agent.fallbacks ?? []).map((fallback) => ({
          providerID: fallback.provider,
          model: fallback.model,
          status:
            deps.providers.has(fallback.provider) && providerKeys.has(fallback.provider)
              ? ("available" as const)
              : ("needs_setup" as const),
        })),
        status: "available",
      },
      ...(agent.routed ? { route: agent.routed } : {}),
      tools,
      builtins: builtinNames.map((name) => ({
        name,
        approval: approvalOf(agent, rules, name, name === "tool_search" || name === "load_skill" ? "read" : "unsafe"),
      })),
      parts,
      knowledge: describeKnowledge(agent),
      children,
      limits: {
        maxSteps: agent.maxSteps,
        ...(agent.budget?.maxTokens === undefined ? {} : { maxTokens: agent.budget.maxTokens }),
        ...(agent.budget?.maxCost === undefined ? {} : { maxCost: agent.budget.maxCost }),
        // The configured completion limit is applied by Host's model, not by an injected model.
        ...(deps.model ? {} : { completionTokens: agent.maxOutputTokens ?? base.maxTokens }),
      },
      context: {
        ...context(agent),
        ...(base.compaction
          ? {
              compactionTriggerTokens: Compaction.triggerFor(
                base.compaction.triggerTokens,
                windowTokens === undefined ? undefined : windowTokens - (agent.maxOutputTokens ?? base.maxTokens),
              ),
            }
          : {}),
        ...(windowTokens === undefined ? {} : { windowTokens }),
      },
    })
  }

  /** Why the draft cannot run, without the text of errors that may name something the person may not see. */
  function previewProblems(spec: AgentSpecContract.Info, hiddenToolbox: (toolboxID: string) => boolean) {
    const errors = draftErrors(spec.id)
    const withheld = spec.tools.map((ref) => "toolbox" in ref && hiddenToolbox(ref.toolbox))
    return errors.map((error) => {
      const [field, index] = error.path
      const secret =
        field === "tools" && (typeof index === "number" ? withheld[index] : withheld.some((entry) => entry))
      return { path: error.path, message: secret ? "A tool you may not see cannot be used" : error.message }
    })
  }

  /** What every call of a toolbox version sends besides its arguments, and whether it is there. */
  async function requirementsOf(
    version: ToolboxStore.VersionRecord,
    toolboxID: string,
    authModes: Record<string, AgentSpecContract.AuthMode> | undefined,
    actor: Auth.Actor,
    agentID: string,
  ): Promise<AgentPreview.Requirement[]> {
    const context: Toolboxes.CompileContext = {
      toolboxID,
      agentID,
      userID: actor.id,
      ownerID: version.ownerID,
      envFallback: version.envFallback,
      ...(authModes ? { authModes } : {}),
    }
    const connections: AgentPreview.Requirement[] = []
    for (const scheme of version.spec.auth ?? []) {
      const picked = await pickConnection(scheme, context)
      const mode = authModes?.[scheme.id] ?? "shared"
      connections.push({
        kind: "connection",
        authSchemeID: scheme.id,
        mode: mode === "shared" ? "shared" : mode === "agent" ? "agent" : "per-user",
        state: "record" in picked ? connectionState(picked.record, scheme, context) : picked.state,
      })
    }
    const names = version.spec.sources.flatMap((source) =>
      source.type === "api" || source.type === "openapi" ? source.credentials.map((entry) => entry.secret) : [],
    )
    return [
      ...connections,
      ...[...new Set(names)].map((name) => ({
        kind: "secret" as const,
        name,
        state: secrets.has(version.ownerID, name, deps.envFallback(version.ownerID, version.envFallback))
          ? ("set" as const)
          : ("missing" as const),
      })),
    ]
  }

  function operationIDOf(spec: Toolbox.Spec, tool: Tool.Info) {
    const composite = (spec.composites ?? []).find((entry) => `${spec.prefix}_${entry.name}` === tool.name)
    if (composite) return composite.name
    const source = spec.sources[0]
    if (source?.type === "mcp") return tool.remoteName ?? tool.name
    if (source?.type !== "api" && source?.type !== "openapi") return tool.name
    return source.operations.find((entry) => `${spec.prefix}_${entry.name}` === tool.name)?.name ?? tool.name
  }

  return previewAgent
}

/**
 * The estimate of a run's first request, built the way the engine builds it from the same agent. The engine keeps its
 * `ask_user` definition private, so that one tool is not counted; recalled memory, history, the task and attachments
 * are not known before a run.
 */
export function context(agent: Agent.Info): { promptTokens: number; toolTokens: number; totalTokens: number } {
  const prompt = agent.prompt.trim() ? agent.prompt : Prompts.DEFAULT_SYSTEM
  const system = prompt.includes(Prompts.UNTRUSTED_DATA) ? prompt : `${prompt.trimEnd()}\n${Prompts.UNTRUSTED_DATA}`
  const promptTokens = Compaction.estimate([{ role: "system", content: system }])
  const toolTokens = Compaction.estimate([{ role: "system", content: JSON.stringify(definitions(agent)) }])
  return { promptTokens, toolTokens, totalTokens: promptTokens + toolTokens }
}

function definitions(agent: Agent.Info): Model.ToolDefinition[] {
  const tools = [
    ...agent.tools,
    ...(agent.deferred?.length ? [ToolSearch.create(agent.deferred, () => undefined)] : []),
    ...(agent.children?.length
      ? [TaskTool.create({ agents: [...agent.children], delegate: () => Promise.resolve("") })]
      : []),
  ]
  return [
    ...Tool.registry(tools).definitions(),
    ...(agent.output?.schema ? [Output.definition(agent.output.schema)] : []),
  ]
}
