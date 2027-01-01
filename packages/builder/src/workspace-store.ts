export * as WorkspaceStore from "./workspace-store"

import type { Workspace } from "@xone/contracts/workspace"
import type { SecretBox } from "./secret-box"

export type ResourceKind =
  | "agent"
  | "toolbox"
  | "registry"
  | "knowledge"
  | "connection"
  | "trigger"
  | "agentKey"
  | "binding"
  | "channel"
  | "run"
  | "session"

export interface WorkspaceRecord {
  id: string
  slug: string
  name: string
  state: Workspace.State
  settings: Workspace.SettingsSubset
  createdAt: string
  updatedAt: string
}

export interface MemberRecord {
  workspaceID: string
  userID: string
  role: Workspace.Role
  createdAt: string
}

export interface TeamRecord {
  id: string
  workspaceID: string
  name: string
  grant: Workspace.Role
  createdAt: string
  updatedAt: string
}

export interface TeamMemberRecord {
  teamID: string
  userID: string
  role: Workspace.TeamRole
}

export interface Placement {
  kind: ResourceKind
  id: string
  workspaceID: string
}

export interface SecretRecord {
  workspaceID: string
  name: string
  sealed: SecretBox.Sealed
  revision: number
  createdAt: string
  updatedAt: string
  lastUsedAt?: string
}

export interface PreferenceRecord {
  userID: string
  workspaceID: string
  pinnedAgentIDs: string[]
  revision: number
}

export interface Store {
  list(): Promise<WorkspaceRecord[]>
  get(id: string): Promise<WorkspaceRecord | undefined>
  bySlug(slug: string): Promise<WorkspaceRecord | undefined>
  create(record: WorkspaceRecord): Promise<void>
  update(record: WorkspaceRecord): Promise<void>
  members(workspaceID: string): Promise<MemberRecord[]>
  membershipsForUser(userID: string): Promise<MemberRecord[]>
  member(workspaceID: string, userID: string): Promise<MemberRecord | undefined>
  putMember(record: MemberRecord): Promise<void>
  removeMember(workspaceID: string, userID: string): Promise<boolean>
  /** Users someone removed from a workspace; the default-membership backfill skips them. */
  removedUsers(): Promise<string[]>
  markRemoved(userID: string): Promise<void>
  teams(workspaceID: string): Promise<TeamRecord[]>
  team(id: string): Promise<TeamRecord | undefined>
  createTeam(record: TeamRecord): Promise<void>
  updateTeam(record: TeamRecord): Promise<void>
  teamMembers(teamID: string): Promise<TeamMemberRecord[]>
  putTeamMember(record: TeamMemberRecord): Promise<void>
  removeTeamMember(teamID: string, userID: string): Promise<boolean>
  removeTeamMembersForUser(workspaceID: string, userID: string): Promise<void>
  place(placement: Placement): Promise<void>
  placement(kind: ResourceKind, id: string): Promise<Placement | undefined>
  placements(kind: ResourceKind, workspaceID?: string): Promise<Placement[]>
  drop(kind: ResourceKind, id: string): Promise<void>
  listSecrets(workspaceID: string): Promise<SecretRecord[]>
  secret(workspaceID: string, name: string): Promise<SecretRecord | undefined>
  putSecret(record: SecretRecord): Promise<void>
  removeSecret(workspaceID: string, name: string): Promise<boolean>
  allSecrets(): Promise<SecretRecord[]>
  preferences(userID: string, workspaceID: string): Promise<PreferenceRecord | undefined>
  putPreferences(record: PreferenceRecord): Promise<void>
  close(): Promise<void>
}

export function memory(): Store {
  const workspaces = new Map<string, WorkspaceRecord>()
  const members = new Map<string, MemberRecord>()
  const teams = new Map<string, TeamRecord>()
  const teamMembers = new Map<string, TeamMemberRecord>()
  const placements = new Map<string, Placement>()
  const secrets = new Map<string, SecretRecord>()
  const preferences = new Map<string, PreferenceRecord>()
  const removed = new Set<string>()
  const clone = <T>(value: T): T => structuredClone(value)
  const memberKey = (workspaceID: string, userID: string) => `${workspaceID}\0${userID}`
  const teamMemberKey = (teamID: string, userID: string) => `${teamID}\0${userID}`
  const placeKey = (kind: ResourceKind, id: string) => `${kind}\0${id}`
  const secretKey = (workspaceID: string, name: string) => `${workspaceID}\0${name}`
  const prefKey = (userID: string, workspaceID: string) => `${userID}\0${workspaceID}`
  return {
    list: async () => [...workspaces.values()].toSorted((a, b) => a.id.localeCompare(b.id)).map(clone),
    get: async (id) => {
      const found = workspaces.get(id)
      return found ? clone(found) : undefined
    },
    bySlug: async (slug) => {
      const found = [...workspaces.values()].find((item) => item.slug === slug)
      return found ? clone(found) : undefined
    },
    create: async (record) => void workspaces.set(record.id, clone(record)),
    update: async (record) => void workspaces.set(record.id, clone(record)),
    members: async (workspaceID) => [...members.values()].filter((item) => item.workspaceID === workspaceID).map(clone),
    membershipsForUser: async (userID) => [...members.values()].filter((item) => item.userID === userID).map(clone),
    member: async (workspaceID, userID) => {
      const found = members.get(memberKey(workspaceID, userID))
      return found ? clone(found) : undefined
    },
    putMember: async (record) => void members.set(memberKey(record.workspaceID, record.userID), clone(record)),
    removeMember: async (workspaceID, userID) => members.delete(memberKey(workspaceID, userID)),
    removedUsers: async () => [...removed],
    markRemoved: async (userID) => void removed.add(userID),
    teams: async (workspaceID) => [...teams.values()].filter((item) => item.workspaceID === workspaceID).map(clone),
    team: async (id) => {
      const found = teams.get(id)
      return found ? clone(found) : undefined
    },
    createTeam: async (record) => void teams.set(record.id, clone(record)),
    updateTeam: async (record) => void teams.set(record.id, clone(record)),
    teamMembers: async (teamID) => [...teamMembers.values()].filter((item) => item.teamID === teamID).map(clone),
    putTeamMember: async (record) => void teamMembers.set(teamMemberKey(record.teamID, record.userID), clone(record)),
    removeTeamMember: async (teamID, userID) => teamMembers.delete(teamMemberKey(teamID, userID)),
    removeTeamMembersForUser: async (workspaceID, userID) => {
      for (const team of teams.values()) {
        if (team.workspaceID === workspaceID) teamMembers.delete(teamMemberKey(team.id, userID))
      }
    },
    place: async (placement) => void placements.set(placeKey(placement.kind, placement.id), clone(placement)),
    placement: async (kind, id) => {
      const found = placements.get(placeKey(kind, id))
      return found ? clone(found) : undefined
    },
    placements: async (kind, workspaceID) =>
      [...placements.values()]
        .filter((item) => item.kind === kind && (workspaceID === undefined || item.workspaceID === workspaceID))
        .map(clone),
    drop: async (kind, id) => void placements.delete(placeKey(kind, id)),
    listSecrets: async (workspaceID) =>
      [...secrets.values()].filter((item) => item.workspaceID === workspaceID).map(clone),
    secret: async (workspaceID, name) => {
      const found = secrets.get(secretKey(workspaceID, name))
      return found ? clone(found) : undefined
    },
    putSecret: async (record) => void secrets.set(secretKey(record.workspaceID, record.name), clone(record)),
    removeSecret: async (workspaceID, name) => secrets.delete(secretKey(workspaceID, name)),
    allSecrets: async () => [...secrets.values()].map(clone),
    preferences: async (userID, workspaceID) => {
      const found = preferences.get(prefKey(userID, workspaceID))
      return found ? clone(found) : undefined
    },
    putPreferences: async (record) => void preferences.set(prefKey(record.userID, record.workspaceID), clone(record)),
    close: async () => {},
  }
}
