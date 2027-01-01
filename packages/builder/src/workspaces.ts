export * as Workspaces from "./workspaces"

import { AsyncLocalStorage } from "node:async_hooks"

import type { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"
import type { Secret } from "@xone/contracts/secret"
import type { Settings } from "@xone/contracts/settings"
import { Workspace } from "@xone/contracts/workspace"

import { Access } from "./access"
import type { AuditStore } from "./audit-store"
import { Revision } from "./revision"
import { SecretBox } from "./secret-box"
import type { WorkspaceStore } from "./workspace-store"

export const DEFAULT_SLUG = "default"

export interface Account {
  id: string
  name: string
  email: string
  role: Auth.Role
  disabled: boolean
  service?: boolean
}

export interface ReadableRun {
  id: string
  userID?: string
  agentID?: string
  sessionID?: string | null
  parentRunID?: string | null
  createdAt?: string
}

export interface Deps {
  store: WorkspaceStore.Store
  audit: AuditStore.Store
  settings: () => Settings.Info
  accounts: () => Promise<Account[]>
  /** User ids that maintain any agent, toolbox, or registry item. */
  maintainers: () => Iterable<string>
  secretBox?: SecretBox.Box
  /** Team memberships that follow the company directory. They exist beside the hand-made ones, never in them. */
  directory?: () => Promise<{ teamID: string; userID: string; role: Workspace.Role }[]>
  /** Each personal agent and its owner. It applies with isolation on or off. */
  personalOwners?: ReadonlyMap<string, string>
  /** For a run of a project conversation, whether this person is a member. Undefined for every other run. */
  projectMember?: (run: ReadableRun, userID: string) => boolean | undefined
  now?: () => string
  /** A run from before its agent was shared, which is its creator's alone. */
  sealedRun?: (run: ReadableRun, userID: string) => boolean
}

export interface Service {
  refresh(): Promise<void>
  enforced(): boolean
  defaultID(): string
  list(actor: Auth.Actor): Promise<Workspace.Info[]>
  get(workspaceID: string, actor: Auth.Actor): Promise<Workspace.Info | undefined>
  create(input: Workspace.CreateInput, actor: Auth.Actor): Promise<Workspace.Info>
  update(workspaceID: string, input: Workspace.UpdateInput, actor: Auth.Actor): Promise<Workspace.Info | undefined>
  archive(workspaceID: string, actor: Auth.Actor): Promise<Workspace.Info | undefined>
  me(user: Auth.User): Promise<Workspace.Me>
  members(workspaceID: string, actor: Auth.Actor): Promise<Workspace.Member[] | undefined>
  setMembers(workspaceID: string, input: Workspace.MembersInput, actor: Auth.Actor): Promise<Workspace.Member[]>
  addMember(workspaceID: string, userID: string, role: Workspace.Role, actor: Auth.Actor | null): Promise<void>
  joinDefault(userID: string, role: Workspace.Role): Promise<void>
  removeUser(userID: string): Promise<void>
  teams(workspaceID: string, actor: Auth.Actor): Promise<Workspace.TeamDetail[] | undefined>
  createTeam(workspaceID: string, input: Workspace.TeamCreateInput, actor: Auth.Actor): Promise<Workspace.TeamDetail>
  team(teamID: string, actor: Auth.Actor): Promise<Workspace.TeamDetail | undefined>
  updateTeam(
    teamID: string,
    input: Workspace.TeamUpdateInput,
    actor: Auth.Actor,
  ): Promise<Workspace.TeamDetail | undefined>
  roleOf(workspaceID: string, actor: Auth.Actor): Workspace.Role | undefined
  inWorkspace(workspaceID: string, actor: Auth.Actor): boolean
  requireRole(workspaceID: string, actor: Auth.Actor, minimum: Workspace.Role): void
  hides(kind: WorkspaceStore.ResourceKind, id: string, actor: Auth.Actor): boolean
  /**
   * Refuses a write to a resource unless the caller is at least a builder in its workspace. Maintainer and owner
   * checks still apply. Does nothing while isolation is off.
   */
  requireBuilder(kind: WorkspaceStore.ResourceKind, id: string, actor: Auth.Actor): void
  workspaceOf(kind: WorkspaceStore.ResourceKind, id: string): string
  place(kind: WorkspaceStore.ResourceKind, id: string, workspaceID?: string): Promise<void>
  drop(kind: WorkspaceStore.ResourceKind, id: string): Promise<void>
  backfill(kind: WorkspaceStore.ResourceKind, ids: readonly string[]): Promise<void>
  visible(kind: WorkspaceStore.ResourceKind, ids: readonly string[], actor: Auth.Actor, workspaceID?: string): string[]
  targetWorkspace(actor: Auth.Actor, requested?: string): string
  /** The workspace a new resource goes into; refuses before anything is stored. */
  creationWorkspace(actor: Auth.Actor): string
  /** Keeps the entries whose resource belongs to the listed workspace. */
  scoped<T>(
    kind: WorkspaceStore.ResourceKind,
    entries: readonly T[],
    idOf: (entry: T) => string,
    actor: Auth.Actor | undefined,
    workspaceID?: string,
  ): T[]
  /**
   * Whether one of the caller's own records is in reach: in a workspace they belong to, narrowed to the requested
   * workspace when the request names one.
   */
  reach(kind: WorkspaceStore.ResourceKind, actor: Auth.Actor, workspaceID?: string): (id: string) => boolean
  /** The agents whose runs and sessions a list covers, as a filter stores can apply before paging. */
  agentScope(actor: Auth.Actor, workspaceID?: string): { agentIDs: string[]; exclude: boolean } | undefined
  assertWritable(workspaceID: string): void
  mayRun(agentID: string, actor: Auth.Actor | undefined): boolean
  mayReadRun(run: ReadableRun, actor: Auth.Actor): boolean
  mayAuditRun(run: ReadableRun, actor: Auth.Actor): boolean
  mayOperateRuns(actor: Auth.Actor, workspaceID?: string): boolean
  /** The workspace the current request named. */
  requested(): string | undefined
  within<T>(workspaceID: string | undefined, run: () => Promise<T>): Promise<T>
  mayManageAutomation(agentID: string, actor: Auth.Actor): boolean
  mayManageShared(toolboxID: string, actor: Auth.Actor): boolean
  memberOfAgent(agentID: string, userID: string): boolean
  /** Whether this team is stored, whether or not workspace isolation is on. */
  hasTeam(teamID: string): boolean
  /** Whether this person is on the team. */
  inTeam(teamID: string, userID: string): boolean
  /** Every team and who is on it, whether or not workspace isolation is on. */
  allTeams(): { id: string; name: string; memberIDs: string[]; leadIDs: string[] }[]
  listSecrets(workspaceID: string, actor: Auth.Actor): Promise<Workspace.SecretMetadata[] | undefined>
  putSecret(
    workspaceID: string,
    name: string,
    input: Secret.PutInput,
    actor: Auth.Actor,
  ): Promise<Workspace.SecretMetadata>
  removeSecret(workspaceID: string, name: string, actor: Auth.Actor): Promise<boolean>
  secretValue(workspaceID: string, name: string): string | undefined
  /** Every opened workspace secret, for redaction only. */
  secretValues(): string[]
  preferences(userID: string, workspaceID: string): Promise<WorkspaceStore.PreferenceRecord | undefined>
  putPreferences(record: WorkspaceStore.PreferenceRecord): Promise<void>
  store: WorkspaceStore.Store
}

export async function create(deps: Deps): Promise<Service> {
  const now = () => deps.now?.() ?? new Date().toISOString()
  const requestWorkspace = new AsyncLocalStorage<string | undefined>()
  let workspaces = new Map<string, WorkspaceStore.WorkspaceRecord>()
  let members = new Map<string, WorkspaceStore.MemberRecord>()
  let teams = new Map<string, WorkspaceStore.TeamRecord>()
  let teamMembers: WorkspaceStore.TeamMemberRecord[] = []
  let directory: { teamID: string; userID: string; role: Workspace.Role }[] = []
  let placements = new Map<string, string>()
  let secrets = new Map<string, { value?: string; error?: string }>()
  let defaultID = ""

  const memberKey = (workspaceID: string, userID: string) => `${workspaceID}\0${userID}`
  const placeKey = (kind: WorkspaceStore.ResourceKind, id: string) => `${kind}\0${id}`
  const secretKey = (workspaceID: string, name: string) => `${workspaceID}\0${name}`

  const info = (record: WorkspaceStore.WorkspaceRecord): Workspace.Info =>
    Workspace.Info.parse({
      id: record.id,
      slug: record.slug,
      name: record.name,
      state: record.state,
      settings: record.settings,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    })

  async function refresh() {
    const listed = await deps.store.list()
    workspaces = new Map(listed.map((item) => [item.id, item]))
    const found = listed.find((item) => item.slug === DEFAULT_SLUG)
    if (found) defaultID = found.id
    const nextMembers = new Map<string, WorkspaceStore.MemberRecord>()
    const nextTeams = new Map<string, WorkspaceStore.TeamRecord>()
    const nextTeamMembers: WorkspaceStore.TeamMemberRecord[] = []
    for (const workspace of listed) {
      for (const member of await deps.store.members(workspace.id))
        nextMembers.set(memberKey(workspace.id, member.userID), member)
      for (const team of await deps.store.teams(workspace.id)) {
        nextTeams.set(team.id, team)
        nextTeamMembers.push(...(await deps.store.teamMembers(team.id)))
      }
    }
    members = nextMembers
    teams = nextTeams
    teamMembers = nextTeamMembers
    directory = (await deps.directory?.()) ?? []
    const nextPlacements = new Map<string, string>()
    for (const kind of [
      "agent",
      "toolbox",
      "registry",
      "knowledge",
      "connection",
      "trigger",
      "agentKey",
      "binding",
      "channel",
      "run",
      "session",
    ] as const) {
      for (const placement of await deps.store.placements(kind))
        nextPlacements.set(placeKey(kind, placement.id), placement.workspaceID)
    }
    placements = nextPlacements
    const opened = new Map<string, { value?: string; error?: string }>()
    for (const record of await deps.store.allSecrets()) {
      if (!deps.secretBox) {
        opened.set(secretKey(record.workspaceID, record.name), { error: "no keyring" })
        continue
      }
      const value = await deps.secretBox.open(record.workspaceID, record.name, record.sealed, "workspace-secret").then(
        (plain) => ({ value: plain }),
        () => ({ error: "unreadable" }),
      )
      opened.set(secretKey(record.workspaceID, record.name), value)
    }
    secrets = opened
  }

  async function ensureDefault() {
    const existing = await deps.store.bySlug(DEFAULT_SLUG)
    if (existing) {
      defaultID = existing.id
      return
    }
    const stamp = now()
    const record: WorkspaceStore.WorkspaceRecord = {
      id: Id.create("workspace"),
      slug: DEFAULT_SLUG,
      name: "Default",
      state: "active",
      settings: {},
      createdAt: stamp,
      updatedAt: stamp,
    }
    await deps.store.create(record)
    defaultID = record.id
  }

  function mappedRole(account: Account): Workspace.Role {
    if (account.role === "admin") return "admin"
    const maintainers = new Set(deps.maintainers())
    return maintainers.has(account.id) ? "builder" : "viewer"
  }

  async function ensureMembership(actor: Auth.Actor) {
    const held = [...members.values()].filter((item) => item.userID === actor.id)
    if (held.length) return
    const accounts = await deps.accounts()
    const account = accounts.find((item) => item.id === actor.id)
    if (!account || account.disabled) return
    if ((await deps.store.removedUsers()).includes(actor.id)) return
    await deps.store.putMember({
      workspaceID: defaultID,
      userID: actor.id,
      role: mappedRole(account),
      createdAt: now(),
    })
    await refresh()
  }

  function roleOf(workspaceID: string, actor: Auth.Actor): Workspace.Role | undefined {
    if (Access.isAdmin(actor)) return "admin"
    const workspace = workspaces.get(workspaceID)
    if (!workspace || workspace.state !== "active") return undefined
    const direct = members.get(memberKey(workspaceID, actor.id))?.role
    const granted = teamMembers
      .filter((item) => item.userID === actor.id)
      .flatMap((item) => {
        const team = teams.get(item.teamID)
        return team && team.workspaceID === workspaceID ? [team.grant] : []
      })
    const synced = directory
      .filter((item) => item.userID === actor.id && teams.get(item.teamID)?.workspaceID === workspaceID)
      .map((item) => item.role)
    const roles = [direct, ...granted, ...synced].filter((role): role is Workspace.Role => role !== undefined)
    return roles.toSorted((a, b) => Workspace.ROLE_RANK[b] - Workspace.ROLE_RANK[a])[0]
  }

  /** Hand-made members, then the people only the directory put on a team. */
  function everyone(): (WorkspaceStore.TeamMemberRecord & { directory?: boolean })[] {
    const synced = new Map(directory.map((item) => [`${item.teamID}\0${item.userID}`, item]))
    const manual = teamMembers.map((item) =>
      synced.delete(`${item.teamID}\0${item.userID}`) ? { ...item, directory: true } : item,
    )
    return [
      ...manual,
      ...[...synced.values()].map((item) => ({
        teamID: item.teamID,
        userID: item.userID,
        role: "member" as const,
        directory: true,
      })),
    ]
  }

  function inWorkspace(workspaceID: string, actor: Auth.Actor) {
    return Access.isAdmin(actor) || roleOf(workspaceID, actor) !== undefined
  }

  function requireRole(workspaceID: string, actor: Auth.Actor, minimum: Workspace.Role) {
    if (!Access.workspaceAtLeast(roleOf(workspaceID, actor), minimum))
      throw new Access.ForbiddenError("Workspace role required")
  }

  function workspaceOf(kind: WorkspaceStore.ResourceKind, id: string) {
    return placements.get(placeKey(kind, id)) ?? defaultID
  }

  /** A personal agent that is someone else's does not exist, whatever the caller's role. */
  const personal = (agentID: string | undefined, userID: string) =>
    agentID !== undefined && Access.hiddenFrom(deps.personalOwners?.get(agentID), userID)

  function hides(kind: WorkspaceStore.ResourceKind, id: string, actor: Auth.Actor) {
    if (kind === "agent" && personal(id, actor.id)) return true
    if (!deps.settings().workspaces.enforce) return false
    return !inWorkspace(workspaceOf(kind, id), actor)
  }

  function listed(actor: Auth.Actor, requested: string | undefined, single: boolean): (workspaceID: string) => boolean {
    const workspaceID = requested ?? requestWorkspace.getStore()
    const allowed = new Set(
      [...workspaces.values()]
        .filter((item) => item.state === "active" && inWorkspace(item.id, actor))
        .map((item) => item.id),
    )
    if (workspaceID !== undefined) {
      if (!allowed.has(workspaceID) && !Access.isAdmin(actor)) return () => false
      return (id) => id === workspaceID
    }
    if (single && !Access.isAdmin(actor) && allowed.size > 1)
      throw new Access.ForbiddenError("Choose a workspace. This account belongs to more than one.")
    return (id) => allowed.has(id)
  }

  function visible(kind: WorkspaceStore.ResourceKind, ids: readonly string[], actor: Auth.Actor, requested?: string) {
    const own = kind === "agent" ? ids.filter((id) => !personal(id, actor.id)) : [...ids]
    if (!deps.settings().workspaces.enforce) return own
    const covers = listed(actor, requested, true)
    return own.filter((id) => covers(workspaceOf(kind, id)))
  }

  function reach(kind: WorkspaceStore.ResourceKind, actor: Auth.Actor, requested?: string) {
    const own = (id: string) => kind !== "agent" || !personal(id, actor.id)
    if (!deps.settings().workspaces.enforce) return own
    if (Access.isAdmin(actor) && (requested ?? requestWorkspace.getStore()) === undefined) return own
    const covers = listed(actor, requested, false)
    return (id: string) => own(id) && covers(workspaceOf(kind, id))
  }

  /** Placements outlive deleted agents, and an agent without one belongs to the default workspace. */
  function agentScope(actor: Auth.Actor, requested?: string) {
    const hidden = [...(deps.personalOwners ?? [])].flatMap(([agentID, owner]) => (owner === actor.id ? [] : [agentID]))
    const scope = workspaceScope(actor, requested)
    if (!hidden.length) return scope
    if (!scope) return { agentIDs: hidden, exclude: true }
    return scope.exclude
      ? { agentIDs: [...new Set([...scope.agentIDs, ...hidden])], exclude: true }
      : { agentIDs: scope.agentIDs.filter((id) => !hidden.includes(id)), exclude: false }
  }

  function workspaceScope(actor: Auth.Actor, requested?: string) {
    if (!deps.settings().workspaces.enforce) return undefined
    const covers = listed(actor, requested, true)
    const exclude = covers(defaultID)
    const prefix = placeKey("agent", "")
    const agentIDs = [...placements].flatMap(([key, workspaceID]) =>
      key.startsWith(prefix) && covers(workspaceID) !== exclude ? [key.slice(prefix.length)] : [],
    )
    return exclude && !agentIDs.length ? undefined : { agentIDs, exclude }
  }

  function scoped<T>(
    kind: WorkspaceStore.ResourceKind,
    entries: readonly T[],
    idOf: (entry: T) => string,
    actor: Auth.Actor | undefined,
    workspaceID?: string,
  ): T[] {
    if (!actor) return [...entries]
    const allowed = new Set(visible(kind, entries.map(idOf), actor, workspaceID))
    return entries.filter((entry) => allowed.has(idOf(entry)))
  }

  function targetWorkspace(actor: Auth.Actor, requested?: string) {
    if (!deps.settings().workspaces.enforce) return defaultID
    const chosen = requested ?? requestWorkspace.getStore()
    if (chosen) {
      if (!workspaces.has(chosen) || !inWorkspace(chosen, actor))
        throw new Access.ForbiddenError("Workspace role required")
      return chosen
    }
    if (Access.isAdmin(actor)) return defaultID
    const mine = [...workspaces.values()].filter((item) => item.state === "active" && inWorkspace(item.id, actor))
    if (mine.length === 1) return mine[0]!.id
    if (mine.length === 0) throw new Access.ForbiddenError("Workspace role required")
    throw new Access.ForbiddenError("Choose a workspace. This account belongs to more than one.")
  }

  function assertWritable(workspaceID: string) {
    const workspace = workspaces.get(workspaceID)
    if (!workspace || workspace.state !== "active") throw new Access.ForbiddenError("This workspace is archived")
  }

  function creationWorkspace(actor: Auth.Actor) {
    const workspaceID = targetWorkspace(actor)
    if (!deps.settings().workspaces.enforce) return workspaceID
    requireRole(workspaceID, actor, "builder")
    assertWritable(workspaceID)
    return workspaceID
  }

  async function audit(type: AuditStore.Entry["type"], actor: string | null, subject: string | null, reason: string) {
    await deps.audit.append({
      type,
      actor,
      subject,
      ip: null,
      userAgent: null,
      outcome: "ok",
      reason,
    })
  }

  async function memberViews(workspaceID: string): Promise<Workspace.Member[]> {
    const accounts = new Map((await deps.accounts()).map((account) => [account.id, account]))
    const ids = new Set<string>()
    for (const member of members.values()) if (member.workspaceID === workspaceID) ids.add(member.userID)
    for (const item of everyone()) {
      const team = teams.get(item.teamID)
      if (team?.workspaceID === workspaceID) ids.add(item.userID)
    }
    return [...ids].flatMap((userID) => {
      const account = accounts.get(userID)
      if (!account) return []
      const actor = Access.actor({ ...account, createdAt: "", updatedAt: "" } as Auth.User)
      const role = roleOf(workspaceID, { ...actor, role: account.role === "admin" ? "contributor" : account.role })
      const direct = members.get(memberKey(workspaceID, userID))?.role
      if (!role && !direct) return []
      return [
        {
          userID: userID as Workspace.Member["userID"],
          name: account.name,
          email: account.email,
          role: role ?? direct ?? "viewer",
          ...(direct ? { directRole: direct } : {}),
        },
      ]
    })
  }

  async function teamDetail(team: WorkspaceStore.TeamRecord): Promise<Workspace.TeamDetail> {
    const accounts = new Map((await deps.accounts()).map((account) => [account.id, account]))
    const roster = everyone()
      .filter((item) => item.teamID === team.id)
      .flatMap((item) => {
        const account = accounts.get(item.userID)
        return account
          ? [
              {
                userID: item.userID as Workspace.TeamMember["userID"],
                name: account.name,
                role: item.role,
                ...(item.directory ? { directory: true } : {}),
              },
            ]
          : []
      })
    return Workspace.TeamDetail.parse({
      id: team.id,
      workspaceID: team.workspaceID,
      name: team.name,
      grant: team.grant,
      members: roster,
      createdAt: team.createdAt,
      updatedAt: team.updatedAt,
    })
  }

  async function installAdminRemains() {
    return (await deps.accounts()).some((account) => account.role === "admin" && !account.disabled)
  }

  await ensureDefault()
  await refresh()
  const removed = new Set(await deps.store.removedUsers())
  for (const account of await deps.accounts()) {
    if (account.disabled || removed.has(account.id)) continue
    const held = await deps.store.membershipsForUser(account.id)
    if (held.length) continue
    await deps.store.putMember({
      workspaceID: defaultID,
      userID: account.id,
      role: mappedRole(account),
      createdAt: now(),
    })
  }
  await refresh()

  const service: Service = {
    store: deps.store,
    refresh,
    enforced: () => deps.settings().workspaces.enforce,
    defaultID: () => defaultID,
    async list(actor) {
      await ensureMembership(actor)
      const listed = [...workspaces.values()].filter((item) => item.state === "active" || Access.isAdmin(actor))
      return listed
        .filter((item) => Access.isAdmin(actor) || inWorkspace(item.id, actor))
        .map(info)
        .toSorted((a, b) => a.id.localeCompare(b.id))
    },
    async get(workspaceID, actor) {
      await ensureMembership(actor)
      const record = workspaces.get(workspaceID)
      if (!record || (!Access.isAdmin(actor) && !inWorkspace(workspaceID, actor))) return undefined
      return info(record)
    },
    async create(input, actor) {
      Access.requireAdmin(actor)
      const parsed = Workspace.CreateInput.parse(input)
      if (!deps.settings().workspaces.enforce && [...workspaces.values()].some((item) => item.state === "active"))
        throw new Access.ForbiddenError("Turn on workspace isolation before creating another workspace")
      if ([...workspaces.values()].some((item) => item.slug === parsed.slug))
        throw new Access.ForbiddenError("A workspace with that slug already exists")
      const stamp = now()
      const record: WorkspaceStore.WorkspaceRecord = {
        id: Id.create("workspace"),
        slug: parsed.slug,
        name: parsed.name,
        state: "active",
        settings: {},
        createdAt: stamp,
        updatedAt: stamp,
      }
      await deps.store.create(record)
      await deps.store.putMember({ workspaceID: record.id, userID: actor.id, role: "admin", createdAt: stamp })
      await audit("workspace.created", actor.id, record.id, record.slug)
      await refresh()
      return info(record)
    },
    async update(workspaceID, input, actor) {
      const record = workspaces.get(workspaceID)
      if (!record || !inWorkspace(workspaceID, actor)) return undefined
      requireRole(workspaceID, actor, "admin")
      const parsed = Workspace.UpdateInput.parse(input)
      const next = {
        ...record,
        name: parsed.name ?? record.name,
        settings: parsed.settings ?? record.settings,
        updatedAt: now(),
      }
      await deps.store.update(next)
      await refresh()
      return info(next)
    },
    async archive(workspaceID, actor) {
      Access.requireAdmin(actor)
      const record = workspaces.get(workspaceID)
      if (!record) return undefined
      if (record.slug === DEFAULT_SLUG) throw new Access.ForbiddenError("The default workspace cannot be archived")
      const next = { ...record, state: "archived" as const, updatedAt: now() }
      await deps.store.update(next)
      await audit("workspace.archived", actor.id, workspaceID, record.slug)
      await refresh()
      return info(next)
    },
    async me(user) {
      const actor = Access.actor(user)
      await ensureMembership(actor)
      const summaries = (await service.list(actor))
        .filter((item) => item.state === "active")
        .map((item) => ({
          id: item.id,
          slug: item.slug,
          name: item.name,
          role: roleOf(item.id, actor) ?? "viewer",
        }))
      return Workspace.Me.parse({
        ...user,
        installRole: user.role,
        workspaces: summaries,
        workspacesEnforced: deps.settings().workspaces.enforce,
      })
    },
    async members(workspaceID, actor) {
      await ensureMembership(actor)
      if (!workspaces.has(workspaceID) || !inWorkspace(workspaceID, actor)) return undefined
      requireRole(workspaceID, actor, "admin")
      return memberViews(workspaceID)
    },
    async setMembers(workspaceID, input, actor) {
      requireRole(workspaceID, actor, "admin")
      assertWritable(workspaceID)
      const parsed = Workspace.MembersInput.parse(input)
      const accounts = new Map((await deps.accounts()).map((account) => [account.id, account]))
      for (const member of parsed.members) {
        const account = accounts.get(member.userID)
        if (!account || account.disabled) throw new Access.ForbiddenError("Unknown member")
      }
      const nextAdmins = parsed.members.filter((member) => member.role === "admin")
      if (!nextAdmins.length && !(await installAdminRemains()))
        throw new Access.ForbiddenError("A workspace needs an admin while no install admin remains")
      const previous = await deps.store.members(workspaceID)
      const wanted = new Set(parsed.members.map((member) => member.userID))
      for (const member of previous) {
        if (wanted.has(member.userID)) continue
        await deps.store.markRemoved(member.userID)
        await deps.store.removeMember(workspaceID, member.userID)
        await deps.store.removeTeamMembersForUser(workspaceID, member.userID)
        await audit("workspace.member_removed", actor.id, member.userID, workspaceID)
      }
      for (const member of parsed.members) {
        const before = previous.find((item) => item.userID === member.userID)
        await deps.store.putMember({
          workspaceID,
          userID: member.userID,
          role: member.role,
          createdAt: before?.createdAt ?? now(),
        })
        if (!before) await audit("workspace.member_added", actor.id, member.userID, workspaceID)
        else if (before.role !== member.role)
          await audit("workspace.role_changed", actor.id, member.userID, member.role)
      }
      await refresh()
      return memberViews(workspaceID)
    },
    async addMember(workspaceID, userID, role, actor) {
      if (actor) requireRole(workspaceID, actor, "admin")
      assertWritable(workspaceID)
      const before = await deps.store.member(workspaceID, userID)
      await deps.store.putMember({
        workspaceID,
        userID,
        role,
        createdAt: before?.createdAt ?? now(),
      })
      await audit(before ? "workspace.role_changed" : "workspace.member_added", actor?.id ?? null, userID, workspaceID)
      await refresh()
    },
    async joinDefault(userID, role) {
      const before = await deps.store.member(defaultID, userID)
      if (before) return
      await deps.store.putMember({ workspaceID: defaultID, userID, role, createdAt: now() })
      await refresh()
    },
    async removeUser(userID) {
      for (const workspace of workspaces.values()) {
        await deps.store.removeMember(workspace.id, userID)
        await deps.store.removeTeamMembersForUser(workspace.id, userID)
      }
      await refresh()
    },
    async teams(workspaceID, actor) {
      if (!workspaces.has(workspaceID) || !inWorkspace(workspaceID, actor)) return undefined
      requireRole(workspaceID, actor, "builder")
      return Promise.all((await deps.store.teams(workspaceID)).map(teamDetail))
    },
    async createTeam(workspaceID, input, actor) {
      requireRole(workspaceID, actor, "admin")
      assertWritable(workspaceID)
      const parsed = Workspace.TeamCreateInput.parse(input)
      const stamp = now()
      const record: WorkspaceStore.TeamRecord = {
        id: Id.create("team"),
        workspaceID,
        name: parsed.name,
        grant: parsed.grant,
        createdAt: stamp,
        updatedAt: stamp,
      }
      await deps.store.createTeam(record)
      await audit("team.created", actor.id, record.id, workspaceID)
      await refresh()
      return teamDetail(record)
    },
    async team(teamID, actor) {
      const record = teams.get(teamID) ?? (await deps.store.team(teamID))
      if (!record || !inWorkspace(record.workspaceID, actor)) return undefined
      return teamDetail(record)
    },
    async updateTeam(teamID, input, actor) {
      const record = teams.get(teamID) ?? (await deps.store.team(teamID))
      if (!record || !inWorkspace(record.workspaceID, actor)) return undefined
      const lead = teamMembers.some(
        (item) => item.teamID === teamID && item.userID === actor.id && item.role === "lead",
      )
      if (!Access.workspaceAtLeast(roleOf(record.workspaceID, actor), "admin") && !lead)
        throw new Access.ForbiddenError("Workspace admin or team lead required")
      const parsed = Workspace.TeamUpdateInput.parse(input)
      if ((parsed.name !== undefined || parsed.grant !== undefined) && !Access.isAdmin(actor))
        requireRole(record.workspaceID, actor, "admin")
      // Checked before anything is written, so a refused update changes nothing.
      if (
        !Access.isAdmin(actor) &&
        parsed.members?.some((member) => !members.has(memberKey(record.workspaceID, member.userID)))
      )
        throw new Access.ForbiddenError("Team members must already belong to the workspace")
      const managed = everyone().filter((item) => item.teamID === teamID && item.directory)
      const byHand = new Set(teamMembers.filter((item) => item.teamID === teamID).map((item) => item.userID))
      if (parsed.members) {
        const given = new Map(parsed.members.map((member) => [member.userID as string, member.role]))
        const edited = managed.some((item) => {
          const role = given.get(item.userID)
          return !byHand.has(item.userID) && role !== "member"
        })
        if (edited) throw new Access.ForbiddenError("The company directory manages these members")
        // The list sent back includes the directory's people; only hand-made entries are stored.
        parsed.members = parsed.members.filter(
          (member) => byHand.has(member.userID) || !managed.some((item) => item.userID === member.userID),
        )
      }
      const next = {
        ...record,
        name: parsed.name ?? record.name,
        grant: parsed.grant ?? record.grant,
        updatedAt: now(),
      }
      await deps.store.updateTeam(next)
      if (parsed.grant && parsed.grant !== record.grant)
        await audit("team.grant_changed", actor.id, teamID, parsed.grant)
      if (parsed.members) {
        const current = await deps.store.teamMembers(teamID)
        const wanted = new Set(parsed.members.map((member) => member.userID))
        for (const member of current) {
          if (wanted.has(member.userID)) continue
          if (!inWorkspace(record.workspaceID, { id: member.userID, email: "", name: "", role: "contributor" }))
            continue
          if (!members.get(memberKey(record.workspaceID, member.userID))) await deps.store.markRemoved(member.userID)
          await deps.store.removeTeamMember(teamID, member.userID)
          await audit("team.member_removed", actor.id, member.userID, teamID)
        }
        for (const member of parsed.members) {
          const before = current.find((item) => item.userID === member.userID)
          await deps.store.putTeamMember({ teamID, userID: member.userID, role: member.role })
          if (!before) await audit("team.member_added", actor.id, member.userID, teamID)
        }
      }
      await refresh()
      return teamDetail(next)
    },
    roleOf,
    inWorkspace,
    requireRole,
    hides,
    workspaceOf,
    async place(kind, id, workspaceID) {
      await deps.store.place({ kind, id, workspaceID: workspaceID ?? defaultID })
      placements.set(placeKey(kind, id), workspaceID ?? defaultID)
    },
    async drop(kind, id) {
      await deps.store.drop(kind, id)
      placements.delete(placeKey(kind, id))
    },
    async backfill(kind, ids) {
      for (const id of ids) {
        if (placements.has(placeKey(kind, id))) continue
        await deps.store.place({ kind, id, workspaceID: defaultID })
        placements.set(placeKey(kind, id), defaultID)
      }
    },
    visible,
    scoped,
    reach,
    agentScope,
    targetWorkspace,
    creationWorkspace,
    requireBuilder(kind, id, actor) {
      if (deps.settings().workspaces.enforce) requireRole(workspaceOf(kind, id), actor, "builder")
    },
    assertWritable,
    mayRun(agentID, actor) {
      if (actor && personal(agentID, actor.id)) return false
      if (!deps.settings().workspaces.enforce || !actor) return true
      return inWorkspace(workspaceOf("agent", agentID), actor)
    },
    mayReadRun(run, actor) {
      if (personal(run.agentID, actor.id) || deps.sealedRun?.(run, actor.id)) return false
      // A project conversation belongs to its members, not to whoever started it.
      const member = deps.projectMember?.(run, actor.id)
      if (member === undefined ? Access.canManage(run.userID ?? null, actor) : member || Access.isAdmin(actor)) {
        if (!deps.settings().workspaces.enforce || Access.isAdmin(actor)) return true
        return inWorkspace(workspaceOf("run", run.id), actor)
      }
      return false
    },
    mayAuditRun(run, actor) {
      if (personal(run.agentID, actor.id) || deps.sealedRun?.(run, actor.id)) return false
      if (Access.canManage(run.userID ?? null, actor)) return service.mayReadRun(run, actor) || Access.isAdmin(actor)
      if (!deps.settings().workspaces.enforce) return false
      const workspaceID = workspaceOf("run", run.id)
      return Access.workspaceAtLeast(roleOf(workspaceID, actor), "operator")
    },
    mayOperateRuns(actor, workspaceID) {
      if (!deps.settings().workspaces.enforce || Access.isAdmin(actor)) return false
      try {
        return Access.workspaceAtLeast(roleOf(targetWorkspace(actor, workspaceID), actor), "operator")
      } catch {
        return false
      }
    },
    requested: () => requestWorkspace.getStore(),
    within: (workspaceID, run) => requestWorkspace.run(workspaceID, run),
    mayManageAutomation(agentID, actor) {
      const owner = deps.personalOwners?.get(agentID)
      if (owner !== undefined) return owner === actor.id
      if (!deps.settings().workspaces.enforce) return Access.isAdmin(actor)
      return Access.workspaceAtLeast(roleOf(workspaceOf("agent", agentID), actor), "admin")
    },
    mayManageShared(toolboxID, actor) {
      if (!deps.settings().workspaces.enforce) return Access.isAdmin(actor)
      return Access.workspaceAtLeast(roleOf(workspaceOf("toolbox", toolboxID), actor), "admin")
    },
    hasTeam(teamID) {
      return teams.has(teamID)
    },
    allTeams() {
      return [...teams.values()].map((team) => {
        const own = everyone().filter((item) => item.teamID === team.id)
        return {
          id: team.id,
          name: team.name,
          memberIDs: own.map((item) => item.userID),
          leadIDs: own.filter((item) => item.role === "lead").map((item) => item.userID),
        }
      })
    },
    inTeam(teamID, userID) {
      return everyone().some((item) => item.teamID === teamID && item.userID === userID)
    },
    memberOfAgent(agentID, userID) {
      if (!deps.settings().workspaces.enforce) return true
      const workspaceID = workspaceOf("agent", agentID)
      if (workspaces.get(workspaceID)?.state !== "active") return false
      if (members.get(memberKey(workspaceID, userID))) return true
      return everyone().some((item) => item.userID === userID && teams.get(item.teamID)?.workspaceID === workspaceID)
    },
    async listSecrets(workspaceID, actor) {
      if (!workspaces.has(workspaceID) || !inWorkspace(workspaceID, actor)) return undefined
      requireRole(workspaceID, actor, "admin")
      return (await deps.store.listSecrets(workspaceID)).map((record) => ({
        workspaceID: workspaceID as Workspace.SecretMetadata["workspaceID"],
        name: record.name as Workspace.SecretMetadata["name"],
        updatedAt: record.updatedAt,
        revision: record.revision,
        ...(record.lastUsedAt ? { lastUsedAt: record.lastUsedAt } : {}),
      }))
    },
    async putSecret(workspaceID, name, input, actor) {
      requireRole(workspaceID, actor, "admin")
      assertWritable(workspaceID)
      if (!deps.secretBox) throw new Access.ForbiddenError("Secret storage is not configured")
      const parsed = Workspace.SecretMetadata.shape.name.parse(name)
      const value = input.value
      const existing = await deps.store.secret(workspaceID, parsed)
      if (existing && input.revision !== undefined && input.revision !== existing.revision)
        throw new Revision.ConflictError("Workspace secret changed; reload and retry.", {
          value: existing,
          revision: existing.revision,
        })
      const stamp = now()
      const sealed = await deps.secretBox.seal(workspaceID, parsed, value, "workspace-secret")
      const record: WorkspaceStore.SecretRecord = {
        workspaceID,
        name: parsed,
        sealed,
        revision: (existing?.revision ?? 0) + 1,
        createdAt: existing?.createdAt ?? stamp,
        updatedAt: stamp,
      }
      await deps.store.putSecret(record)
      await refresh()
      return {
        workspaceID: workspaceID as Workspace.SecretMetadata["workspaceID"],
        name: parsed,
        updatedAt: stamp,
        revision: record.revision,
      }
    },
    async removeSecret(workspaceID, name, actor) {
      requireRole(workspaceID, actor, "admin")
      const removed = await deps.store.removeSecret(workspaceID, name)
      await refresh()
      return removed
    },
    secretValue(workspaceID, name) {
      return secrets.get(secretKey(workspaceID, name))?.value
    },
    secretValues: () => [...secrets.values()].flatMap((entry) => (entry.value === undefined ? [] : [entry.value])),
    preferences: (userID, workspaceID) => deps.store.preferences(userID, workspaceID),
    putPreferences: (record) => deps.store.putPreferences(record),
  }
  return service
}
