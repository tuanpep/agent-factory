export * as AgentDefinitions from "./agent-definitions"

import type { Agent } from "@xone/agent/agent"
import { AgentSpec } from "@xone/agent/agent-spec"
import type { Host } from "@xone/agent/host"
import { PermissionPolicy } from "@xone/agent/permission/policy"
import { Tool } from "@xone/agent/tool"
import type { Agent as AgentContract } from "@xone/contracts/agent"
import type { AgentRecord } from "@xone/contracts/agent-record"
import { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import type { Audit } from "@xone/contracts/audit"
import type { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"
import type { Knowledge } from "@xone/contracts/knowledge"
import type { Manifest } from "@xone/contracts/manifest"
import type { Provider } from "@xone/contracts/provider"
import type { Registry } from "@xone/contracts/registry"
import type { Release as ReleaseContract } from "@xone/contracts/release"
import type { Settings } from "@xone/contracts/settings"

import { Access } from "./access"
import type { AgentStore } from "./agent-store"
import type { Builder } from "./builder"
import type { Definitions } from "./domains/definitions"
import { PersonalAgents } from "./personal-agents"
import {
  conflictFields,
  fieldErrorsFromFindings,
  inUse,
  subagentRefID,
  toRegistryCheck,
  zodErrors,
  type StaticFinding,
} from "./domains/shared"
import { Hash } from "./hash"
import type { ReleaseRule } from "./release-rule"
import { ManifestExport } from "./manifest-export"
import { ManifestImport } from "./manifest-import"
import { ProviderSwitch } from "./provider-switch"
import type { RegistryStore } from "./registry-store"
import { Revision } from "./revision"
import type { ToolboxStore } from "./toolbox-store"
import type { Workspaces } from "./workspaces"

type FieldError = AgentSpecContract.FieldError
type Conflict<T> = Builder.Conflict<T>
type Saved = Builder.Saved
type SavedDraft = Builder.SavedDraft

/** Everything saving, reading, importing and removing agents needs from the Builder. */
export interface Input {
  store: AgentStore.Store
  registryStore: Pick<RegistryStore.Store, "versions" | "version">
  /** The loaded agents, which a reload replaces in place. Saves and removals are written here. */
  definitions: Awaited<ReturnType<typeof Definitions.agents>>
  workspaces: Workspaces.Service
  settings: () => Settings.Info
  /** The model the app injected instead of the configured providers. */
  model?: Builder.Options["model"]
  userName?: Builder.Options["userName"]
  engine: () => Pick<Host.Info["engine"], "modelFor" | "toolNames">
  items: ReadonlyMap<string, Registry.Item>
  itemHistory: ReadonlyMap<string, ReadonlyMap<number, unknown>>
  resolvedVersionOf: (item: Registry.Item, itemID: string, ref: AgentSpecContract.PartRef) => number | null
  manifestItems: Parameters<typeof ManifestExport.exportAgent>[0]["item"]
  providers: ReadonlyMap<string, { info: Pick<Provider.Detail, "id" | "name"> }>
  toolboxHeads: ReadonlyMap<string, ToolboxStore.HeadRecord>
  versionsOf: (toolboxID: string) => ToolboxStore.VersionRecord[]
  semverOf: (record: ToolboxStore.VersionRecord) => string | undefined
  mayUseToolbox: (id: string, actor: Auth.Actor) => boolean
  knowledgeBase: (id: string) => Knowledge.Info | undefined
  refreshConnections: () => Promise<void>
  requireAgentMaintainer: (agentID: string, actor: Auth.Actor) => void
  requireAgentRead: (agentID: string, actor: Auth.Actor) => void
  /** Who may make and change personal agents. */
  personal: Pick<PersonalAgents.Service, "require" | "sealedVersion">
  /** Why a compiled personal agent may not be saved. */
  personalErrors: (agent: Agent.Info) => FieldError[]
  nameTaken: (agentID: string, name: string, personalOwnerID?: string) => boolean
  agentRecords: {
    opened(agentID: string, published: boolean, actor?: Auth.Actor): Promise<unknown>
    published(agentID: string): Promise<unknown>
    removed(agentID: string): Promise<void>
    mark(agentID: string, patch: { trial?: boolean }): Promise<void>
    api: { get(agentID: string): AgentRecord.Info | undefined }
    prepareCreate(
      fields: AgentRecord.CreateFields,
      actor?: Auth.Actor,
    ): Promise<
      | { fields: { ownerID?: string; backupOwnerID: string | null; purpose: string } }
      | { errors: { path: (string | number)[]; message: string }[] }
    >
    applyCreate(
      agentID: string,
      fields: { ownerID?: string; backupOwnerID: string | null; purpose: string },
    ): Promise<unknown>
  }
  grants: {
    opened(agentID: string): Promise<unknown>
    removed(agentID: string): Promise<void>
  }
  versionRecordOfAgent: (agentID: string, version: number) => AgentStore.VersionRecord | undefined
  latestVersionOfAgent: (agentID: string) => AgentStore.VersionRecord | undefined
  importTarget: <T extends { id: string }>(
    kind: "agent" | "registry",
    existing: T | undefined,
    byID: boolean,
    actor: Auth.Actor | undefined,
  ) => { existing?: T; workspaceID: string; taken?: boolean }
  foreignReferences: (spec: AgentSpecContract.Info, workspaceID: string) => FieldError[]
  unusableReferences: (
    spec: AgentSpecContract.Info,
    actor: Auth.Actor,
    current?: AgentSpecContract.Info,
  ) => FieldError[]
  compile: (
    spec: AgentSpecContract.Info,
    candidate?: AgentSpecContract.Info,
  ) => { errors: FieldError[] } | { agent: Agent.Info; warnings?: { path: FieldError["path"]; message: string }[] }
  /** The compiled draft of an agent, when its last compile succeeded. */
  draftCompiled: (agentID: string) => Builder.CompiledInfo | undefined
  /** Why the draft of an agent did not compile. */
  draftFailure: (agentID: string) => FieldError[] | undefined
  compiledFor: (agentID: string) => Builder.CompiledInfo | undefined
  withChildren: (agent: Agent.Info, spec: AgentSpecContract.Info) => Agent.Info | undefined
  subagentCompiledErrors: (spec: AgentSpecContract.Info) => FieldError[]
  switchApprovals: () => ProviderSwitch.Approvals
  dependentFailure: (
    targetID: string,
    candidate: AgentSpecContract.Info,
    labels: readonly string[],
  ) => string | undefined
  resolvePolicyRef: (ref: string) => { kind: "ok"; part: { version: number } } | { kind: "wrong" | "error" }
  freeze: (
    spec: AgentSpecContract.Info,
    actor?: Auth.Actor,
  ) => { release: Pick<ReleaseContract.Info, "digest" | "manifest"> } | { errors: FieldError[] }
  publishLabels: () => string[]
  autoPromote: () => boolean
  publishVersionFor: (
    spec: AgentSpecContract.Info,
    meta: {
      changelog: string | null
      author: string
      expectedRevision?: number
      promote: boolean
      release: Pick<ReleaseContract.Info, "digest" | "manifest">
      actor?: Auth.Actor
    },
  ) => Promise<{ ok: true; record: AgentStore.VersionRecord } | { ok: false; cause: unknown }>
  reloadAgentReleases: (agentID: string) => Promise<void>
  removeTriggers: (agentID: string) => Promise<unknown>
  removeCases: (agentID: string) => Promise<unknown>
  recordConfig: (
    type: Audit.ConfigType,
    actor: string | null,
    target: string,
    version: number | null,
    hash: string | null,
  ) => Promise<unknown>
  releaseRule: Pick<ReleaseRule.Service, "recordEditor">
  /** Recompiles every agent. */
  refresh: () => void
  /** The Builder's write queue. */
  serialize: <T>(task: () => Promise<T>) => Promise<T>
}

export function create(deps: Input) {
  const { workspaces, items, itemHistory, resolvedVersionOf, manifestItems, toolboxHeads, versionsOf } = deps
  const { semverOf, refreshConnections, requireAgentMaintainer, requireAgentRead } = deps
  const { versionRecordOfAgent, latestVersionOfAgent, importTarget, foreignReferences, compile } = deps
  const { mayUseToolbox, unusableReferences } = deps
  const { compiledFor, withChildren, subagentCompiledErrors, switchApprovals, dependentFailure, freeze } = deps
  const { publishLabels, autoPromote, publishVersionFor, reloadAgentReleases, recordConfig } = deps
  const { serialize, refresh } = deps
  const { specs, specRevisions, agentMaintainers, agentVersionRecords, agentLabels, agentRouting } = deps.definitions
  const { personalOwners } = deps.definitions
  const { nameTaken } = deps
  /** A personal agent is refused to everyone but its owner, as one that does not exist. */
  const requireVisible = (agentID: string, actor: Auth.Actor) => {
    if (Access.hiddenFrom(personalOwners.get(agentID), actor.id))
      throw new Access.ForbiddenError("No agent with that ID")
  }

  const api: Pick<
    Builder.Info["agents"],
    | "runnable"
    | "get"
    | "list"
    | "unlisted"
    | "create"
    | "createDraft"
    | "createPersonal"
    | "personalDefinition"
    | "update"
    | "draft"
    | "saveDraft"
    | "updatePin"
    | "import"
    | "remove"
    | "checks"
    | "export"
    | "maintainers"
  > = {
    runnable(id, actor) {
      const spec = specs.get(id)
      if (!spec) return undefined
      const published = (agentVersionRecords.get(id)?.length ?? 0) > 0
      if (!published && !(actor && Access.canMaintain(agentMaintainers.get(id) ?? [], actor))) return undefined
      const production = agentLabels.get(id)?.production
      const source = !published
        ? spec
        : production === undefined
          ? undefined
          : versionRecordOfAgent(id, production)?.spec
      const found = compiledFor(id)
      if (!source || !found || !withChildren(found.agent, source)) return undefined
      return { ...source, name: spec.name }
    },
    get(id, actor) {
      const spec = specs.get(id)
      if (!spec) return undefined
      if (actor && workspaces.hides("agent", id, actor)) return undefined
      if (actor) Access.requireAgentRead(agentMaintainers.get(id) ?? [], actor)
      const maintainers = agentMaintainerInfos(id)
      const revision = specRevisions.get(id) ?? 1
      const result = deps.draftCompiled(id)
      if (!result) {
        const routing = agentRouting.get(id) ?? {}
        return {
          spec,
          errors: deps.draftFailure(id) ?? [],
          revision,
          maintainers,
          ...(Object.keys(routing).length ? { routing: { ...routing } } : {}),
        }
      }
      const { agent, sources, ceilingSource, warnings } = result
      const errors = subagentCompiledErrors(spec)
      if (errors.length) return { spec, errors, revision, maintainers, ...(warnings.length ? { warnings } : {}) }
      const budget = agent.budget?.maxTokens
      const routing = agentRouting.get(id) ?? {}
      return {
        spec,
        errors: [],
        revision,
        maintainers,
        ...(warnings.length ? { warnings } : {}),
        ...(Object.keys(routing).length ? { routing: { ...routing } } : {}),
        effective: {
          ...sources,
          model: deps.engine().modelFor(agent).id,
          tools: deps.engine().toolNames(agent),
          riskSummary: riskSummary(agent),
          runTokenBudget: budget === undefined ? { source: "unset" } : { source: "agent", value: budget },
          // The configured completion limit is applied by Host's model, not by an injected model.
          ...(deps.model
            ? {}
            : {
                completionTokenLimit:
                  agent.maxOutputTokens === undefined
                    ? { value: deps.settings().maxTokens, source: "server" }
                    : { value: agent.maxOutputTokens, source: "agent" },
              }),
          ceiling: ceilingSource,
        },
      }
    },
    list: (actor?: Auth.Actor, workspaceID?: string) =>
      [...specs.values()]
        .filter((spec) => !actor || workspaces.visible("agent", [spec.id], actor, workspaceID).includes(spec.id))
        .map((spec) => {
          const warnings = deps.draftCompiled(spec.id)?.warnings ?? []
          return {
            spec,
            errors: deps.draftFailure(spec.id) ?? [],
            revision: specRevisions.get(spec.id) ?? 1,
            maintainers: agentMaintainerInfos(spec.id),
            ...(warnings.length ? { warnings } : {}),
          }
        })
        .toSorted((a, b) => a.spec.name.localeCompare(b.spec.name)),
    unlisted: (actor) =>
      [...specs.values()]
        .filter((spec) => !Access.hiddenFrom(personalOwners.get(spec.id), actor.id))
        .filter((spec) => !compiledFor(spec.id) && Access.canMaintain(agentMaintainers.get(spec.id) ?? [], actor))
        .map(({ id, name, description, mode, model, tools }) => ({
          id,
          name,
          description,
          mode,
          model: model ?? "",
          tools: tools.map((ref) => ("toolbox" in ref ? ref.toolbox : ref.mcp)),
        })),
    create: (input, actor) => serialize(() => saveAgent(input, undefined, actor)),
    createPersonal: (input, actor, options_ = {}) =>
      serialize(async () => {
        await deps.personal.require(actor.id, "create")
        if (input.subagents?.length)
          return { errors: [{ path: ["subagents"], message: "A personal agent cannot delegate to other agents" }] }
        const full = personalLimit(actor.id)
        if (full) return { errors: [full] }
        const saved = await createDraftAgent(input, actor, actor.id)
        if (options_.trial && "spec" in saved) await deps.agentRecords.mark(saved.spec.id, { trial: true })
        return saved
      }),
    personalDefinition: async (id, actor) => {
      Access.requireAdmin(actor)
      const spec = specs.get(id)
      const ownerID = personalOwners.get(id)
      if (!spec || ownerID === undefined) return undefined
      // Recorded before anything is returned, so a definition is never read without a trace.
      await recordConfig("config.agent.personal_opened", actor.id, id, specRevisions.get(id) ?? 1, Hash.agent(spec))
      return { spec: structuredClone(spec), ownerID: ownerID as Auth.User["id"] }
    },
    createDraft: (input, actor) => serialize(() => createDraftAgent(input, actor)),
    update: (id, input, actor) =>
      serialize(async () => {
        if (!specs.has(id)) return undefined
        if (actor) requireAgentMaintainer(id, actor)
        const expectedRevision = input.revision ?? specRevisions.get(id) ?? 0
        return saveAgent(input, { id, expectedRevision }, actor)
      }),
    draft: (id, actor) =>
      serialize(async () => {
        if (!specs.has(id)) return undefined
        if (actor && workspaces.hides("agent", id, actor)) return undefined
        if (actor) requireAgentRead(id, actor)
        return agentDraftView(id)
      }),
    saveDraft: (id, input, actor) => serialize(() => saveDraftAgent(id, input, actor)),
    updatePin: (id, itemID, version, actor) =>
      serialize(async () => {
        const spec = specs.get(id)
        if (!spec) return undefined
        if (actor) requireAgentMaintainer(id, actor)
        if (workspaces.enforced() && workspaces.workspaceOf("registry", itemID) !== workspaces.workspaceOf("agent", id))
          return { errors: [{ path: ["itemID"], message: `Unknown item '${itemID}'` }] }
        const result = withUpdatedPin(spec, itemID, version)
        if ("errors" in result) return result
        return saveAgent(result.input, { id, expectedRevision: specRevisions.get(id) ?? 0 }, actor)
      }),
    import: (input, actor) => serialize(() => importAgent(input, actor)),
    remove: (id, actor) =>
      serialize(async () => {
        if (!specs.has(id)) return false
        if (actor) requireAgentMaintainer(id, actor)
        const users = [...specs.values()].filter(
          (spec) =>
            spec.id !== id &&
            [
              ...spec.subagents,
              ...(agentVersionRecords.get(spec.id) ?? []).flatMap((record) => record.spec.subagents),
            ].some((ref) => subagentRefID(ref) === id),
        )
        if (users.length) return inUse(["subagents"], "Used as a subagent by", users)
        const latest = (await deps.store.versions(id)).at(-1)
        await deps.store.remove(id)
        await deps.removeTriggers(id)
        await deps.removeCases(id)
        specs.delete(id)
        specRevisions.delete(id)
        agentVersionRecords.delete(id)
        agentLabels.delete(id)
        agentMaintainers.delete(id)
        agentRouting.delete(id)
        refresh()
        await deps.agentRecords.removed(id)
        await deps.grants.removed(id)
        await recordConfig("config.agent.removed", actor?.id ?? null, id, latest?.version ?? null, latest?.hash ?? null)
        return true
      }),
    checks: (id) => {
      const spec = specs.get(id)
      return spec ? agentStaticChecks(spec).map(toRegistryCheck) : undefined
    },
    export: (id, query, actor) => {
      if (actor && specs.has(id)) {
        requireVisible(id, actor)
        Access.requireAgentRead(agentMaintainers.get(id) ?? [], actor)
      }
      return ManifestExport.exportAgent(
        {
          agent: (agentID) => specs.get(agentID),
          versions: async (agentID) =>
            (await deps.store.versions(agentID)).filter(
              (record) => !actor || !deps.personal.sealedVersion(agentID, record.version, actor),
            ),
          version: async (agentID, version) =>
            actor && deps.personal.sealedVersion(agentID, version, actor)
              ? undefined
              : deps.store.version(agentID, version),
          labels: (agentID) => deps.store.labels(agentID),
          providerName: (providerID) => deps.providers.get(providerID)?.info.name,
          toolboxName: (toolboxID) => {
            const head = toolboxHeads.get(toolboxID)
            return head && !head.deletedAt ? head.name : undefined
          },
          toolboxSemver: (toolboxID, build) => {
            const record = versionsOf(toolboxID).find((entry) => entry.version === build)
            return record && semverOf(record)
          },
          item: manifestItems,
        },
        id,
        query,
      )
    },
    maintainers: (id, input, actor) =>
      serialize(async () => {
        const spec = specs.get(id)
        if (!spec) return undefined
        requireAgentMaintainer(id, actor)
        if (personalOwners.has(id))
          return { errors: [{ path: ["maintainers"], message: "Only its owner maintains a personal agent" }] }
        const parsed = AgentSpecContract.MaintainersInput.safeParse(input)
        if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
        await saveAgentMaintainers(id, parsed.data.maintainers)
        const detail = agentDetailOf(id)
        return detail ? { detail } : undefined
      }),
  }

  /** Why this person may not keep another personal agent. Those saved only to be tried do not count. */
  function personalLimit(userID: string): FieldError | undefined {
    const message = PersonalAgents.limitRefusal(
      personalOwners,
      userID,
      deps.settings().personalAgents.maxPerPerson,
      (agentID) => specs.has(agentID) && !deps.agentRecords.api.get(agentID)?.trial,
    )
    return message === undefined ? undefined : { path: ["name"], message }
  }

  /** Saves a new agent without publishing it, refusing knowledge bases its author could not search in a run. */
  async function createDraftAgent(
    input: AgentSpecContract.Input & AgentRecord.CreateFields,
    actor?: Auth.Actor,
    personalOwnerID?: string,
  ): Promise<Saved> {
    if (actor && workspaces.enforced() && !personalOwnerID) workspaces.creationWorkspace(actor)
    const errors = !actor
      ? []
      : (input.knowledgeBases ?? []).flatMap((id, index) => {
          const base = deps.knowledgeBase(id)
          return base && Access.canRetrieveKnowledge(base, actor.id)
            ? []
            : [{ path: ["knowledgeBases", index], message: `Unknown knowledge base '${id}'` }]
        })
    return errors.length
      ? { errors }
      : saveAgent(input, undefined, actor, { publish: false, ...(personalOwnerID ? { personalOwnerID } : {}) })
  }

  function agentMaintainerInfos(agentID: string): AgentSpecContract.Maintainer[] {
    return (agentMaintainers.get(agentID) ?? []).map((id) => ({
      id: id as AgentSpecContract.Maintainer["id"],
      name: deps.userName?.(id) ?? id,
    }))
  }

  async function saveAgentMaintainers(agentID: string, maintainers: readonly string[]): Promise<void> {
    const unique = [...new Set(maintainers)]
    await deps.store.saveMaintainers(agentID, unique)
    agentMaintainers.set(agentID, unique)
  }

  async function saveAgent(
    input: AgentSpecContract.Input & { revision?: number } & AgentRecord.CreateFields,
    existing: { id: string; expectedRevision: number } | undefined,
    actor?: Auth.Actor,
    options_: { publish?: boolean; personalOwnerID?: string } = {},
  ): Promise<Saved> {
    await refreshConnections()
    const { changelog, revision: _revision, ownerID, backupOwnerID, purpose, ...fields } = input
    const supplied = !existing && (ownerID !== undefined || backupOwnerID !== undefined || purpose !== undefined)
    const created = supplied
      ? await deps.agentRecords.prepareCreate({ ownerID, backupOwnerID, purpose }, actor)
      : undefined
    if (created && "errors" in created) return created
    const personalOwnerID = existing ? personalOwners.get(existing.id) : options_.personalOwnerID
    if (!existing && actor && personalOwnerID === undefined) {
      if (!workspaces.enforced()) Access.requireAdmin(actor)
      else workspaces.creationWorkspace(actor)
    }
    const rawSpec = { ...fields, id: existing?.id ?? Id.agent() } as AgentSpecContract.Info
    const spec = existing === undefined ? pinNewPolicyRefs(rawSpec) : rawSpec
    const boundErrors = AgentSpecContract.boundViolations(spec)
    if (boundErrors.length) return { errors: boundErrors }
    const foreign = foreignReferences(
      spec,
      existing
        ? workspaces.workspaceOf("agent", spec.id)
        : actor
          ? workspaces.targetWorkspace(actor)
          : workspaces.defaultID(),
    )
    if (foreign.length) return { errors: foreign }
    const unusable = actor ? unusableReferences(spec, actor, specs.get(spec.id)) : []
    if (unusable.length) return { errors: unusable }
    const others = [...specs.values()].filter((other) => other.id !== spec.id)
    if (nameTaken(spec.id, spec.name, personalOwnerID))
      return { errors: [{ path: ["name"], message: `An agent named '${spec.name}' already exists` }] }
    const result = compile(spec)
    if ("errors" in result) return result
    const unapproved = ProviderSwitch.errors(spec, switchApprovals())
    if (unapproved.length) return { errors: unapproved }
    const checkErrors = fieldErrorsFromFindings(agentStaticChecks(spec))
    if (checkErrors.length) return { errors: checkErrors }
    const beyond = personalOwnerID === undefined ? [] : deps.personalErrors(result.agent)
    if (beyond.length) return { errors: beyond }
    // Saving through the legacy route also publishes and moves production; dependents that follow those labels must
    // still compile against the new version before anything is stored.
    const specChanges =
      options_.publish !== false && (existing === undefined || latestVersionOfAgent(spec.id)?.hash !== Hash.agent(spec))
    if (specChanges) {
      const failed = dependentFailure(spec.id, spec, publishLabels())
      if (failed) return { errors: [{ path: ["mode"], message: `'${failed}' uses this agent as a subagent` }] }
    }
    // Resolved before anything is stored, so a release that cannot be frozen leaves no trace.
    const frozen = options_.publish === false ? undefined : freeze(spec, actor)
    if (frozen && "errors" in frozen) return frozen
    const latest = latestVersionOfAgent(spec.id)
    const changes = frozen && (latest?.hash !== Hash.agent(spec) || latest.release?.digest !== frozen.release.digest)
    // Agents that delegate to this one must still compile, for example after its mode changes.
    const dependents = others.filter((other) => other.subagents.includes(spec.id))
    const failed = dependents.find((other) => "errors" in compile(other, spec))
    if (failed) return { errors: [{ path: ["mode"], message: `'${failed.name}' uses this agent as a subagent` }] }
    let entry: Revision.Entry<AgentSpecContract.Info>
    try {
      entry =
        existing === undefined
          ? await deps.store.create(spec, personalOwnerID)
          : await deps.store.update(spec, existing.expectedRevision)
    } catch (cause) {
      return agentConflict(cause, spec.id)
    }
    specs.set(entry.value.id, entry.value)
    specRevisions.set(entry.value.id, entry.revision)
    // Before the record and the grants are made, which both differ for a personal agent.
    if (personalOwnerID !== undefined) personalOwners.set(entry.value.id, personalOwnerID)
    await deps.releaseRule.recordEditor(entry.value.id, actor, entry.revision)
    if (existing === undefined && actor) await saveAgentMaintainers(entry.value.id, [actor.id])
    if (existing === undefined)
      await workspaces.place(
        "agent",
        entry.value.id,
        actor ? workspaces.targetWorkspace(actor) : workspaces.defaultID(),
      )
    if (!agentVersionRecords.has(entry.value.id)) agentVersionRecords.set(entry.value.id, [])
    if (!agentLabels.has(entry.value.id)) agentLabels.set(entry.value.id, {})
    if (!agentRouting.has(entry.value.id)) agentRouting.set(entry.value.id, {})
    let currentVersion = latestVersionOfAgent(entry.value.id)
    if (frozen && changes) {
      const published = await publishVersionFor(entry.value, {
        changelog: changelog ?? null,
        author: actor?.id ?? "system",
        ...(actor ? { actor } : {}),
        expectedRevision: entry.revision,
        promote: autoPromote(),
        release: frozen.release,
      })
      if (!published.ok) return agentConflict(published.cause, entry.value.id)
      currentVersion = published.record
    }
    refresh()
    await deps.agentRecords.opened(entry.value.id, currentVersion !== undefined, actor)
    if (existing === undefined) await deps.grants.opened(entry.value.id)
    if (created && "fields" in created) await deps.agentRecords.applyCreate(entry.value.id, created.fields)
    if (currentVersion) await deps.agentRecords.published(entry.value.id)
    await recordConfig(
      existing === undefined ? "config.agent.created" : "config.agent.updated",
      actor?.id ?? null,
      entry.value.id,
      currentVersion?.version ?? null,
      currentVersion?.hash ?? null,
    )
    return { spec: entry.value }
  }

  async function saveDraftAgent(
    id: string,
    input: AgentSpecContract.SaveDraftInput,
    actor?: Auth.Actor,
  ): Promise<SavedDraft | undefined> {
    await refreshConnections()
    if (!specs.has(id)) return undefined
    if (actor) requireAgentMaintainer(id, actor)
    const { expectedRevision, ...fields } = input
    const spec = { ...fields, id } as AgentSpecContract.Info
    const boundErrors = AgentSpecContract.boundViolations(spec)
    if (boundErrors.length) return { errors: boundErrors }
    const foreign = foreignReferences(spec, workspaces.workspaceOf("agent", id))
    if (foreign.length) return { errors: foreign }
    const unusable = actor ? unusableReferences(spec, actor, specs.get(spec.id)) : []
    if (unusable.length) return { errors: unusable }
    if (nameTaken(id, spec.name, personalOwners.get(id)))
      return { errors: [{ path: ["name"], message: `An agent named '${spec.name}' already exists` }] }
    const result = compile(spec)
    if ("errors" in result) return result
    const beyond = personalOwners.has(id) ? deps.personalErrors(result.agent) : []
    if (beyond.length) return { errors: beyond }
    const unapproved = ProviderSwitch.errors(spec, switchApprovals())
    if (unapproved.length) return { errors: unapproved }
    let entry: Revision.Entry<AgentSpecContract.Info>
    try {
      entry = await deps.store.saveDraft(id, spec, expectedRevision)
    } catch (cause) {
      return draftConflict(cause, id)
    }
    specs.set(id, entry.value)
    specRevisions.set(id, entry.revision)
    await deps.releaseRule.recordEditor(id, actor, entry.revision)
    refresh()
    await recordConfig("config.agent.draft_saved", actor?.id ?? null, id, entry.revision, Hash.agent(entry.value))
    const draft = await agentDraftView(id)
    return draft ? { draft } : { errors: [{ path: ["id"], message: `Agent '${id}' no longer exists` }] }
  }

  function agentDetailOf(id: string): AgentSpecContract.Detail | undefined {
    const spec = specs.get(id)
    if (!spec) return undefined
    const warnings = deps.draftCompiled(id)?.warnings ?? []
    return {
      spec,
      errors: deps.draftFailure(id) ?? [],
      revision: specRevisions.get(id) ?? 1,
      maintainers: agentMaintainerInfos(id),
      ...(warnings.length ? { warnings } : {}),
    }
  }

  async function agentDraftView(id: string): Promise<AgentSpecContract.Draft | undefined> {
    const record = await deps.store.draft(id)
    if (!record) return undefined
    const routing = await deps.store.routing(id)
    return {
      agentID: record.agentID,
      revision: record.revision,
      hash: record.hash,
      spec: record.spec,
      errors: draftErrors(id),
      labels: { ...record.labels },
      maintainers: agentMaintainerInfos(id),
      ...(Object.keys(routing).length ? { routing } : {}),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    }
  }

  function draftErrors(id: string): FieldError[] {
    const failures = deps.draftFailure(id)
    if (failures) return failures
    const spec = specs.get(id)
    return spec && deps.draftCompiled(id) ? subagentCompiledErrors(spec) : []
  }

  /**
   * Imports an agent manifest as a draft by explicit target ID or case-insensitive name, resolving every reference
   * by name. Never publishes or moves a version, even when `registry.autoPromote` is on.
   */
  async function importAgent(value: unknown, actor?: Auth.Actor): Promise<Saved | undefined> {
    const parsed = ManifestImport.parseAgent(value)
    if ("errors" in parsed) return { errors: parsed.errors }
    const { manifest, agentID, expectedDraftRevision, locked } = parsed.input
    const { existing, workspaceID, taken } = importTarget(
      "agent",
      agentID !== undefined
        ? specs.get(agentID)
        : // By name, an import reaches a shared agent, or the caller's own personal one.
          [...specs.values()]
            .filter((spec) => !Access.hiddenFrom(personalOwners.get(spec.id), actor?.id))
            .find((spec) => spec.name.toLowerCase() === manifest.name.toLowerCase()),
      agentID !== undefined,
      actor,
    )
    if (agentID !== undefined && !existing) return undefined
    if (!existing && actor && workspaces.enforced()) workspaces.creationWorkspace(actor)
    if (taken) return { errors: [{ path: ["name"], message: `An agent named '${manifest.name}' already exists` }] }
    const here = (kind: "agent" | "registry" | "toolbox", id: string) =>
      !workspaces.enforced() || !actor || workspaces.workspaceOf(kind, id) === workspaceID
    if (existing && actor) requireAgentMaintainer(existing.id, actor)
    if (existing && actor && personalOwners.has(existing.id)) await deps.personal.require(actor.id, "create")
    if (expectedDraftRevision !== undefined) {
      if (!existing)
        return {
          errors: [
            {
              path: ["expectedDraftRevision"],
              message: "expectedDraftRevision is only valid when updating an existing agent",
            },
          ],
        }
      const current = specRevisions.get(existing.id) ?? 0
      if (current !== expectedDraftRevision)
        return {
          conflict: {
            fields: [
              {
                path: ["expectedDraftRevision"],
                message: `Draft is at revision ${current}; expected ${expectedDraftRevision}`,
              },
            ],
            current: structuredClone(existing),
          },
        }
    }
    const lookup: ManifestImport.AgentLookup = {
      findItem: (kind, name) =>
        [...items.values()].find(
          (item) => item.kind === kind && item.name.toLowerCase() === name.toLowerCase() && here("registry", item.id),
        ),
      versions: (itemID) => deps.registryStore.versions(itemID),
      version: (itemID, version) => deps.registryStore.version(itemID, version),
      findAgent: (name) =>
        [...specs.values()].find(
          (spec) =>
            spec.name.toLowerCase() === name.toLowerCase() && !personalOwners.has(spec.id) && here("agent", spec.id),
        ),
      agentVersions: (agentID) => deps.store.versions(agentID),
      agentVersion: (agentID, version) => deps.store.version(agentID, version),
      agentLabels: (agentID) => deps.store.labels(agentID),
      provider: (name) =>
        [...deps.providers.values()].find((record) => record.info.name.toLowerCase() === name.toLowerCase())?.info.id,
      toolbox: (name) =>
        [...toolboxHeads.values()].find(
          (head) =>
            !head.deletedAt &&
            head.name.toLowerCase() === name.toLowerCase() &&
            here("toolbox", head.id) &&
            (!actor ||
              mayUseToolbox(head.id, actor) ||
              existing?.tools.some((ref) => "toolbox" in ref && ref.toolbox === head.id)),
        )?.id,
    }
    const resolved = await ManifestImport.agentInput(manifest, locked, lookup)
    if ("errors" in resolved) return { errors: resolved.errors }
    return saveAgent(
      // A manifest cannot express transforms or completion rules, so importing over an agent keeps the ones it has.
      {
        ...resolved.input,
        tools: resolved.input.tools.map((ref) => (actor && existing && heldReference(ref, existing, actor)) || ref),
        ...(existing?.transforms ? { transforms: existing.transforms } : {}),
        ...(existing?.completion ? { completion: existing.completion } : {}),
      },
      existing ? { id: existing.id, expectedRevision: specRevisions.get(existing.id) ?? 0 } : undefined,
      actor,
      { publish: false },
    )
  }

  /**
   * The reference `existing` already holds for a toolbox the person may not use, when an imported one means the same.
   * An export names a version by its semver, so an unchanged file would otherwise read as adding the toolbox.
   */
  function heldReference(ref: AgentSpecContract.ToolRef, existing: AgentSpecContract.Info, actor: Auth.Actor) {
    if (!("toolbox" in ref) || mayUseToolbox(ref.toolbox, actor)) return undefined
    return existing.tools.find((held) => {
      if (!("toolbox" in held) || held.toolbox !== ref.toolbox) return false
      const record = versionsOf(held.toolbox).find((entry) => entry.version === held.version)
      return (
        record !== undefined &&
        ref.version === semverOf(record) &&
        Bun.deepEquals({ ...ref, version: held.version }, held)
      )
    })
  }

  async function agentConflict(cause: unknown, id: string): Promise<Saved> {
    if (!(cause instanceof Revision.ConflictError)) throw cause
    const current = cause.current as Revision.Entry<AgentSpecContract.Info> | undefined
    if (current) {
      specs.set(id, current.value)
      specRevisions.set(id, current.revision)
      await reloadAgentReleases(id)
    } else {
      specs.delete(id)
      specRevisions.delete(id)
      agentVersionRecords.delete(id)
      agentLabels.delete(id)
      agentRouting.delete(id)
    }
    refresh()
    return {
      conflict: {
        fields: conflictFields("The agent changed in storage; reload and retry."),
        current: current?.value,
      },
    }
  }

  async function draftConflict(cause: unknown, id: string): Promise<{ conflict: Conflict<AgentSpecContract.Draft> }> {
    if (!(cause instanceof Revision.ConflictError)) throw cause
    const current = cause.current as Revision.Entry<AgentSpecContract.Info> | undefined
    if (current) {
      specs.set(id, current.value)
      specRevisions.set(id, current.revision)
      await reloadAgentReleases(id)
    } else {
      specs.delete(id)
      specRevisions.delete(id)
      agentVersionRecords.delete(id)
      agentLabels.delete(id)
      agentRouting.delete(id)
    }
    refresh()
    return {
      conflict: {
        fields: conflictFields("The agent changed in storage; reload and retry."),
        current: await agentDraftView(id),
      },
    }
  }

  /** Resolved tool risk and default permission counts for the agent editor summary. */
  function riskSummary(agent: Agent.Info): AgentContract.RiskSummary {
    const counts = () => ({ allow: 0, ask: 0, deny: 0 })
    const summary: AgentContract.RiskSummary = { read: counts(), write: counts(), destructive: counts() }
    const byName = new Map([...agent.tools, ...(agent.deferred ?? [])].map((tool) => [tool.name, tool]))
    for (const name of deps.engine().toolNames(agent)) {
      const tool = byName.get(name)
      const effect = tool ? Tool.effectOf(tool) : name === "tool_search" ? "read" : "unsafe"
      const risk = tool?.risk ?? (effect === "read" ? "read" : "write")
      const action = PermissionPolicy.evaluateAll(agent.permission ?? {}, name, [], effect)
      summary[risk][action] += 1
    }
    return summary
  }

  /** Agent static checks: every prompt, skill, policy, tool and subagent ref must resolve. */
  function agentStaticChecks(spec: AgentSpecContract.Info): StaticFinding[] {
    const result = compile(spec)
    if ("errors" in result)
      return result.errors.map((error) => ({ level: "error" as const, path: error.path, message: error.message }))
    const findings: StaticFinding[] = (result.warnings ?? []).map((warning) => ({
      level: "warning" as const,
      path: warning.path,
      message: warning.message,
    }))
    return findings
  }

  /** New agents pin bare policy refs to the version `production` points at now; explicit labels stay labels. */
  function pinNewPolicyRefs(spec: AgentSpecContract.Info): AgentSpecContract.Info {
    if (!spec.policies.some((ref) => typeof ref === "string")) return spec
    return {
      ...spec,
      policies: spec.policies.map((ref) => {
        if (typeof ref !== "string") return ref
        const result = deps.resolvePolicyRef(ref)
        return result.kind === "ok" ? { policy: ref, version: result.part.version } : ref
      }),
    }
  }

  /** Builds an updated agent spec with one part ref pinned to a published version newer than its current one. */
  function withUpdatedPin(
    spec: AgentSpecContract.Info,
    itemID: string,
    version: number,
  ): { input: AgentSpecContract.Info } | { errors: FieldError[] } {
    const item = items.get(itemID)
    if (!item) return { errors: [{ path: ["itemID"], message: `Unknown item '${itemID}'` }] }
    if (!itemHistory.get(itemID)?.has(version))
      return {
        errors: [
          {
            path: ["version"],
            message: `The ${item.kind} '${item.name}' has no published version ${version}`,
          },
        ],
      }
    const refs =
      item.kind === "prompt" ? AgentSpecContract.promptRefs(spec) : item.kind === "skill" ? spec.skills : spec.policies
    const current = refs.find((ref) => AgentSpec.partID(ref) === itemID)
    const field = item.kind === "prompt" ? "prompts" : item.kind === "skill" ? "skills" : "policies"
    if (!current)
      return {
        errors: [
          {
            path: [field],
            message: `The agent '${spec.name}' does not reference ${item.kind} '${item.name}'`,
          },
        ],
      }
    const resolved = resolvedVersionOf(item, itemID, current)
    if (resolved !== null && version <= resolved)
      return {
        errors: [
          {
            path: ["version"],
            message: `The ${item.kind} '${item.name}' is already at version ${resolved}`,
          },
        ],
      }
    if (item.kind === "prompt") {
      const pin = (refs: AgentSpecContract.PromptRef[]) =>
        refs.map((ref) => (AgentSpec.partID(ref) === itemID ? { prompt: itemID as typeof spec.id, version } : ref))
      const choice = <T extends AgentSpecContract.RoutingChoice>(found: T): T => ({
        ...found,
        prompts: pin(found.prompts),
      })
      return {
        input: {
          ...spec,
          prompts: pin(spec.prompts),
          ...(spec.routing
            ? { routing: { rules: spec.routing.rules.map(choice), default: choice(spec.routing.default) } }
            : {}),
        },
      }
    }
    if (item.kind === "skill")
      return {
        input: {
          ...spec,
          skills: spec.skills.map((ref) => (AgentSpec.partID(ref) === itemID ? { skill: itemID, version } : ref)),
        },
      }
    return {
      input: {
        ...spec,
        policies: spec.policies.map((ref) => (AgentSpec.partID(ref) === itemID ? { policy: itemID, version } : ref)),
      },
    }
  }

  /** Where an agent this person creates would go, when workspaces are isolated. */
  function toolboxesUsable(names: readonly string[], actor?: Auth.Actor) {
    const workspaceID = actor && workspaces.enforced() ? workspaces.targetWorkspace(actor) : undefined
    return names.every((name) =>
      [...toolboxHeads.values()].some(
        (head) =>
          !head.deletedAt &&
          head.name.toLowerCase() === name.toLowerCase() &&
          (workspaceID === undefined || workspaces.workspaceOf("toolbox", head.id) === workspaceID) &&
          (!actor || mayUseToolbox(head.id, actor)),
      ),
    )
  }

  /**
   * A new draft from a manifest under another name. Unlike an import it never writes over an agent, and it refuses a
   * toolbox the person cannot use without naming it.
   */
  function draftFromManifest(manifest: Manifest.AgentInfo, name: string, actor?: Auth.Actor) {
    return serialize(async () => {
      await refreshConnections()
      if ([...specs.values()].some((spec) => spec.name.toLowerCase() === name.toLowerCase()))
        return { errors: [{ path: ["name"], message: `An agent named '${name}' already exists` }] }
      const names = manifest.tools.map((ref) => ref.toolbox)
      if (!toolboxesUsable(names, actor))
        return {
          errors: [
            { path: ["tools"], message: "This template uses a toolbox you do not have access to. Ask an admin." },
          ],
        }
      return importAgent({ manifest: { ...manifest, name } }, actor)
    })
  }

  /** A new shared agent's first draft, made for an approved request. The caller holds the write queue. */
  const hire = (input: AgentSpecContract.Input) => createDraftAgent(input)

  return { api, hire, draftConflict, draftErrors, toolboxesUsable, draftFromManifest }
}
