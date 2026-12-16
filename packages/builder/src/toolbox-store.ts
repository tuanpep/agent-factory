export * as ToolboxStore from "./toolbox-store"

import { Toolbox } from "@xone/contracts/toolbox"

/** Head row of the per-scope `toolbox` table. */
export interface HeadRecord {
  id: string
  name: string
  enabled: boolean
  draftVersion: number
  publishedVersion: number | null
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

/** Immutable body row of `toolbox_version`. */
export interface VersionRecord {
  id: string
  version: number
  spec: Toolbox.Spec
  hash: string
  status: Toolbox.VersionStatus
  note: string | null
  revertedFrom: number | null
  createdAt: string
  publishedAt: string | null
}

export interface SnapshotRecord {
  toolboxID: string
  version: number
  toolName: string
  definition: Toolbox.Snapshot["definition"]
  hash: string
}

export interface State {
  heads: HeadRecord[]
  versions: VersionRecord[]
  snapshots: SnapshotRecord[]
  tests: Toolbox.TestRecord[]
}

/** Versioned toolbox storage: heads, immutable versions, definition snapshots and test records. */
export interface Store {
  load(): Promise<State>
  create(head: HeadRecord, version: VersionRecord): Promise<void>
  save(head: HeadRecord, version: VersionRecord): Promise<void>
  publish(head: HeadRecord, version: VersionRecord, snapshots: SnapshotRecord[]): Promise<void>
  remove(head: HeadRecord): Promise<void>
  addTest(test: Toolbox.TestRecord): Promise<void>
  close(): Promise<void>
}

export function memory(): Store {
  const state: State = { heads: [], versions: [], snapshots: [], tests: [] }
  const clone = <T>(value: T): T => structuredClone(value)
  const putHead = (head: HeadRecord) => {
    const index = state.heads.findIndex((entry) => entry.id === head.id)
    if (index >= 0) state.heads[index] = clone(head)
    else state.heads.push(clone(head))
  }
  return {
    load: async () => clone(state),
    async create(head, version) {
      putHead(head)
      state.versions.push(clone(version))
    },
    async save(head, version) {
      putHead(head)
      state.versions.push(clone(version))
    },
    async publish(head, version, snapshots) {
      putHead(head)
      state.versions.push(clone(version))
      state.snapshots.push(...clone(snapshots))
    },
    async remove(head) {
      putHead(head)
    },
    async addTest(test) {
      state.tests.push(clone(test))
    },
    close: async () => {},
  }
}
