export * as AgentStore from "./agent-store"

import type { AgentRelease } from "@xone/contracts/agent-release"
import type { AgentTemplate } from "@xone/contracts/agent-template"
import { AgentSpec } from "@xone/contracts/agent-spec"
import type { Change } from "@xone/contracts/change"
import type { Memory } from "@xone/contracts/memory"
import type { Release } from "@xone/contracts/release"

import { Hash } from "./hash"
import { ReleaseApproval } from "./release-approval"
import { Revision } from "./revision"

/** One immutable published version of an agent. */
export interface VersionRecord {
  agentID: string
  version: number
  spec: AgentSpec.Info
  hash: string
  changelog: string | null
  author: string
  createdAt: string
  /** Absent on versions published before releases existed. */
  release?: Release.Info
  /** Who built the version and who decided it. Absent on versions published before approvals existed. */
  governance?: ReleaseApproval.Governance
}

/** One draft save by a person, so a later version knows who changed it. */
export interface Editor {
  userID: string
  revision: number
}

/** Who publishes a version and when it must still match the head revision the caller read. */
export interface PublishOptions {
  author: string
  changelog?: string | null
  expectedRevision?: number
  /** Stored with the version, in one write. Its root hash must be the draft's. */
  release?: Pick<Release.Info, "digest" | "manifest">
  /** Stored with the version, in one write. */
  governance?: ReleaseApproval.Governance
}

/** A proposed instruction change opened by memory extraction; never mutates the agent head or published versions. */
export type InstructionDraftRecord = Memory.InstructionDraft

/** Evidence for opening or merging an instruction draft proposal. */
export interface ProposeInstructionInput {
  text: string
  evidenceRunIDs: readonly string[]
  now?: Date
}

/** The editable draft row of an agent, separate from its immutable versions. */
export interface DraftRecord {
  agentID: string
  revision: number
  hash: string
  spec: AgentSpec.Info
  labels: Record<string, number>
  createdAt: string
  updatedAt: string
}

/** Compare-and-swap the label's current target: a version, or null when it must not exist yet. */
export interface PromoteOptions {
  expectedVersion?: number | null
  reason?: string
  /** Routing weight for new sessions; omitted keeps the current weight and `0` removes it. */
  weight?: number
  /** Compare-and-swap on how often the label has moved. */
  expectedRevision?: number
  /** Who moved it, and on what evidence, for the release history. */
  actor?: string
  reportID?: string
  restored?: boolean
}

/** Where agent definitions live. Names are unique, ignoring case. */
export interface Store {
  /** Oldest first: the first primary agent is the default. */
  list(): Promise<AgentSpec.Info[]>
  /** The same definitions with the optimistic revision each was read at. */
  entries(): Promise<Revision.Entry<AgentSpec.Info>[]>
  /** `personalOwnerID` makes it a personal agent, whose name is unique only among that person's. */
  create(spec: AgentSpec.Info, personalOwnerID?: string): Promise<Revision.Entry<AgentSpec.Info>>
  /**
   * Makes a personal agent shared on the same ID, with `spec` as its draft. Its labels, release history, reports,
   * change requests and instruction drafts go, because they hold what its owner worked on. Versions stay.
   */
  share(spec: AgentSpec.Info, expectedRevision: number): Promise<Revision.Entry<AgentSpec.Info>>
  /** Each personal agent and its owner, retired ones included: their runs stay private. */
  personalOwners(): Promise<[agentID: string, ownerID: string][]>
  /** Compare-and-swap on `expectedRevision`; throws `Revision.ConflictError` with the latest entry when stale. */
  update(spec: AgentSpec.Info, expectedRevision: number): Promise<Revision.Entry<AgentSpec.Info>>
  /** Saves the draft spec without publishing a version. Compare-and-swap when `expectedRevision` is given. */
  saveDraft(agentID: string, spec: AgentSpec.Info, expectedRevision?: number): Promise<Revision.Entry<AgentSpec.Info>>
  /** Records that a person saved the draft revision. */
  recordEditor(agentID: string, editor: Editor): Promise<void>
  /** Every recorded draft save, oldest revision first. */
  editors(agentID: string): Promise<Editor[]>
  /**
   * Replaces a version's governance record, and nothing else of the version. Refused, returning false, when it already
   * holds a decision by someone else that counts.
   */
  decideVersion(agentID: string, version: number, governance: ReleaseApproval.Governance): Promise<boolean>
  /** The draft row with its labels, or undefined when the agent does not exist. */
  draft(agentID: string): Promise<DraftRecord | undefined>
  /** Retires the agent. Versions, labels and approvals stay stored. */
  remove(id: string): Promise<void>
  /** Oldest first. */
  versions(agentID: string): Promise<VersionRecord[]>
  version(agentID: string, version: number): Promise<VersionRecord | undefined>
  /** Appends an immutable snapshot of the agent's current draft spec and moves `latest` to it. */
  publish(agentID: string, options: PublishOptions): Promise<VersionRecord>
  /**
   * Opens or merges a pending draft proposal that would append `text` to the agent's instructions.
   * Same normalized text on one agent merges evidence runs; the agent head and published versions are never changed.
   */
  proposeInstruction(agentID: string, input: ProposeInstructionInput): Promise<InstructionDraftRecord>
  /** Pending and decided instruction drafts for one agent, oldest first. */
  instructionDrafts(agentID: string): Promise<InstructionDraftRecord[]>
  instructionDraft(agentID: string, id: string): Promise<InstructionDraftRecord | undefined>
  /** Label to version pointers, empty when none. */
  labels(agentID: string): Promise<Record<string, number>>
  /** The version a label points to, or undefined when the label is absent. */
  label(agentID: string, label: string): Promise<number | undefined>
  /** Positive label routing weights for new sessions, keyed by label; empty when routing is off. */
  routing(agentID: string): Promise<Record<string, number>>
  /**
   * Moves or creates a label pointer to a published version. A movement (another version, or one on evidence) appends
   * to the release history in the same write.
   */
  promote(agentID: string, label: string, version: number, options?: PromoteOptions): Promise<AgentSpec.LabelTarget>
  /** Every label movement of one agent, oldest first. */
  releaseHistory(agentID: string): Promise<AgentRelease.Movement[]>
  /** Undefined when the agent has no release policy, the default. */
  releasePolicy(agentID: string): Promise<AgentRelease.Policy | undefined>
  /** Undefined removes it. */
  saveReleasePolicy(agentID: string, policy: AgentRelease.Policy | undefined): Promise<void>
  /** Reports are immutable and go only with their agent. */
  saveReleaseReport(report: AgentRelease.Report): Promise<void>
  /** Newest first. */
  releaseReports(agentID: string): Promise<AgentRelease.Report[]>
  releaseReport(agentID: string, id: string): Promise<AgentRelease.Report | undefined>
  /** Agent templates, oldest first. They belong to no agent and outlive the one they were copied from. */
  templates(): Promise<AgentTemplate.Record[]>
  createTemplate(template: AgentTemplate.Record): Promise<void>
  /** False when there is no such template. */
  removeTemplate(id: string): Promise<boolean>
  /** Stored maintainers for one agent, oldest first by list order. */
  maintainers(agentID: string): Promise<string[]>
  /** Replaces an agent's maintainers. */
  saveMaintainers(agentID: string, maintainers: string[]): Promise<void>
  /** Every agent change request, regardless of agent. */
  changeRequests(): Promise<ChangeRequestRecord[]>
  /** Saves a change request; with `expectedRevision`, the stored revision must still match. */
  saveChangeRequest(record: ChangeRequestRecord, expectedRevision?: number): Promise<void>
  /** Records the label routing split a new session was assigned to. */
  recordSessionLabel(sessionID: string, label: string): Promise<void>
  /** The routing split recorded for a session, when any. */
  sessionLabel(sessionID: string): Promise<string | undefined>
  /** Routing splits for several sessions keyed by session ID. */
  sessionLabels(sessionIDs: readonly string[]): Promise<Record<string, string>>
  /** Removes a session's recorded routing split. */
  deleteSessionLabel(sessionID: string): Promise<void>
  close(): Promise<void>
}

/** One user who maintains an agent, in the order the agent lists them. */
export interface MaintainerRecord {
  agentID: string
  userID: string
}

/** A private draft proposed against a published agent version; approval publishes it. */
export interface ChangeRequestRecord {
  id: string
  agentID: string
  baseVersion: number
  revision: number
  state: Change.State
  title: string
  description: string
  spec: AgentSpec.Info
  hash: string
  authorID: string
  authorName: string
  review: Change.Review | null
  conflicts?: Change.FieldError[]
  createdAt: string
  updatedAt: string
}

/** The release a new version is stored with, bound to the draft revision it is published from. */
export function releaseOf(
  revision: number,
  spec: AgentSpec.Info,
  options: PublishOptions,
): Pick<VersionRecord, "release"> {
  if (!options.release) return {}
  if (options.release.manifest.agent.hash !== Hash.agent(spec))
    throw new Revision.ConflictError(`Agent ${spec.id} changed while publishing`, { value: spec, revision })
  return { release: structuredClone({ ...options.release, revision }) }
}

/** The history entry a label write appends, or undefined when nothing moved. */
export function movementOf(
  agentID: string,
  label: string,
  version: number,
  previousVersion: number | undefined,
  revision: number,
  options: PromoteOptions,
): AgentRelease.Movement | undefined {
  if (previousVersion === version && options.reportID === undefined) return undefined
  return {
    agentID,
    label,
    revision: revision + 1,
    version,
    previousVersion: previousVersion ?? null,
    actor: options.actor ?? "system",
    ...(options.reportID === undefined ? {} : { reportID: options.reportID }),
    ...(options.reason === undefined ? {} : { reason: options.reason }),
    ...(options.restored ? { restored: true } : {}),
    createdAt: new Date().toISOString(),
  }
}

/** Thrown by the store when a change request write loses a revision race. */
export class ConflictError extends Error {
  override name = "AgentChangeConflict"
}

/** Stable draft id for one agent + normalized instruction text. */
export function instructionDraftId(agentID: string, text: string) {
  return Hash.sha256({ agentID, text: normalizeInstruction(text) }).slice(0, 32)
}

export function normalizeInstruction(text: string) {
  return text.replace(/\s+/g, " ").trim()
}

/** In-memory adapter: tests, when nothing should be kept. */
export function memory(): Store {
  const records = new Map<string, { value: AgentSpec.Info; revision: number; createdAt: string; updatedAt: string }>()
  const history = new Map<string, VersionRecord[]>()
  const labels = new Map<string, Map<string, number>>()
  const routing = new Map<string, Map<string, number>>()
  const sessionLabelMap = new Map<string, string>()
  const drafts = new Map<string, InstructionDraftRecord[]>()
  const maintainerRecords = new Map<string, string[]>()
  const changeRecords = new Map<string, ChangeRequestRecord>()
  const movements = new Map<string, AgentRelease.Movement[]>()
  const releasePolicies = new Map<string, AgentRelease.Policy>()
  const templateRecords = new Map<string, AgentTemplate.Record>()
  const reports = new Map<string, AgentRelease.Report[]>()
  const retired = new Set<string>()
  const owners = new Map<string, string>()
  const editorLog = new Map<string, Editor[]>()
  const live = (id: string) => records.has(id) && !retired.has(id)
  const clone = (entry: { value: AgentSpec.Info; revision: number }): Revision.Entry<AgentSpec.Info> => ({
    value: structuredClone(entry.value),
    revision: entry.revision,
  })
  const cloneVersion = (record: VersionRecord): VersionRecord => structuredClone(record)
  const cloneDraft = (record: InstructionDraftRecord): InstructionDraftRecord => structuredClone(record)
  const cloneLabels = (agentID: string): Record<string, number> =>
    Object.fromEntries([...(labels.get(agentID)?.entries() ?? [])].toSorted(([a], [b]) => a.localeCompare(b)))
  const cloneRouting = (agentID: string): Record<string, number> =>
    Object.fromEntries([...(routing.get(agentID)?.entries() ?? [])].toSorted(([a], [b]) => a.localeCompare(b)))
  const setLabel = (agentID: string, label: string, version: number) => {
    const pointers = labels.get(agentID) ?? new Map<string, number>()
    pointers.set(label, version)
    labels.set(agentID, pointers)
  }
  const setRouting = (agentID: string, label: string, weight: number) => {
    const weights = routing.get(agentID) ?? new Map<string, number>()
    if (weight === 0) weights.delete(label)
    else weights.set(label, weight)
    if (weights.size) routing.set(agentID, weights)
    else routing.delete(agentID)
  }
  return {
    list: async () =>
      [...records.entries()].filter(([id]) => !retired.has(id)).map(([, entry]) => structuredClone(entry.value)),
    entries: async () => [...records.entries()].filter(([id]) => !retired.has(id)).map(([, entry]) => clone(entry)),
    personalOwners: async () => [...owners],
    async share(spec, expectedRevision) {
      const current = live(spec.id) ? records.get(spec.id) : undefined
      if (!current || current.revision !== expectedRevision || !owners.has(spec.id))
        throw new Revision.ConflictError(`Agent ${spec.id} changed while saving`, current ? clone(current) : undefined)
      const next = {
        value: structuredClone(spec),
        revision: current.revision + 1,
        createdAt: current.createdAt,
        updatedAt: new Date().toISOString(),
      }
      records.set(spec.id, next)
      owners.delete(spec.id)
      for (const map of [labels, routing, movements, reports, drafts, releasePolicies]) map.delete(spec.id)
      for (const [id, change] of changeRecords) if (change.agentID === spec.id) changeRecords.delete(id)
      return clone(next)
    },
    async create(spec, personalOwnerID) {
      if (personalOwnerID) owners.set(spec.id, personalOwnerID)
      const now = new Date().toISOString()
      const entry = { value: structuredClone(spec), revision: 1, createdAt: now, updatedAt: now }
      records.set(spec.id, entry)
      return clone(entry)
    },
    async update(spec, expectedRevision) {
      const current = live(spec.id) ? records.get(spec.id) : undefined
      if (!current || current.revision !== expectedRevision) {
        throw new Revision.ConflictError(`Agent ${spec.id} changed while saving`, current ? clone(current) : undefined)
      }
      const next = {
        value: structuredClone(spec),
        revision: current.revision + 1,
        createdAt: current.createdAt,
        updatedAt: new Date().toISOString(),
      }
      records.set(spec.id, next)
      return clone(next)
    },
    async saveDraft(agentID, spec, expectedRevision) {
      const current = live(agentID) ? records.get(agentID) : undefined
      if (!current) throw new Revision.ConflictError(`Agent ${agentID} does not exist`)
      if (expectedRevision !== undefined && current.revision !== expectedRevision) {
        throw new Revision.ConflictError(`Agent ${agentID} changed while saving`, clone(current))
      }
      const next = {
        value: structuredClone({ ...spec, id: agentID }),
        revision: current.revision + 1,
        createdAt: current.createdAt,
        updatedAt: new Date().toISOString(),
      }
      records.set(agentID, next)
      return clone(next)
    },
    async recordEditor(agentID, editor) {
      editorLog.set(agentID, [...(editorLog.get(agentID) ?? []), { ...editor }])
    },
    editors: async (agentID) =>
      structuredClone(editorLog.get(agentID) ?? []).toSorted((a, b) => a.revision - b.revision),
    async decideVersion(agentID, version, governance) {
      const record = history.get(agentID)?.find((entry) => entry.version === version)
      if (!record || ReleaseApproval.approved(record.governance)) return false
      record.governance = structuredClone(governance)
      return true
    },
    async draft(agentID) {
      const current = live(agentID) ? records.get(agentID) : undefined
      if (!current) return undefined
      return {
        agentID,
        revision: current.revision,
        hash: Hash.agent(current.value),
        spec: structuredClone(current.value),
        labels: cloneLabels(agentID),
        createdAt: current.createdAt,
        updatedAt: current.updatedAt,
      }
    },
    async remove(id) {
      if (records.has(id)) retired.add(id)
    },
    versions: async (agentID) =>
      (history.get(agentID) ?? []).map(cloneVersion).toSorted((a, b) => a.version - b.version),
    async version(agentID, version) {
      const found = history.get(agentID)?.find((record) => record.version === version)
      return found && cloneVersion(found)
    },
    async publish(agentID, options) {
      const current = live(agentID) ? records.get(agentID) : undefined
      if (!current) throw new Revision.ConflictError(`Agent ${agentID} does not exist`)
      if (options.expectedRevision !== undefined && current.revision !== options.expectedRevision) {
        throw new Revision.ConflictError(`Agent ${agentID} changed while saving`, clone(current))
      }
      const spec = structuredClone(current.value)
      const list = history.get(agentID) ?? []
      const record: VersionRecord = {
        agentID,
        version: Math.max(0, ...list.map((entry) => entry.version)) + 1,
        spec,
        hash: Hash.agent(spec),
        changelog: options.changelog ?? null,
        author: options.author,
        createdAt: new Date().toISOString(),
        ...releaseOf(current.revision, spec, options),
        ...(options.governance ? { governance: structuredClone(options.governance) } : {}),
      }
      list.push(record)
      history.set(agentID, list)
      setLabel(agentID, "latest", record.version)
      return cloneVersion(record)
    },
    async proposeInstruction(agentID, input) {
      const text = normalizeInstruction(input.text).slice(0, 500)
      if (!text) throw new Error("Instruction draft text is empty")
      const runIDs = [...new Set(input.evidenceRunIDs.map((id) => id.trim()).filter(Boolean))]
      if (!runIDs.length) throw new Error("Instruction draft needs at least one evidence run")
      const id = instructionDraftId(agentID, text)
      const now = (input.now ?? new Date()).toISOString()
      const list = drafts.get(agentID) ?? []
      const existing = list.find((entry) => entry.id === id)
      if (existing) {
        const evidenceRunIDs = [...existing.evidenceRunIDs]
        for (const runID of runIDs) {
          if (!evidenceRunIDs.includes(runID)) evidenceRunIDs.push(runID)
        }
        const next: InstructionDraftRecord = {
          ...existing,
          text,
          evidenceRunIDs,
          updatedAt: now,
        }
        drafts.set(
          agentID,
          list.map((entry) => (entry.id === id ? next : entry)),
        )
        return cloneDraft(next)
      }
      const created: InstructionDraftRecord = {
        id,
        agentID,
        text,
        evidenceRunIDs: runIDs,
        status: "pending",
        createdAt: now,
        updatedAt: now,
      }
      list.push(created)
      drafts.set(agentID, list)
      return cloneDraft(created)
    },
    instructionDrafts: async (agentID) =>
      (drafts.get(agentID) ?? [])
        .map(cloneDraft)
        .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)),
    async instructionDraft(agentID, id) {
      const found = drafts.get(agentID)?.find((entry) => entry.id === id)
      return found && cloneDraft(found)
    },
    labels: async (agentID) => cloneLabels(agentID),
    async label(agentID, label) {
      return labels.get(agentID)?.get(label)
    },
    routing: async (agentID) => cloneRouting(agentID),
    async promote(agentID, label, version, options = {}) {
      if (!records.has(agentID)) throw new Revision.ConflictError(`Agent ${agentID} does not exist`)
      if (!history.get(agentID)?.some((record) => record.version === version)) {
        throw new Error(`Agent ${agentID} has no published version ${version}`)
      }
      if (options.weight !== undefined && (!Number.isInteger(options.weight) || options.weight < 0)) {
        throw new Error("Routing weight must be a non-negative integer")
      }
      const current = labels.get(agentID)?.get(label)
      const expected = options.expectedVersion
      if (expected !== undefined && (expected === null ? current !== undefined : current !== expected)) {
        throw new Revision.ConflictError(
          `Label ${label} on agent ${agentID} changed while saving`,
          current === undefined ? undefined : { value: { label, version: current }, revision: current },
        )
      }
      const moved = movements.get(agentID) ?? []
      const revision = moved.filter((entry) => entry.label === label).length
      if (options.expectedRevision !== undefined && options.expectedRevision !== revision) {
        throw new Revision.ConflictError(
          `Label ${label} on agent ${agentID} changed while saving`,
          current === undefined ? undefined : { value: { label, version: current }, revision: current },
        )
      }
      const movement = movementOf(agentID, label, version, current, revision, options)
      if (movement) movements.set(agentID, [...moved, movement])
      setLabel(agentID, label, version)
      if (options.weight !== undefined) setRouting(agentID, label, options.weight)
      return AgentSpec.LabelTarget.parse({ label, version })
    },
    releaseHistory: async (agentID) => structuredClone(movements.get(agentID) ?? []),
    templates: async () =>
      [...templateRecords.values()]
        .toSorted((a, b) => a.id.localeCompare(b.id))
        .map((record) => structuredClone(record)),
    createTemplate: async (record) => void templateRecords.set(record.id, structuredClone(record)),
    removeTemplate: async (id) => templateRecords.delete(id),
    releasePolicy: async (agentID) => structuredClone(releasePolicies.get(agentID)),
    async saveReleasePolicy(agentID, policy) {
      if (policy) releasePolicies.set(agentID, structuredClone(policy))
      else releasePolicies.delete(agentID)
    },
    async saveReleaseReport(report) {
      reports.set(report.agentID, [structuredClone(report), ...(reports.get(report.agentID) ?? [])])
    },
    releaseReports: async (agentID) => structuredClone(reports.get(agentID) ?? []),
    async releaseReport(agentID, id) {
      return structuredClone(reports.get(agentID)?.find((report) => report.id === id))
    },
    maintainers: async (agentID) => [...(maintainerRecords.get(agentID) ?? [])],
    async saveMaintainers(agentID, maintainers) {
      maintainerRecords.set(agentID, [...new Set(maintainers)])
    },
    changeRequests: async () => [...changeRecords.values()].map((record) => structuredClone(record)),
    async saveChangeRequest(record, expectedRevision) {
      if (expectedRevision !== undefined) {
        const existing = changeRecords.get(record.id)
        if (!existing || existing.revision !== expectedRevision)
          throw new ConflictError(`Change request ${record.id} changed while saving`)
      }
      changeRecords.set(record.id, structuredClone(record))
    },
    async recordSessionLabel(sessionID, label) {
      sessionLabelMap.set(sessionID, label)
    },
    async sessionLabel(sessionID) {
      return sessionLabelMap.get(sessionID)
    },
    async sessionLabels(sessionIDs) {
      const found: Record<string, string> = {}
      for (const id of sessionIDs) {
        const label = sessionLabelMap.get(id)
        if (label !== undefined) found[id] = label
      }
      return found
    },
    async deleteSessionLabel(sessionID) {
      sessionLabelMap.delete(sessionID)
    },
    close: async () => {},
  }
}
