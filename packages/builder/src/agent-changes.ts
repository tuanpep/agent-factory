export * as AgentChanges from "./agent-changes"

import { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import type { Audit } from "@xone/contracts/audit"
import type { Auth } from "@xone/contracts/auth"
import { Change } from "@xone/contracts/change"
import { Id } from "@xone/contracts/id"
import type { Release as ReleaseContract } from "@xone/contracts/release"

import { Access } from "./access"
import { AgentStore } from "./agent-store"
import type { Builder } from "./builder"
import type { Definitions } from "./domains/definitions"
import { message, zodErrors } from "./domains/shared"
import { Hash } from "./hash"
import { ProviderSwitch } from "./provider-switch"
import type { ReleaseApproval } from "./release-approval"
import type { ReleaseRule } from "./release-rule"
import { Revision } from "./revision"
import { ToolboxChanges } from "./toolbox-changes"
import type { Workspaces } from "./workspaces"

type FieldError = AgentSpecContract.FieldError
type SavedAgentChange = Builder.SavedAgentChange

/** Everything agent change requests need from the Builder. */
export interface Input {
  store: Pick<AgentStore.Store, "changeRequests" | "saveChangeRequest" | "saveDraft" | "versions">
  /** The loaded agents, which a reload replaces in place. Change requests and approved drafts are written here. */
  definitions: Awaited<ReturnType<typeof Definitions.agents>>
  workspaces: Pick<Workspaces.Service, "requireBuilder" | "workspaceOf">
  requireAgentMaintainer: (agentID: string, actor: Auth.Actor) => void
  requireAgentRead: (agentID: string, actor: Auth.Actor) => void
  versionRecordOfAgent: (agentID: string, version: number) => AgentStore.VersionRecord | undefined
  nameTaken: (agentID: string, name: string) => boolean
  latestVersionOfAgent: (agentID: string) => AgentStore.VersionRecord | undefined
  foreignReferences: (spec: AgentSpecContract.Info, workspaceID: string) => FieldError[]
  unusableReferences: (
    spec: AgentSpecContract.Info,
    actor: Auth.Actor,
    current?: AgentSpecContract.Info,
  ) => FieldError[]
  /** Compiles a spec without keeping the result; `candidate` stands in for the subagent with its ID. */
  compile: (spec: AgentSpecContract.Info, candidate?: AgentSpecContract.Info) => object | { errors: FieldError[] }
  switchApprovals: () => ProviderSwitch.Approvals
  releaseRule: ReleaseRule.Service
  dependentFailure: (
    targetID: string,
    candidate: AgentSpecContract.Info,
    labels: readonly string[],
  ) => string | undefined
  freeze: (
    spec: AgentSpecContract.Info,
    actor?: Auth.Actor,
  ) => { release: Pick<ReleaseContract.Info, "digest" | "manifest"> } | { errors: FieldError[] }
  draftConflict: (cause: unknown, agentID: string) => Promise<{ conflict: { fields: FieldError[] } }>
  publishLabels: () => string[]
  autoPromote: () => boolean
  publishVersionFor: (
    spec: AgentSpecContract.Info,
    meta: {
      changelog: string | null
      author: string
      actor?: Auth.Actor
      expectedRevision?: number
      promote: boolean
      release: Pick<ReleaseContract.Info, "digest" | "manifest">
      governance?: ReleaseApproval.Governance
    },
  ) => Promise<{ ok: true; record: AgentStore.VersionRecord } | { ok: false; cause: unknown }>
  /** Recompiles every agent. */
  refresh: () => void
  /** The Builder's write queue. */
  serialize: <T>(task: () => Promise<T>) => Promise<T>
  recordConfig: (
    type: Audit.ConfigType,
    actor: string | null,
    target: string,
    version: number | null,
    hash: string | null,
    contributors?: string[],
  ) => Promise<unknown>
}

export function create(deps: Input) {
  const { workspaces, compile, switchApprovals, serialize, refresh } = deps
  const { requireAgentMaintainer, requireAgentRead, versionRecordOfAgent, latestVersionOfAgent } = deps
  const { nameTaken, foreignReferences, unusableReferences, dependentFailure, freeze, draftConflict } = deps
  const { publishLabels, autoPromote, publishVersionFor } = deps
  const { specs, specRevisions, agentMaintainers, agentChanges } = deps.definitions

  const api: Pick<
    Builder.Info["agents"],
    | "changes"
    | "change"
    | "openChange"
    | "updateChange"
    | "submitChange"
    | "approveChange"
    | "rejectChange"
    | "rebaseChange"
  > = {
    changes: async (id, query = {}, actor) => {
      if (!(await readable(id, actor))) return undefined
      return agentChangesOf(id)
        .filter((change) => !query.state || change.state === query.state)
        .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
        .map(toAgentChange)
    },
    change: async (id, changeID, actor) => {
      if (!(await readable(id, actor))) return undefined
      const change = agentChangeByID(id, changeID)
      return change && toAgentChange(change)
    },
    openChange: (id, input, actor) => serialize(() => openAgentChange(id, input, actor)),
    updateChange: (id, changeID, input, actor) => serialize(() => updateAgentChange(id, changeID, input, actor)),
    submitChange: (id, changeID, input, actor) => serialize(() => submitAgentChange(id, changeID, input, actor)),
    approveChange: (id, changeID, input, actor) => serialize(() => approveAgentChange(id, changeID, input, actor)),
    rejectChange: (id, changeID, input, actor) => serialize(() => rejectAgentChange(id, changeID, input, actor)),
    rebaseChange: (id, changeID, input, actor) => serialize(() => rebaseAgentChange(id, changeID, input, actor)),
  }

  async function reloadAgentChanges(): Promise<void> {
    agentChanges.clear()
    for (const change of await deps.store.changeRequests()) agentChanges.set(change.id, change)
  }

  async function readable(id: string, actor?: Auth.Actor) {
    if (specs.has(id)) {
      if (actor) {
        if (Access.hiddenFrom(deps.definitions.personalOwners.get(id), actor.id))
          throw new Access.ForbiddenError("No agent with that ID")
        Access.requireAgentRead(agentMaintainers.get(id) ?? [], actor)
      }
      return true
    }
    return Boolean(actor && Access.isAdmin(actor) && (await deps.store.versions(id)).length)
  }

  function agentChangesOf(agentID: string): AgentStore.ChangeRequestRecord[] {
    return [...agentChanges.values()].filter((change) => change.agentID === agentID)
  }

  function agentChangeByID(agentID: string, changeID: string): AgentStore.ChangeRequestRecord | undefined {
    const change = agentChanges.get(changeID)
    return change && change.agentID === agentID ? change : undefined
  }

  function toAgentChange(record: AgentStore.ChangeRequestRecord): AgentSpecContract.ChangeRequest {
    return {
      id: record.id as AgentSpecContract.ChangeRequest["id"],
      agentID: record.agentID as AgentSpecContract.ChangeRequest["agentID"],
      baseVersion: record.baseVersion,
      revision: record.revision,
      state: record.state,
      title: record.title,
      description: record.description,
      spec: structuredClone(record.spec),
      hash: record.hash,
      authorID: record.authorID as AgentSpecContract.ChangeRequest["authorID"],
      authorName: record.authorName,
      review: record.review ? structuredClone(record.review) : null,
      ...(record.conflicts === undefined ? {} : { conflicts: structuredClone(record.conflicts) }),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    }
  }

  function agentChangeConflict(
    change: AgentStore.ChangeRequestRecord,
    expectedRevision: number,
  ): SavedAgentChange | undefined {
    if (change.revision === expectedRevision) return undefined
    return {
      conflict: {
        fields: [
          {
            path: ["expectedRevision"],
            message: `Change request is at revision ${change.revision}; expected ${expectedRevision}`,
          },
        ],
        current: toAgentChange(change),
      },
    }
  }

  function agentChangeConflictAfterReload(
    agentID: string,
    changeID: string,
    expectedRevision: number,
  ): SavedAgentChange {
    const latest = agentChangeByID(agentID, changeID)
    if (!latest) return { errors: [{ path: ["changeID"], message: `Unknown change request '${changeID}'` }] }
    return {
      conflict: {
        fields: [
          {
            path: ["expectedRevision"],
            message: `Change request is at revision ${latest.revision}; expected ${expectedRevision}`,
          },
        ],
        current: toAgentChange(latest),
      },
    }
  }

  async function persistAgentChange(
    record: AgentStore.ChangeRequestRecord,
    expectedRevision?: number,
  ): Promise<AgentStore.ChangeRequestRecord | undefined> {
    try {
      await deps.store.saveChangeRequest(record, expectedRevision)
    } catch (cause) {
      if (cause instanceof AgentStore.ConflictError) {
        await reloadAgentChanges()
        return undefined
      }
      throw cause
    }
    agentChanges.set(record.id, record)
    return record
  }

  function agentChangeErrors(spec: AgentSpecContract.Info): FieldError[] {
    const errors: FieldError[] = [...AgentSpecContract.boundViolations(spec)]
    const foreign = foreignReferences(spec, workspaces.workspaceOf("agent", spec.id))
    if (foreign.length) return [...errors, ...foreign]
    if (nameTaken(spec.id, spec.name))
      errors.push({ path: ["name"], message: `An agent named '${spec.name}' already exists` })
    const result = compile(spec)
    if ("errors" in result) errors.push(...result.errors)
    errors.push(...ProviderSwitch.errors(spec, switchApprovals()))
    return errors
  }

  async function openAgentChange(
    agentID: string,
    rawInput: AgentSpecContract.OpenChangeInput,
    actor: Auth.Actor,
  ): Promise<SavedAgentChange | undefined> {
    if (!specs.has(agentID)) return undefined
    requireAgentRead(agentID, actor)
    workspaces.requireBuilder("agent", agentID, actor)
    const parsed = AgentSpecContract.OpenChangeInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const base = versionRecordOfAgent(agentID, parsed.data.baseVersion)
    if (!base)
      return {
        errors: [{ path: ["baseVersion"], message: `Version ${parsed.data.baseVersion} is not a published version` }],
      }
    const now = new Date().toISOString()
    const change: AgentStore.ChangeRequestRecord = {
      id: Id.create("changeRequest"),
      agentID,
      baseVersion: base.version,
      revision: 1,
      state: "open",
      title: parsed.data.title ?? "",
      description: parsed.data.description ?? "",
      spec: structuredClone(base.spec),
      hash: base.hash,
      authorID: actor.id,
      authorName: actor.name,
      review: null,
      createdAt: now,
      updatedAt: now,
    }
    const saved = await persistAgentChange(change)
    if (!saved) return { errors: [{ path: ["id"], message: "The change request could not be saved; retry." }] }
    return { change: toAgentChange(saved) }
  }

  async function updateAgentChange(
    agentID: string,
    changeID: string,
    rawInput: AgentSpecContract.UpdateChangeInput,
    actor: Auth.Actor,
  ): Promise<SavedAgentChange | undefined> {
    const change = agentChangeByID(agentID, changeID)
    if (!change) return undefined
    workspaces.requireBuilder("agent", agentID, actor)
    if (change.authorID !== actor.id) throw new Access.ForbiddenError("Only the author may edit this change request")
    const parsed = AgentSpecContract.UpdateChangeInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = agentChangeConflict(change, parsed.data.expectedRevision)
    if (stale) return stale
    if (change.state === "approved" || change.state === "superseded")
      return { errors: [{ path: ["state"], message: `Change request is already ${change.state}` }] }
    const { expectedRevision: _expected, title, description, ...fields } = parsed.data
    const candidateInput = AgentSpecContract.Info.safeParse({
      ...fields,
      description: description ?? change.spec.description,
      id: agentID,
    })
    if (!candidateInput.success) return { errors: zodErrors(candidateInput.error.issues) }
    const unusable = unusableReferences(candidateInput.data, actor, change.spec)
    if (unusable.length) return { errors: unusable }
    const errors = agentChangeErrors(candidateInput.data)
    if (errors.length) return { errors }
    const now = new Date().toISOString()
    const next: AgentStore.ChangeRequestRecord = {
      ...change,
      revision: change.revision + 1,
      state: change.state === "rejected" ? "open" : change.state,
      title: title === undefined ? change.title : title,
      description: description === undefined ? change.description : description,
      spec: candidateInput.data,
      hash: Hash.agent(candidateInput.data),
      updatedAt: now,
    }
    delete next.conflicts
    const saved = await persistAgentChange(next, change.revision)
    if (!saved) return agentChangeConflictAfterReload(agentID, changeID, change.revision)
    return { change: toAgentChange(saved) }
  }

  async function submitAgentChange(
    agentID: string,
    changeID: string,
    rawInput: AgentSpecContract.ChangeSubmitInput,
    actor: Auth.Actor,
  ): Promise<SavedAgentChange | undefined> {
    const change = agentChangeByID(agentID, changeID)
    if (!change) return undefined
    workspaces.requireBuilder("agent", agentID, actor)
    if (change.authorID !== actor.id) throw new Access.ForbiddenError("Only the author may submit this change request")
    const parsed = AgentSpecContract.ChangeSubmitInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = agentChangeConflict(change, parsed.data.expectedRevision)
    if (stale) return stale
    if (change.state === "approved" || change.state === "superseded")
      return { errors: [{ path: ["state"], message: `Change request is already ${change.state}` }] }
    const now = new Date().toISOString()
    const review = Change.Review.parse({
      id: Id.create("changeReview"),
      changeID: change.id,
      version: change.baseVersion,
      hash: change.hash,
      submitterID: actor.id,
      submitterName: actor.name,
      state: "pending",
      note: parsed.data.note ?? null,
      decisionNote: null,
      reviewerID: null,
      reviewerName: null,
      publishedVersion: null,
      revision: change.revision,
      createdAt: now,
      decidedAt: null,
    })
    const next: AgentStore.ChangeRequestRecord = { ...change, state: "submitted", review, updatedAt: now }
    const saved = await persistAgentChange(next, change.revision)
    if (!saved) return agentChangeConflictAfterReload(agentID, changeID, change.revision)
    return { change: toAgentChange(saved) }
  }

  async function approveAgentChange(
    agentID: string,
    changeID: string,
    rawInput: AgentSpecContract.ChangeDecideInput,
    actor: Auth.Actor,
  ): Promise<SavedAgentChange | undefined> {
    if (!specs.has(agentID)) return undefined
    if (!Access.canDecide(actor)) requireAgentMaintainer(agentID, actor)
    const change = agentChangeByID(agentID, changeID)
    if (!change) return undefined
    const contributors = deps.releaseRule.contributorsOfChange(agentID, change)
    await deps.releaseRule.requireSecondPerson(
      "config.agent.approval_refused",
      actor,
      agentID,
      change.baseVersion,
      change.hash,
      contributors,
    )
    if (change.authorID === actor.id && !Access.isAdmin(actor))
      throw new Access.ForbiddenError("A maintainer other than the author must approve a change request")
    const parsed = AgentSpecContract.ChangeDecideInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = agentChangeConflict(change, parsed.data.expectedRevision)
    if (stale) return stale
    if (change.state !== "submitted")
      return {
        errors: [
          { path: ["state"], message: `Change request is ${change.state}; only submitted changes can be approved` },
        ],
      }
    const review = change.review
    if (!review || review.state !== "pending")
      return { errors: [{ path: ["review"], message: "Submit the change request for review before approving" }] }
    if (review.revision !== change.revision || review.hash !== change.hash)
      return {
        errors: [
          {
            path: ["review"],
            message:
              "The change request changed since this review was submitted; submit the current revision for review",
          },
        ],
      }
    const latest = latestVersionOfAgent(agentID)
    if (!latest || change.baseVersion !== latest.version)
      return {
        errors: [
          {
            path: ["baseVersion"],
            message: `The change request is based on version ${change.baseVersion}; rebase onto the published version first`,
          },
        ],
      }
    if (change.conflicts && change.conflicts.length)
      return {
        errors: [
          { path: ["conflicts"], message: "Resolve the rebase conflicts before publishing this change request" },
        ],
      }
    const spec = structuredClone(change.spec)
    if (spec.id !== agentID)
      return { errors: [{ path: ["spec", "id"], message: "The change request targets another agent" }] }
    const errors = agentChangeErrors(spec)
    if (errors.length) return { errors }
    const others = [...specs.values()].filter((other) => other.id !== agentID)
    const failed = dependentFailure(agentID, spec, publishLabels())
    if (failed) return { errors: [{ path: ["mode"], message: `'${failed}' uses this agent as a subagent` }] }
    const dependents = others.filter((other) => other.subagents.includes(agentID))
    const brokenDependent = dependents.find((other) => "errors" in compile(other, spec))
    if (brokenDependent)
      return {
        errors: [{ path: ["mode"], message: `'${brokenDependent.name}' uses this agent as a subagent` }],
      }
    const frozen = freeze(spec, actor)
    if ("errors" in frozen) return frozen
    let entry: Revision.Entry<AgentSpecContract.Info>
    try {
      entry = await deps.store.saveDraft(agentID, spec, specRevisions.get(agentID))
    } catch (cause) {
      const conflict = await draftConflict(cause, agentID)
      return { errors: conflict.conflict.fields }
    }
    specs.set(agentID, entry.value)
    specRevisions.set(agentID, entry.revision)
    const decisionNote = parsed.data.note ?? null
    const published = await publishVersionFor(entry.value, {
      changelog: decisionNote,
      author: actor.id,
      actor,
      expectedRevision: entry.revision,
      promote: autoPromote(),
      release: frozen.release,
      governance: {
        contributors,
        approval: {
          by: actor.id,
          byName: actor.name,
          at: new Date().toISOString(),
          note: decisionNote,
          source: "change",
        },
      },
    })
    if (!published.ok) {
      if (published.cause instanceof Revision.ConflictError) {
        const conflict = await draftConflict(published.cause, agentID)
        return { errors: conflict.conflict.fields }
      }
      return { errors: [{ path: ["id"], message: message(published.cause) }] }
    }
    refresh()
    const now = new Date().toISOString()
    const approvedReview = Change.Review.parse({
      ...review,
      state: "approved",
      decisionNote,
      reviewerID: actor.id,
      reviewerName: actor.name,
      publishedVersion: published.record.version,
      decidedAt: now,
    })
    const next: AgentStore.ChangeRequestRecord = {
      ...change,
      state: "approved",
      review: approvedReview,
      updatedAt: now,
    }
    const saved = await persistAgentChange(next, change.revision)
    if (!saved) return agentChangeConflictAfterReload(agentID, changeID, change.revision)
    await deps.recordConfig(
      "config.agent.approved",
      actor.id,
      agentID,
      published.record.version,
      published.record.hash,
      contributors,
    )
    return { change: toAgentChange(saved) }
  }

  async function rejectAgentChange(
    agentID: string,
    changeID: string,
    rawInput: AgentSpecContract.ChangeDecideInput,
    actor: Auth.Actor,
  ): Promise<SavedAgentChange | undefined> {
    if (!specs.has(agentID)) return undefined
    if (!Access.canDecide(actor)) requireAgentMaintainer(agentID, actor)
    const change = agentChangeByID(agentID, changeID)
    if (!change) return undefined
    const parsed = AgentSpecContract.ChangeDecideInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = agentChangeConflict(change, parsed.data.expectedRevision)
    if (stale) return stale
    if (change.state !== "submitted")
      return {
        errors: [
          { path: ["state"], message: `Change request is ${change.state}; only submitted changes can be rejected` },
        ],
      }
    const review = change.review
    if (!review || review.state !== "pending")
      return { errors: [{ path: ["review"], message: "Submit the change request for review before rejecting" }] }
    if (review.revision !== change.revision)
      return {
        errors: [
          {
            path: ["review"],
            message:
              "The change request changed since this review was submitted; submit the current revision for review",
          },
        ],
      }
    const now = new Date().toISOString()
    const rejected = Change.Review.parse({
      ...review,
      state: "rejected",
      decisionNote: parsed.data.note ?? null,
      reviewerID: actor.id,
      reviewerName: actor.name,
      decidedAt: now,
    })
    const next: AgentStore.ChangeRequestRecord = {
      ...change,
      state: "rejected",
      review: rejected,
      updatedAt: now,
    }
    const saved = await persistAgentChange(next, change.revision)
    if (!saved) return agentChangeConflictAfterReload(agentID, changeID, change.revision)
    await deps.recordConfig("config.agent.rejected", actor.id, agentID, change.baseVersion, change.hash)
    return { change: toAgentChange(saved) }
  }

  async function rebaseAgentChange(
    agentID: string,
    changeID: string,
    rawInput: AgentSpecContract.ChangeRebaseInput,
    actor: Auth.Actor,
  ): Promise<SavedAgentChange | undefined> {
    const change = agentChangeByID(agentID, changeID)
    if (!change) return undefined
    workspaces.requireBuilder("agent", agentID, actor)
    if (change.authorID !== actor.id) requireAgentMaintainer(agentID, actor)
    const parsed = AgentSpecContract.ChangeRebaseInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = agentChangeConflict(change, parsed.data.expectedRevision)
    if (stale) return stale
    if (change.state === "approved" || change.state === "superseded")
      return { errors: [{ path: ["state"], message: `Change request is already ${change.state}` }] }
    const latest = latestVersionOfAgent(agentID)
    if (!latest)
      return { errors: [{ path: ["baseVersion"], message: "The agent has no published version to rebase onto" }] }
    const base = versionRecordOfAgent(agentID, change.baseVersion)
    if (!base)
      return {
        errors: [{ path: ["baseVersion"], message: `Base version ${change.baseVersion} does not exist` }],
      }
    if (base.version === latest.version) return { change: toAgentChange(change) }
    const merged = ToolboxChanges.merge(base.spec, change.spec, latest.spec)
    const now = new Date().toISOString()
    const next: AgentStore.ChangeRequestRecord = {
      ...change,
      baseVersion: latest.version,
      revision: change.revision + 1,
      spec: merged.spec,
      hash: Hash.agent(merged.spec),
      conflicts: merged.conflicts,
      updatedAt: now,
    }
    const saved = await persistAgentChange(next, change.revision)
    if (!saved) return agentChangeConflictAfterReload(agentID, changeID, change.revision)
    return { change: toAgentChange(saved) }
  }

  return { api, records: () => [...agentChanges.values()] }
}
