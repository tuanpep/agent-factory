export * as DirectoryStore from "./directory-store"

/** The one credential the company directory signs in with. Only its digest is kept. */
export interface Credential {
  tokenHash: string
  createdAt: string
  createdBy: string
  lastUsedAt?: string
}

/** What the directory knows about one account it manages. */
export interface UserLink {
  userID: string
  userName: string
  externalID?: string
  givenName?: string
  familyName?: string
  displayName?: string
  /** Only an account the directory disabled may be enabled by it again. */
  disabledByDirectory: boolean
  /** Only an admin role the directory gave may be taken away by it. */
  grantedAdmin: boolean
  /** Removed by the directory: the account stays, disabled, and the directory no longer sees it. */
  removed: boolean
  createdAt: string
  updatedAt: string
}

/** A directory group and, once an admin connects it, the team and workspace role it gives. */
export interface Group {
  id: string
  displayName: string
  externalID?: string
  teamID?: string
  role?: "viewer" | "builder" | "operator" | "admin"
  createdAt: string
  updatedAt: string
}

/** A change refused because the sync is a dry run. One per subject, so a repeated request is listed once. */
export interface Planned {
  key: string
  action: "create" | "link" | "update" | "disable" | "enable" | "remove" | "group"
  name: string
  userID?: string
  agents: { agentID: string; outcome: "moves" | "pauses"; ownerID?: string }[]
  at: string
}

export interface Store {
  credential(): Promise<Credential | undefined>
  /** Replaces any earlier credential, which stops working at once. */
  putCredential(credential: Credential): Promise<void>
  touchCredential(tokenHash: string, at: string): Promise<void>
  removeCredential(): Promise<boolean>
  users(): Promise<UserLink[]>
  putUser(link: UserLink): Promise<void>
  /** Drops the link and every group membership of a deleted account. */
  removeUser(userID: string): Promise<void>
  groups(): Promise<Group[]>
  putGroup(group: Group): Promise<void>
  removeGroup(id: string): Promise<void>
  /** Every membership, as rows, so a part-wise update of a large group never loses members. */
  members(): Promise<{ groupID: string; userID: string }[]>
  addMembers(groupID: string, userIDs: readonly string[]): Promise<void>
  removeMembers(groupID: string, userIDs: readonly string[]): Promise<void>
  planned(): Promise<Planned[]>
  putPlanned(planned: Planned): Promise<void>
  clearPlanned(): Promise<void>
}

export function memory(): Store {
  let credential: Credential | undefined
  const users = new Map<string, UserLink>()
  const groups = new Map<string, Group>()
  const members = new Map<string, Set<string>>()
  const planned = new Map<string, Planned>()
  const clone = <T>(value: T): T => structuredClone(value)
  return {
    credential: async () => credential && clone(credential),
    putCredential: async (next) => void (credential = clone(next)),
    touchCredential: async (tokenHash, at) => {
      if (credential?.tokenHash === tokenHash) credential.lastUsedAt = at
    },
    removeCredential: async () => {
      const had = credential !== undefined
      credential = undefined
      return had
    },
    users: async () => [...users.values()].map(clone),
    putUser: async (link) => void users.set(link.userID, clone(link)),
    removeUser: async (userID) => {
      users.delete(userID)
      for (const set of members.values()) set.delete(userID)
    },
    groups: async () => [...groups.values()].map(clone).toSorted((a, b) => a.id.localeCompare(b.id)),
    putGroup: async (group) => void groups.set(group.id, clone(group)),
    removeGroup: async (id) => {
      groups.delete(id)
      members.delete(id)
    },
    members: async () => [...members].flatMap(([groupID, set]) => [...set].map((userID) => ({ groupID, userID }))),
    addMembers: async (groupID, userIDs) => {
      const set = members.get(groupID) ?? new Set<string>()
      for (const userID of userIDs) set.add(userID)
      members.set(groupID, set)
    },
    removeMembers: async (groupID, userIDs) => {
      for (const userID of userIDs) members.get(groupID)?.delete(userID)
    },
    planned: async () => [...planned.values()].map(clone).toSorted((a, b) => a.key.localeCompare(b.key)),
    putPlanned: async (entry) => void planned.set(entry.key, clone(entry)),
    clearPlanned: async () => planned.clear(),
  }
}
