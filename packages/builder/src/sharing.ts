export * as Sharing from "./sharing"

import type { Agent } from "@xone/agent/agent"
import type { Engine } from "@xone/agent/engine"
import type { Approval } from "@xone/contracts/approval"
import { AgentSpec } from "@xone/contracts/agent-spec"
import type { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"
import type { Knowledge } from "@xone/contracts/knowledge"
import { Memory } from "@xone/contracts/memory"
import type { Release } from "@xone/contracts/release"
import type { Settings } from "@xone/contracts/settings"

import { Access } from "./access"
import type { AgentDefinitions } from "./agent-definitions"
import type { AgentGrants } from "./agent-grants"
import type { AgentRecords } from "./agent-records"
import type { AgentReleases } from "./agent-releases"
import type { AgentRequestStore } from "./agent-request-store"
import type { AgentStore } from "./agent-store"
import type { AgentTestStore } from "./agent-test-store"
import type { AgentTests } from "./agent-tests"
import type { Definitions } from "./domains/definitions"
import { Governance } from "./governance"
import { JobRequests } from "./job-requests"
import type { MemoryStore } from "./memory-store"
import type { PersonalAgents } from "./personal-agents"
import { casesOf, Promotions } from "./promotions"
import type { RegistryStore } from "./registry-store"
import type { ToolboxStore } from "./toolbox-store"
import type { Workspaces } from "./workspaces"

type Definition = AgentSpec.Info

/** What the Builder lends to promotion and hiring, which change an agent across most of its domains. */
export interface Input {
  store: AgentRequestStore.Store
  agents: AgentStore.Store
  definitions: Awaited<ReturnType<typeof Definitions.agents>>
  seals: Map<string, PersonalAgents.Seal>
  hired: Set<string>
  personal: PersonalAgents.Service
  accounts: () => Promise<Promotions.Account[]>
  workspaces: Workspaces.Service
  engine: () => Engine.Engine
  toolbox: (id: string) => ToolboxStore.HeadRecord | undefined
  canReadToolbox: (head: ToolboxStore.HeadRecord, actor: Access.Person) => boolean
  knowledgeBase: (id: string) => Knowledge.Info | undefined
  secrets: (userID: string) => string[]
  compile: (spec: Definition) => { agent: Agent.Info } | object
  freeze: (
    spec: Definition,
  ) => { release: Pick<Release.Info, "digest" | "manifest"> } | { errors: AgentSpec.FieldError[] }
  tests: AgentTestStore.Store
  runCandidate: Awaited<ReturnType<typeof AgentTests.create>>["runCandidate"]
  records: AgentRecords.Service
  grants: Awaited<ReturnType<typeof AgentGrants.create>>
  memory: Pick<MemoryStore.Store, "list" | "remove">
  removeTriggers: (agentID: string) => Promise<unknown>
  publishVersion: ReturnType<typeof AgentReleases.create>["publishVersionFor"]
  reloadReleases: (agentID: string) => Promise<void>
  hire: ReturnType<typeof AgentDefinitions.create>["hire"]
  registry: Pick<RegistryStore.Store, "setSettings">
  settings: () => { value: Settings.Info; revision: number }
  adoptSettings: (entry: { value: Settings.Info; revision: number }) => void
  refresh: () => void
  notify: (record: AgentRequestStore.Record) => Promise<void>
  serialize: <T>(task: () => Promise<T>) => Promise<T>
  recordConfig: Promotions.Input["recordConfig"]
}

export async function create(deps: Input) {
  const { specs, specRevisions, personalOwners, agentMaintainers, agentVersionRecords, agentLabels, agentRouting } =
    deps.definitions

  const builds = (agentID: string, actor: Auth.Actor) => {
    if (Access.isAdmin(actor)) return true
    if (!deps.workspaces.enforced()) return false
    try {
      deps.workspaces.requireBuilder("agent", agentID, actor)
      return true
    } catch (cause) {
      if (cause instanceof Access.ForbiddenError) return false
      throw cause
    }
  }

  /** Whether a shared agent other than this one has the name. */
  const nameTaken = (agentID: string, name: string) =>
    [...specs.values()].some(
      (other) =>
        other.id !== agentID && !personalOwners.has(other.id) && other.name.toLowerCase() === name.toLowerCase(),
    )

  /** No one in particular: what someone with no grant of their own may read. */
  const anyone: Access.Person = { id: "usr_anyone", role: "contributor" }

  async function apply(input: Parameters<Promotions.Input["apply"]>[0]) {
    const { record, spec, actor } = input
    const agentID = record.agentID
    const frozen = deps.freeze(spec)
    if ("errors" in frozen) return frozen
    // Storage first: from here on the agent is shared, and everything after only removes or adds.
    const entry = await deps.agents.share(spec, specRevisions.get(agentID) ?? 1)
    personalOwners.delete(agentID)
    specs.set(agentID, entry.value)
    specRevisions.set(agentID, entry.revision)
    agentLabels.set(agentID, {})
    agentRouting.set(agentID, {})
    for (const [id, change] of deps.definitions.agentChanges)
      if (change.agentID === agentID) deps.definitions.agentChanges.delete(id)

    await deps.removeTriggers(agentID)
    await deps.tests.removeForAgent(agentID)
    for (const testCase of casesOf(record.data.candidate.cases, agentID)) await deps.tests.createCase(testCase)
    const namespace = Memory.sharedNamespace(agentID)
    for (const memory of await deps.memory.list(namespace)) await deps.memory.remove(namespace, memory.id)

    const maintainers = [input.ownerID, ...(input.backupOwnerID ? [input.backupOwnerID] : [])]
    await deps.agents.saveMaintainers(agentID, maintainers)
    agentMaintainers.set(agentID, maintainers)
    const audience = record.data.audience
    await deps.records.share(agentID, {
      scope: audience.kind,
      teamID: audience.kind === "team" ? audience.teamID : null,
      ownerID: input.ownerID as never,
      backupOwnerID: input.backupOwnerID as never,
      purpose: record.data.purpose,
      riskTier: input.riskTier,
      reviewDue: input.reviewDue,
    })
    await deps.grants.share(agentID, audience, actor)
    if (input.budget) {
      const { value, revision } = deps.settings()
      const saved = await deps.registry.setSettings(
        { ...value, quotas: { ...value.quotas, agents: { ...value.quotas.agents, [agentID]: input.budget } } },
        revision,
      )
      deps.adoptSettings(saved)
    }
    deps.refresh()
    const published = await deps.publishVersion(entry.value, {
      changelog: "Shared from a personal agent",
      author: record.requesterID,
      release: frozen.release,
      promote: true,
      expectedRevision: entry.revision,
      governance: {
        contributors: input.contributors,
        approval: {
          by: actor.id,
          byName: actor.name,
          at: new Date().toISOString(),
          note: input.note,
          source: "queue",
        },
      },
    })
    if (!published.ok) throw published.cause
    await deps.reloadReleases(agentID)
    deps.refresh()
  }

  const toolsOf = (spec: Definition) => {
    const compiled = deps.compile(spec)
    return "agent" in compiled ? [...compiled.agent.tools, ...(compiled.agent.deferred ?? [])] : undefined
  }

  const promotions = await Promotions.create({
    store: deps.store,
    seals: deps.seals,
    personal: deps.personal,
    accounts: deps.accounts,
    hasTeam: (teamID) => deps.workspaces.hasTeam(teamID),
    builds,
    spec: (agentID) => specs.get(agentID),
    session: (sessionID) => deps.engine().getSession(sessionID),
    said: async (sessionID) =>
      (await deps.engine().sessionRuns(sessionID)).filter((run) => !run.parentRunID).map((run) => run.task),
    sharedToolbox: (id) => {
      const head = deps.toolbox(id)
      return !!head && deps.canReadToolbox(head, anyone)
    },
    sharedKnowledge: (id) => deps.knowledgeBase(id)?.visibility === "org",
    toolName: (kind, id) => (kind === "toolbox" ? deps.toolbox(id)?.name : deps.knowledgeBase(id)?.name) ?? id,
    secrets: deps.secrets,
    freeze: (spec) => {
      const frozen = deps.freeze(spec)
      return "errors" in frozen ? frozen : { digest: frozen.release.digest }
    },
    proposedTier: (spec) => {
      const tools = toolsOf(spec)
      return tools ? Governance.proposed(tools) : "sensitive"
    },
    abilities: (spec) => (toolsOf(spec) ?? []).map((tool) => ({ name: tool.name, kind: Governance.riskOf(tool) })),
    nameTaken,
    runCase: async (spec, testCase, model) => {
      const run = await deps.runCandidate(spec, testCase, model)
      if (!run) return { name: testCase.name, status: "error" }
      if ("errors" in run)
        return { name: testCase.name, status: "error", detail: run.errors.map((error) => error.message).join("; ") }
      const detail = run.error
      return { name: testCase.name, status: run.status, ...(detail ? { detail } : {}) }
    },
    nextVersion: (agentID) => (agentVersionRecords.get(agentID)?.at(-1)?.version ?? 0) + 1,
    apply,
    notify: deps.notify,
    serialize: deps.serialize,
    recordConfig: deps.recordConfig,
  })

  const hiring = await JobRequests.create({
    store: deps.store,
    hired: deps.hired,
    accounts: deps.accounts,
    nameTaken: (name) => nameTaken("", name),
    builds,
    hire: async (input) => {
      const { id: _id, ...fields } = AgentSpec.Info.parse({
        id: Id.agent(),
        name: input.description.name,
        description: input.description.purpose,
        prompt: input.prompt,
        memory: { scope: "none" },
      })
      const made = await deps.hire(fields)
      if ("conflict" in made) return { errors: made.conflict.fields }
      if ("errors" in made) return made
      const agentID = made.spec.id
      const maintainers = input.builderID ? [input.builderID] : []
      await deps.agents.saveMaintainers(agentID, maintainers)
      agentMaintainers.set(agentID, maintainers)
      await deps.records.hire(agentID, {
        ownerID: input.requesterID as never,
        purpose: input.description.purpose,
        riskTier: input.riskTier,
      })
      deps.hired.add(agentID)
      deps.refresh()
      return { agentID }
    },
    notify: deps.notify,
    serialize: deps.serialize,
    recordConfig: deps.recordConfig,
  })

  /** What the requester's inbox and the queue read of both. */
  const states = () => [
    ...promotions.all().map((record) => ({
      id: record.id,
      kind: "promotion" as const,
      requesterID: record.requesterID,
      name: record.data.name,
      state: record.state,
      note: record.data.note,
      agentID: record.agentID,
      decidedAt: record.decidedAt,
    })),
    ...hiring.all().map((record) => ({
      id: record.id,
      kind: "hiring" as const,
      requesterID: record.requesterID,
      name: record.data.description.name,
      state: record.state,
      note: record.data.note,
      agentID: record.data.agentID ?? undefined,
      decidedAt: record.decidedAt,
    })),
  ]

  /** A decision made from the approval queue. */
  async function decide(
    id: string,
    action: "approve" | "reject",
    input: Approval.DecideInput,
    actor: Auth.Actor,
  ): Promise<
    { errors: AgentSpec.FieldError[] } | { conflict: { fields: AgentSpec.FieldError[]; current: unknown } } | undefined
  > {
    if (hiring.all().some((record) => record.id === id)) {
      const result = await deps.serialize(() => hiring.decide(id, action, input, actor))
      return "errors" in result ? (result as { errors: AgentSpec.FieldError[] }) : undefined
    }
    if (action === "approve" && input.expectedVersion === undefined)
      return { errors: [{ path: ["expectedVersion"], message: "Say which version you looked at" }] }
    const current = promotions.all().find((record) => record.id === id)!
    const result = await promotions.decide(
      id,
      {
        decision: action,
        expectedRevision: input.expectedVersion ?? current.revision,
        ...(input.note ? { note: input.note } : {}),
      },
      actor,
    )
    return result && ("errors" in result || "conflict" in result) ? result : undefined
  }

  return {
    promotions,
    hiring,
    states,
    decide,
    items: (personName: (userID: string) => string) => [...promotions.items(personName), ...hiring.items(personName)],
    reload: async () => {
      await promotions.load()
      await hiring.load()
    },
  }
}

export type Service = Awaited<ReturnType<typeof create>>
