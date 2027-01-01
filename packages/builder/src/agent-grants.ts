export * as AgentGrants from "./agent-grants"

import type { AgentGrant } from "@xone/contracts/agent-grant"
import type { Audit } from "@xone/contracts/audit"
import type { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"

import { Access } from "./access"
import type { AgentGrantStore } from "./agent-grant-store"
import { Hash } from "./hash"

export interface Input {
  store: AgentGrantStore.Store
  agentIDs: () => string[]
  /** Whose personal agent this is. Only they may use it, and no grant changes that. */
  personalOwner?: (agentID: string) => string | undefined
  maintains: (agentID: string, actor: Access.Person) => boolean
  teamExists: (teamID: string) => boolean
  inTeam: (teamID: string, userID: string) => boolean
  personExists: (userID: string) => Promise<boolean>
  serialize: <T>(task: () => Promise<T>) => Promise<T>
  recordConfig: (
    type: Audit.ConfigType,
    actor: string | null,
    target: string,
    version: number | null,
    hash: string | null,
  ) => Promise<unknown>
  now?: () => number
}

type FieldError = { path: (string | number)[]; message: string }

export async function create(deps: Input) {
  const grants = new Map<string, AgentGrant.Info>()
  const now = () => deps.now?.() ?? Date.now()

  const remember = (grant: AgentGrant.Info) => {
    grants.set(grant.id, grant)
    return grant
  }

  async function load() {
    grants.clear()
    for (const grant of await deps.store.list()) grants.set(grant.id, grant)
  }

  function active(grant: AgentGrant.Info) {
    return grant.expiresAt === null || Date.parse(grant.expiresAt) > now()
  }

  function covers(grant: AgentGrant.Info, userID: string) {
    if (!active(grant)) return false
    if (grant.audience.kind === "everyone") return true
    if (grant.audience.kind === "person") return grant.audience.userID === userID
    return deps.inTeam(grant.audience.teamID, userID)
  }

  /** Admins and maintainers may run an agent they can already see. Everyone else needs a live grant. */
  function mayUse(agentID: string, actor: Access.Person | undefined) {
    if (!actor) return false
    const owner = deps.personalOwner?.(agentID)
    if (owner !== undefined) return owner === actor.id
    if (Access.isAdmin(actor) || deps.maintains(agentID, actor)) return true
    return [...grants.values()].some((grant) => grant.agentID === agentID && covers(grant, actor.id))
  }

  async function ensureEveryone(agentID: string) {
    if (deps.personalOwner?.(agentID) !== undefined) return
    if ([...grants.values()].some((grant) => grant.agentID === agentID && grant.audience.kind === "everyone")) return
    remember(
      await deps.store.insert({
        id: Id.create("agentGrant"),
        agentID,
        audience: { kind: "everyone" },
        grantedBy: null,
        expiresAt: null,
        createdAt: new Date(now()).toISOString(),
      }),
    )
  }

  async function backfill() {
    const live = new Set(deps.agentIDs())
    // Once, so an admin who later removes every grant does not get the everyone grant back on restart.
    if (!(await deps.store.backfilled())) {
      for (const agentID of live) await ensureEveryone(agentID)
      await deps.store.markBackfilled()
    }
    for (const grant of [...grants.values()]) {
      if (live.has(grant.agentID)) continue
      await deps.store.remove(grant.id)
      grants.delete(grant.id)
    }
  }

  function sameAudience(grant: AgentGrant.Info, audience: AgentGrant.Audience) {
    if (grant.audience.kind !== audience.kind) return false
    if (audience.kind === "team") return grant.audience.kind === "team" && grant.audience.teamID === audience.teamID
    if (audience.kind === "person") return grant.audience.kind === "person" && grant.audience.userID === audience.userID
    return true
  }

  async function grant(agentID: string, input: AgentGrant.Input, actor: Auth.Actor) {
    Access.requireAdmin(actor)
    if (!deps.agentIDs().includes(agentID) || deps.personalOwner?.(agentID) !== undefined) return undefined
    const errors: FieldError[] = []
    if (input.audience.kind === "team" && !deps.teamExists(input.audience.teamID))
      errors.push({ path: ["audience", "teamID"], message: "No team has that ID" })
    if (input.audience.kind === "person" && !(await deps.personExists(input.audience.userID)))
      errors.push({ path: ["audience", "userID"], message: "No person has that ID" })
    const expiresAt = input.expiresAt ?? null
    if (expiresAt !== null && Date.parse(expiresAt) <= now())
      errors.push({ path: ["expiresAt"], message: "The end date must be in the future" })
    if (
      [...grants.values()].some(
        (item) => item.agentID === agentID && sameAudience(item, input.audience) && active(item),
      )
    )
      errors.push({ path: ["audience"], message: "That grant is already in place" })
    if (errors.length) return { errors }
    for (const item of [...grants.values()]) {
      if (item.agentID !== agentID || !sameAudience(item, input.audience) || active(item)) continue
      await deps.store.remove(item.id)
      grants.delete(item.id)
    }
    const saved = remember(
      await deps.store.insert({
        id: Id.create("agentGrant"),
        agentID,
        audience: input.audience,
        grantedBy: actor.id,
        expiresAt,
        createdAt: new Date(now()).toISOString(),
      }),
    )
    await deps.recordConfig("config.agent.access_granted", actor.id, agentID, null, Hash.sha256(saved))
    return saved
  }

  async function revoke(agentID: string, grantID: string, actor: Auth.Actor) {
    Access.requireAdmin(actor)
    const current = grants.get(grantID)
    if (!current || current.agentID !== agentID) return undefined
    await deps.store.remove(grantID)
    grants.delete(grantID)
    await deps.recordConfig("config.agent.access_revoked", actor.id, agentID, null, Hash.sha256(current))
    return true
  }

  await load()
  await backfill()

  const api = {
    mayUse,
    /** Agents a live grant gives to this team. */
    grantedToTeam: (teamID: string) =>
      [...grants.values()].flatMap((item) =>
        item.audience.kind === "team" && item.audience.teamID === teamID && active(item) ? [item.agentID] : [],
      ),
    list: (agentID: string, actor: Auth.Actor) => {
      Access.requireAdmin(actor)
      if (!deps.agentIDs().includes(agentID) || deps.personalOwner?.(agentID) !== undefined) return undefined
      return [...grants.values()]
        .filter((item) => item.agentID === agentID)
        .map((item) => structuredClone(item))
        .toSorted((a, b) => a.id.localeCompare(b.id))
    },
    grant: (agentID: string, input: AgentGrant.Input, actor: Auth.Actor) =>
      deps.serialize(() => grant(agentID, input, actor)),
    /** Person grant used when an access request is approved. The caller already holds the builder lock. */
    grantPerson: async (agentID: string, userID: string, actor: Auth.Actor) => {
      if (!deps.agentIDs().includes(agentID) || deps.personalOwner?.(agentID) !== undefined) return
      if ([...grants.values()].some((item) => item.agentID === agentID && covers(item, userID))) return
      const saved = remember(
        await deps.store.insert({
          id: Id.create("agentGrant"),
          agentID,
          audience: { kind: "person", userID },
          grantedBy: actor.id,
          expiresAt: null,
          createdAt: new Date(now()).toISOString(),
        }),
      )
      await deps.recordConfig("config.agent.access_granted", actor.id, agentID, null, Hash.sha256(saved))
    },
    revoke: (agentID: string, grantID: string, actor: Auth.Actor) =>
      deps.serialize(() => revoke(agentID, grantID, actor)),
    /** Gives a newly shared agent to its audience. The caller holds the builder lock. */
    share: async (
      agentID: string,
      audience: { kind: "company" } | { kind: "team"; teamID: string },
      actor: Auth.Actor,
    ) => {
      const saved = remember(
        await deps.store.insert({
          id: Id.create("agentGrant"),
          agentID,
          audience:
            audience.kind === "team" ? { kind: "team", teamID: audience.teamID as never } : { kind: "everyone" },
          grantedBy: actor.id,
          expiresAt: null,
          createdAt: new Date(now()).toISOString(),
        }),
      )
      await deps.recordConfig("config.agent.access_granted", actor.id, agentID, null, Hash.sha256(saved))
    },
    // Called from agent saves, which already hold the builder lock.
    opened: (agentID: string) => ensureEveryone(agentID),
    removed: async (agentID: string) => {
      await deps.store.removeByAgent(agentID)
      for (const item of [...grants.values()]) if (item.agentID === agentID) grants.delete(item.id)
    },
    reload: () => load().then(backfill),
  }

  return api
}
