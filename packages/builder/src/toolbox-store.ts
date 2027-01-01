export * as ToolboxStore from "./toolbox-store"

import type { McpApp } from "@xone/contracts/mcp-app"
import type { Toolbox } from "@xone/contracts/toolbox"
import type { ToolboxReview } from "@xone/contracts/toolbox-review"

import type { ReleaseApproval } from "./release-approval"

/** Head row of the per-scope `toolbox` table. */
export interface HeadRecord {
  id: string
  name: string
  enabled: boolean
  draftVersion: number
  publishedVersion: number | null
  ownerID: string | null
  envFallback: boolean
  /** Visibility of the toolbox; `private` for maintainers only, `org` for everyone who can propose changes. */
  visibility?: Toolbox.Visibility
  /** An admin's opt-in to showing MCP apps. Written only by `saveApps`; every other write keeps what is stored. */
  apps?: McpApp.Settings
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

/** Immutable body row of `toolbox_version`. `version` is the integer build number. */
export interface VersionRecord {
  id: string
  version: number
  /** Exact published semver; drafts carry no semver. */
  semver?: Toolbox.SemVer | null
  spec: Toolbox.Spec
  hash: string
  status: Toolbox.VersionStatus
  note: string | null
  revertedFrom: number | null
  /** Set when the version is deprecated; it still resolves. */
  deprecatedAt?: string | null
  /** Set when the version is yanked; range resolution skips it. */
  yankedAt?: string | null
  ownerID: string | null
  envFallback: boolean
  createdAt: string
  publishedAt: string | null
  /**
   * An imported draft whose MCP server has not been contacted: it is connected by nothing but a person testing,
   * syncing or publishing it.
   */
  held?: boolean
  /** Who saved this draft. */
  savedBy?: string | null
  /** Who built a published version and who decided it. Absent on versions published before approvals existed. */
  governance?: ReleaseApproval.Governance
  /** The MCP apps of this version's tools, by adapted tool name, pinned with it. */
  apps?: Record<string, McpApp.Resource>
}

export interface SnapshotRecord {
  toolboxID: string
  version: number
  toolName: string
  definition: Toolbox.Snapshot["definition"]
  hash: string
}

export type ReviewRecord = ToolboxReview.Record

/** One user who maintains a toolbox, in the order the toolbox lists them. */
export interface MaintainerRecord {
  toolboxID: string
  userID: string
}

/** A private draft proposed against a published version; approval publishes it. */
export interface ChangeRequestRecord {
  id: string
  toolboxID: string
  baseVersion: number
  revision: number
  state: ToolboxReview.ChangeState
  title: string
  description: string
  spec: Toolbox.Spec
  hash: string
  authorID: string
  authorName: string
  conflicts?: Toolbox.FieldError[]
  createdAt: string
  updatedAt: string
}

/** Head versions a conditional write expects to still find. */
export interface Expected {
  draftVersion: number
  publishedVersion: number | null
  deletedAt: string | null
}

/** Thrown by a store when a conditional head write loses a race or the head moved on. */
export class ConflictError extends Error {
  override name = "ToolboxConflict"
}

export interface State {
  heads: HeadRecord[]
  versions: VersionRecord[]
  snapshots: SnapshotRecord[]
  tests: Toolbox.TestRecord[]
  reviews: ReviewRecord[]
  maintainers: MaintainerRecord[]
  changeRequests: ChangeRequestRecord[]
}

/**
 * Versioned toolbox storage: heads, immutable versions, definition snapshots, tests, reviews, maintainers and change
 * requests.
 */
export interface Store {
  load(): Promise<State>
  head(id: string): Promise<HeadRecord | undefined>
  create(head: HeadRecord, version: VersionRecord): Promise<void>
  save(head: HeadRecord, version: VersionRecord, expected?: Expected): Promise<void>
  publish(
    head: HeadRecord,
    version: VersionRecord,
    snapshots: SnapshotRecord[],
    expected?: Expected,
    review?: ReviewRecord,
  ): Promise<void>
  /** Updates mutable lifecycle fields (semver/deprecated/yanked) on an existing stored version. */
  updateVersion(version: VersionRecord): Promise<void>
  remove(head: HeadRecord): Promise<void>
  /** Replaces a toolbox's maintainers and persists its head (including visibility) without adding a version. */
  saveMaintainers(head: HeadRecord, maintainers: string[]): Promise<void>
  /**
   * Saves a change request. With `expectedRevision`, the stored revision must still match or it throws
   * `ConflictError`; otherwise the record is inserted or replaced by ID.
   */
  saveChangeRequest(record: ChangeRequestRecord, expectedRevision?: number): Promise<void>
  /** Saves a head's MCP apps opt-in, and nothing else of it. */
  saveApps(id: string, apps: McpApp.Settings): Promise<void>
  /** Keeps the HTML of an app by its hash. Saving the same one again changes nothing. Deleted with the toolbox. */
  saveAppResource(toolboxID: string, hash: string, html: string): Promise<void>
  appResource(toolboxID: string, hash: string): Promise<string | undefined>
  addTest(test: Toolbox.TestRecord): Promise<void>
  saveReview(record: ReviewRecord): Promise<void>
  close(): Promise<void>
}

export function memory(): Store {
  const state: State = {
    heads: [],
    versions: [],
    snapshots: [],
    tests: [],
    reviews: [],
    maintainers: [],
    changeRequests: [],
  }
  const clone = <T>(value: T): T => structuredClone(value)
  const resources = new Map<string, string>()
  const storeVersion = (version: VersionRecord): VersionRecord => ({
    ...clone(version),
    semver: version.status === "draft" ? null : (version.semver ?? null),
    deprecatedAt: version.deprecatedAt ?? null,
    yankedAt: version.yankedAt ?? null,
  })
  const putHead = (head: HeadRecord) => {
    const index = state.heads.findIndex((entry) => entry.id === head.id)
    const previous = index >= 0 ? state.heads[index] : undefined
    const stored = clone(head)
    delete stored.apps
    if (previous?.apps) stored.apps = previous.apps
    stored.visibility = head.visibility ?? previous?.visibility ?? "private"
    if (index >= 0) state.heads[index] = stored
    else state.heads.push(stored)
  }
  const putReview = (record: ReviewRecord) => {
    const index = state.reviews.findIndex((entry) => entry.id === record.id)
    if (index >= 0) state.reviews[index] = clone(record)
    else state.reviews.push(clone(record))
  }
  const putChangeRequest = (record: ChangeRequestRecord) => {
    const index = state.changeRequests.findIndex((entry) => entry.id === record.id)
    const stored = clone(record)
    if (index >= 0) {
      stored.createdAt = state.changeRequests[index]!.createdAt
      state.changeRequests[index] = stored
    } else state.changeRequests.push(stored)
  }
  const checkExpected = (id: string, expected?: Expected) => {
    if (!expected) return
    const existing = state.heads.find((entry) => entry.id === id)
    if (
      !existing ||
      existing.draftVersion !== expected.draftVersion ||
      existing.publishedVersion !== expected.publishedVersion ||
      existing.deletedAt !== expected.deletedAt
    )
      throw new ConflictError(`Toolbox ${id} changed while saving`)
  }
  return {
    load: async () => clone(state),
    head: async (id) => {
      const found = state.heads.find((entry) => entry.id === id)
      return found ? clone(found) : undefined
    },
    async create(head, version) {
      putHead(head)
      state.versions.push(storeVersion(version))
    },
    async save(head, version, expected) {
      checkExpected(head.id, expected)
      putHead(head)
      state.versions.push(storeVersion(version))
    },
    async publish(head, version, snapshots, expected, review) {
      checkExpected(head.id, expected)
      putHead(head)
      state.versions.push(storeVersion(version))
      state.snapshots.push(...clone(snapshots))
      if (review) putReview(review)
    },
    async updateVersion(version) {
      const index = state.versions.findIndex((entry) => entry.id === version.id && entry.version === version.version)
      if (index < 0) throw new Error(`Toolbox ${version.id} version ${version.version} does not exist`)
      state.versions[index] = storeVersion(version)
    },
    async remove(head) {
      putHead(head)
      for (const key of resources.keys()) if (key.startsWith(`${head.id}/`)) resources.delete(key)
    },
    async saveApps(id, apps) {
      const head = state.heads.find((entry) => entry.id === id)
      if (!head) throw new ConflictError(`Toolbox ${id} changed while saving`)
      head.apps = clone(apps)
    },
    async saveAppResource(toolboxID, hash, html) {
      resources.set(`${toolboxID}/${hash}`, html)
    },
    appResource: async (toolboxID, hash) => resources.get(`${toolboxID}/${hash}`),
    async saveMaintainers(head, maintainers) {
      putHead(head)
      const unique = [...new Set(maintainers)]
      state.maintainers = [
        ...state.maintainers.filter((entry) => entry.toolboxID !== head.id),
        ...unique.map((userID) => ({ toolboxID: head.id, userID })),
      ]
    },
    async saveChangeRequest(record, expectedRevision) {
      if (expectedRevision !== undefined) {
        const existing = state.changeRequests.find((entry) => entry.id === record.id)
        if (!existing || existing.revision !== expectedRevision)
          throw new ConflictError(`Change request ${record.id} changed while saving`)
      }
      putChangeRequest(record)
    },
    async addTest(test) {
      state.tests.push(clone(test))
    },
    async saveReview(record) {
      putReview(record)
    },
    close: async () => {},
  }
}
