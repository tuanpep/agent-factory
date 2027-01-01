export * as AgentRecords from "./agent-records"

import type { AgentRecord } from "@xone/contracts/agent-record"
import type { Audit } from "@xone/contracts/audit"
import type { Auth } from "@xone/contracts/auth"

import { Access } from "./access"
import type { AgentRecordStore } from "./agent-record-store"
import type { AgentStore } from "./agent-store"
import { Governance } from "./governance"
import { Hash } from "./hash"
import { Revision } from "./revision"

export interface Account {
  id: string
  name?: string
  disabled: boolean
  service?: boolean
  agentID?: string
  role?: Auth.Role
}

export interface Input {
  store: AgentRecordStore.Store
  agents: Pick<AgentStore.Store, "list" | "versions" | "maintainers">
  listAccounts?: () => Promise<Account[]>
  requireAgentRead: (agentID: string, actor: Auth.Actor) => void
  personalOwner?: (agentID: string) => string | undefined
  /** Agent names, for the personal agents in the registry. */
  names?: () => [agentID: string, name: string][]
  serialize: <T>(task: () => Promise<T>) => Promise<T>
  mode: () => "observe" | "enforce"
  recordConfig: (
    type: Audit.ConfigType,
    actor: string | null,
    target: string,
    version: number | null,
    hash: string | null,
  ) => Promise<unknown>
  /** Creates the non-signing principal of one agent. */
  createPrincipal?: (agentID: string, name: string) => Promise<string>
  /** Recompiles agents after a tier that runs use has changed. */
  refresh?: () => void
  /** Earned autonomy's probation. A new shared agent starts on it while the feature is on. */
  probation?: {
    enabled: () => boolean
    pending: (agentID: string) => boolean
    start: (agentID: string) => Promise<void>
    removed: (agentID: string) => Promise<void>
  }
}

type FieldError = { path: (string | number)[]; message: string }

/** The record a newly stored or backfilled agent starts with. */
export function proposed(input: { agentID: string; published: boolean; ownerID: string | null }): AgentRecord.Info {
  return {
    agentID: input.agentID,
    scope: "company",
    state: input.published ? "active" : "configuring",
    ownerID: input.ownerID,
    backupOwnerID: null,
    teamID: null,
    purpose: "",
    riskTier: null,
    liveTier: null,
    actsAs: "user",
    principalID: null,
    ownerConfirmedAt: null,
    lastReviewedAt: null,
    reviewDue: null,
    lastUsedAt: null,
    statusReason: null,
    listed: false,
    trial: false,
    mcp: true,
    a2a: true,
    successorID: null,
    handOverAt: null,
    ownerlessSince: null,
    revision: 1,
  }
}

/** First maintainer in stored order who is an enabled person, else empty. */
export function proposedOwner(maintainers: readonly string[], accounts: readonly Account[]): string | null {
  if (accounts.length === 0) return maintainers[0] ?? null
  const byID = new Map(accounts.map((account) => [account.id, account]))
  return (
    maintainers.find((id) => {
      const account = byID.get(id)
      return account !== undefined && !account.disabled && !account.service
    }) ?? null
  )
}

export async function create(deps: Input) {
  const records = new Map<string, AgentRecord.Info>()

  const remember = (record: AgentRecord.Info) => {
    records.set(record.agentID, record)
    return record
  }

  async function accounts() {
    return (await deps.listAccounts?.()) ?? []
  }

  async function load() {
    records.clear()
    for (const record of await deps.store.list()) records.set(record.agentID, record)
  }

  /** The record a personal agent starts with: live at once, its owner's, and in the admin registry. */
  function personalRecord(agentID: string, ownerID: string): AgentRecord.Info {
    return { ...proposed({ agentID, published: false, ownerID }), scope: "personal", state: "active" }
  }

  async function backfill() {
    const listed = await accounts()
    const agents = await deps.agents.list()
    const live = new Set(agents.map((agent) => agent.id))
    for (const agent of agents) {
      if (records.has(agent.id)) continue
      const owner = deps.personalOwner?.(agent.id)
      if (owner !== undefined) {
        remember(await deps.store.insertIfAbsent(personalRecord(agent.id, owner)))
        continue
      }
      const [versions, maintainers] = await Promise.all([
        deps.agents.versions(agent.id),
        deps.agents.maintainers(agent.id),
      ])
      remember(
        await deps.store.insertIfAbsent(
          proposed({
            agentID: agent.id,
            published: versions.length > 0,
            ownerID: proposedOwner(maintainers, listed),
          }),
        ),
      )
    }
    for (const agentID of [...records.keys()]) {
      if (live.has(agentID)) continue
      await deps.store.remove(agentID)
      records.delete(agentID)
    }
  }

  await load()
  await backfill()

  async function opened(agentID: string, published: boolean, actor?: Auth.Actor) {
    if (records.has(agentID)) return records.get(agentID)!
    const owner = deps.personalOwner?.(agentID)
    if (owner !== undefined) return remember(await deps.store.insertIfAbsent(personalRecord(agentID, owner)))
    const listed = await accounts()
    const maintainers = actor ? [actor.id] : await deps.agents.maintainers(agentID)
    const ownerFromActor =
      actor && (listed.length === 0 || proposedOwner([actor.id], listed) === actor.id) ? actor.id : null
    return remember(
      await deps.store.insertIfAbsent(
        proposed({
          agentID,
          // On probation the publish that follows decides the state.
          published: published && !deps.probation?.enabled(),
          ownerID: ownerFromActor ?? proposedOwner(maintainers, listed),
        }),
      ),
    )
  }

  async function published(agentID: string) {
    const current = records.get(agentID)
    if (!current) return current
    // Only a first release starts probation: agents that were already live keep their state.
    if (
      deps.probation?.enabled() &&
      current.scope !== "personal" &&
      current.state !== "active" &&
      (current.state === "configuring" || (await deps.agents.versions(agentID)).length === 1)
    )
      await deps.probation.start(agentID)
    const released = deps.probation?.pending(agentID) ? "probation" : "active"
    const state = current.state === "configuring" ? released : current.state
    if (state === current.state && current.liveTier === current.riskTier) return current
    const saved = remember(await deps.store.save({ ...current, state, liveTier: current.riskTier }, current.revision))
    deps.refresh?.()
    return saved
  }

  /** Notes on a personal agent: saved only to be tried, and when it was last edited. Called inside a write. */
  async function mark(agentID: string, patch: { trial?: boolean; lastUsedAt?: string }) {
    const current = records.get(agentID)
    if (current) remember(await deps.store.save({ ...current, ...patch }, current.revision))
  }

  async function removed(agentID: string) {
    await deps.store.remove(agentID)
    records.delete(agentID)
    await deps.probation?.removed(agentID)
  }

  async function reload() {
    await load()
    await backfill()
  }

  function visible(agentID: string, actor?: Auth.Actor) {
    const record = records.get(agentID)
    if (!record) return undefined
    if (!actor) return record
    // Admins see that a personal agent exists. Nobody else but its owner does.
    if (deps.personalOwner?.(agentID) !== undefined && actor.id !== record.ownerID && !Access.isAdmin(actor))
      return undefined
    const insider = actor.id === record.ownerID || actor.id === record.backupOwnerID || Access.isAdmin(actor)
    if (!insider) deps.requireAgentRead(agentID, actor)
    // The reason stays with the people who may pause or suspend. Everyone else only sees that the agent stopped.
    return insider ? record : { ...record, statusReason: null }
  }

  async function personError(id: string, path: string): Promise<FieldError | undefined> {
    const listed = await accounts()
    const account = listed.find((item) => item.id === id)
    if (!account || account.disabled || account.service)
      return { path: [path], message: "Choose an active person, not a service account" }
    return undefined
  }

  async function prepareCreate(fields: AgentRecord.CreateFields, actor?: Auth.Actor) {
    if (!actor)
      return {
        fields: {
          ownerID: fields.ownerID,
          backupOwnerID: fields.backupOwnerID ?? null,
          purpose: fields.purpose?.trim() ?? "",
        },
      }
    const ownerID = fields.ownerID ?? (deps.mode() === "observe" ? actor.id : undefined)
    const purpose = fields.purpose?.trim() ?? ""
    const errors: FieldError[] = []
    if (deps.mode() === "enforce" && !ownerID) errors.push({ path: ["ownerID"], message: "Name an owner" })
    if (deps.mode() === "enforce" && !purpose) errors.push({ path: ["purpose"], message: "Say what this agent is for" })
    if (ownerID) {
      const refused = await personError(ownerID, "ownerID")
      if (refused) errors.push(refused)
    }
    if (fields.backupOwnerID) {
      const refused = await personError(fields.backupOwnerID, "backupOwnerID")
      if (refused) errors.push(refused)
      if (fields.backupOwnerID === ownerID)
        errors.push({ path: ["backupOwnerID"], message: "The backup must be a different person" })
    }
    if (errors.length) return { errors }
    return { fields: { ownerID, backupOwnerID: fields.backupOwnerID ?? null, purpose } }
  }

  async function applyCreate(
    agentID: string,
    fields: { ownerID?: string; backupOwnerID: string | null; purpose: string },
  ) {
    const current = records.get(agentID)
    if (!current) return
    const next = {
      ...current,
      ownerID: fields.ownerID ?? current.ownerID,
      backupOwnerID: fields.backupOwnerID,
      purpose: fields.purpose,
    }
    if (
      next.ownerID === current.ownerID &&
      next.backupOwnerID === current.backupOwnerID &&
      next.purpose === current.purpose
    )
      return current
    return remember(await deps.store.save(next, current.revision))
  }

  async function update(agentID: string, input: AgentRecord.UpdateInput, actor: Auth.Actor) {
    const current = records.get(agentID)
    if (!current) return undefined
    if (!Access.isAdmin(actor) && actor.id !== current.ownerID)
      throw new Access.ForbiddenError("Only the owner or an admin may change this")
    if (current.scope === "personal") {
      if (actor.id !== current.ownerID) throw new Access.ForbiddenError("Only its owner may change a personal agent")
      if (input.ownerID !== undefined || input.backupOwnerID !== undefined || input.listed !== undefined)
        return {
          errors: [{ path: ["ownerID"], message: "A personal agent stays with its owner and is never listed" }],
        }
    }
    if (input.ownerID !== undefined && !input.ownerID)
      return { errors: [{ path: ["ownerID"], message: "Name the new owner" }] }
    const errors: FieldError[] = []
    if (input.ownerID) {
      const refused = await personError(input.ownerID, "ownerID")
      if (refused) errors.push(refused)
    }
    if (input.backupOwnerID) {
      const refused = await personError(input.backupOwnerID, "backupOwnerID")
      if (refused) errors.push(refused)
    }
    const ownerID = input.ownerID ?? current.ownerID
    const backupOwnerID = input.backupOwnerID === undefined ? current.backupOwnerID : input.backupOwnerID
    if (backupOwnerID && backupOwnerID === ownerID)
      errors.push({ path: ["backupOwnerID"], message: "The backup must be a different person" })
    if (errors.length) return { errors }
    const ownerChanged = input.ownerID !== undefined && input.ownerID !== current.ownerID
    try {
      const saved = remember(
        await deps.store.save(
          {
            ...current,
            ownerID,
            backupOwnerID,
            purpose: input.purpose ?? current.purpose,
            listed: input.listed ?? current.listed,
            ownerConfirmedAt: ownerChanged ? null : current.ownerConfirmedAt,
            ...(ownerChanged ? { successorID: null, handOverAt: null, ownerlessSince: null } : {}),
          },
          input.expectedRevision,
        ),
      )
      await deps.recordConfig(
        "config.agent.owner_changed",
        actor.id,
        agentID,
        saved.revision,
        Hash.sha256({
          ownerID: saved.ownerID,
          backupOwnerID: saved.backupOwnerID,
          purpose: saved.purpose,
          listed: saved.listed,
        }),
      )
      if (saved.listed !== current.listed)
        await deps.recordConfig(
          "config.agent.listed_changed",
          actor.id,
          agentID,
          saved.revision,
          Hash.sha256({ listed: saved.listed }),
        )
      return saved
    } catch (cause) {
      if (!(cause instanceof Revision.ConflictError)) throw cause
      await load()
      return {
        conflict: {
          fields: [{ path: ["expectedRevision"], message: "The record changed; reload and retry." }],
          current: records.get(agentID),
        },
      }
    }
  }

  const stopped = new Set(["paused", "suspended", "offboarding", "offboarded"])

  function mayPause(record: AgentRecord.Info, actor: Auth.Actor) {
    return Access.isAdmin(actor) || actor.id === record.ownerID || actor.id === record.backupOwnerID
  }

  /** Where a stopped agent returns to: still on probation if it had not left it. */
  async function restored(agentID: string): Promise<AgentRecord.State> {
    if ((await deps.agents.versions(agentID)).length === 0) return "configuring"
    return deps.probation?.pending(agentID) ? "probation" : "active"
  }

  /** Leaves probation. The caller has checked who decides and on what evidence. */
  async function graduate(agentID: string, actor: Auth.Actor) {
    const current = records.get(agentID)
    if (!current) return undefined
    if (current.state !== "probation")
      return { errors: [{ path: ["state"], message: "This agent is not on probation" }] }
    const saved = remember(await deps.store.save({ ...current, state: "active" }, current.revision))
    await deps.recordConfig(
      "config.agent.probation_passed",
      actor.id,
      agentID,
      saved.revision,
      Hash.sha256({ state: saved.state }),
    )
    return saved
  }

  async function changeState(
    agentID: string,
    input: AgentRecord.LifecycleInput,
    actor: Auth.Actor,
    next: (
      record: AgentRecord.Info,
    ) => AgentRecord.State | { errors: FieldError[] } | Promise<AgentRecord.State | { errors: FieldError[] }>,
    type: Audit.ConfigType,
    allowed: (record: AgentRecord.Info) => boolean,
  ) {
    const current = records.get(agentID)
    if (!current) return undefined
    if (!allowed(current)) throw new Access.ForbiddenError("You may not change this agent's status")
    const state = await next(current)
    if (typeof state !== "string") return state
    try {
      const saved = remember(
        await deps.store.save(
          {
            ...current,
            state,
            statusReason: state === "active" || state === "configuring" || state === "probation" ? null : input.reason,
          },
          input.expectedRevision,
        ),
      )
      await deps.recordConfig(type, actor.id, agentID, saved.revision, Hash.sha256({ state: saved.state }))
      // Earned grants only hold for an active agent, so what was compiled must be read again.
      if (deps.probation?.enabled()) deps.refresh?.()
      return saved
    } catch (cause) {
      if (!(cause instanceof Revision.ConflictError)) throw cause
      await load()
      return {
        conflict: {
          fields: [{ path: ["expectedRevision"], message: "The record changed; reload and retry." }],
          current: records.get(agentID),
        },
      }
    }
  }

  async function setActsAs(agentID: string, input: AgentRecord.ActsAsInput, actor: Auth.Actor) {
    const current = records.get(agentID)
    if (!current) return undefined
    if (!mayPause(current, actor)) throw new Access.ForbiddenError("You may not change whose access this agent uses")
    if (current.scope === "personal")
      return { errors: [{ path: ["actsAs"], message: "A personal agent always uses its owner's own access" }] }
    if (current.state === "offboarded")
      return { errors: [{ path: ["actsAs"], message: "A shut down agent cannot change whose access it uses" }] }
    const principalID =
      input.actsAs === "user"
        ? current.principalID
        : (current.principalID ??
          (await accounts()).find((account) => account.agentID === agentID && !account.disabled)?.id ??
          (deps.createPrincipal
            ? await deps.createPrincipal(
                agentID,
                (await deps.agents.list()).find((agent) => agent.id === agentID)?.name ?? agentID,
              )
            : undefined))
    if (input.actsAs === "agent" && !principalID)
      return { errors: [{ path: ["actsAs"], message: "This install cannot create an agent account" }] }
    try {
      const saved = remember(
        await deps.store.save(
          { ...current, actsAs: input.actsAs, principalID: principalID ?? null },
          input.expectedRevision,
        ),
      )
      await deps.recordConfig(
        "config.agent.acts_as_changed",
        actor.id,
        agentID,
        saved.revision,
        Hash.sha256({ actsAs: saved.actsAs, principalID: saved.principalID }),
      )
      return saved
    } catch (cause) {
      if (!(cause instanceof Revision.ConflictError)) throw cause
      await load()
      return {
        conflict: {
          fields: [{ path: ["expectedRevision"], message: "The record changed; reload and retry." }],
          current: records.get(agentID),
        },
      }
    }
  }

  const live = new Set<AgentRecord.State>(["configuring", "probation", "active"])

  const usable = (listed: Account[], id: string | null) => {
    if (!id) return false
    const account = listed.find((item) => item.id === id)
    return account !== undefined && !account.disabled && !account.service
  }

  /** The record after `ownerID` takes over: any plan is used up and the new owner has still to be confirmed. */
  function takenOver(current: AgentRecord.Info, ownerID: string): AgentRecord.Info {
    return {
      ...current,
      ownerID,
      backupOwnerID: current.backupOwnerID === ownerID ? null : current.backupOwnerID,
      ownerConfirmedAt: null,
      successorID: null,
      handOverAt: null,
      ownerlessSince: null,
    }
  }

  /** Stores a change the platform or a hand-over made and audits it. Undefined when another process wrote first. */
  async function apply(next: AgentRecord.Info, type: Audit.ConfigType, actor: string | null) {
    const saved = await deps.store.save(next, next.revision).catch((cause: unknown) => {
      if (cause instanceof Revision.ConflictError) return undefined
      throw cause
    })
    if (!saved) return undefined
    remember(saved)
    await deps.recordConfig(
      type,
      actor,
      saved.agentID,
      saved.revision,
      Hash.sha256({ ownerID: saved.ownerID, successorID: saved.successorID, state: saved.state }),
    )
    return saved
  }

  async function planHandOver(agentID: string, input: AgentRecord.HandOverInput, actor: Auth.Actor) {
    const current = records.get(agentID)
    if (!current) return undefined
    if (!Access.isAdmin(actor) && actor.id !== current.ownerID)
      throw new Access.ForbiddenError("Only the owner or an admin may plan a hand-over")
    if (current.scope === "personal")
      return { errors: [{ path: ["successorID"], message: "A personal agent stays with its owner" }] }
    if (current.state === "offboarded")
      return { errors: [{ path: ["successorID"], message: "This agent is shut down" }] }
    if (input.successorID) {
      const refused = await personError(input.successorID, "successorID")
      if (refused) return { errors: [refused] }
      if (input.successorID === current.ownerID)
        return { errors: [{ path: ["successorID"], message: "Name someone other than the owner" }] }
      if (Date.parse(input.at!) <= Date.now())
        return { errors: [{ path: ["at"], message: "Choose a time in the future, or change the owner now" }] }
    }
    const next = {
      ...current,
      revision: input.expectedRevision,
      successorID: input.successorID,
      handOverAt: input.successorID ? input.at! : null,
    }
    const saved = await apply(next, "config.agent.handover_planned", actor.id)
    if (saved) return saved
    await load()
    return {
      conflict: {
        fields: [{ path: ["expectedRevision"], message: "The record changed; reload and retry." }],
        current: records.get(agentID),
      },
    }
  }

  /**
   * Keeps an active owner on every agent. Applies due hand-overs, starts the clock on an agent whose owner is gone, and
   * after `deadlineDays` gives a shared agent to its successor, its backup or the oldest active admin. Personal agents
   * never move, so they are shut down; they are returned for the caller to revoke their access.
   */
  async function enforceOwners(deadlineDays: number, at: Date) {
    const listed = await accounts()
    const expired: AgentRecord.Info[] = []
    if (listed.length === 0) return { expired }
    const admin = listed
      .filter((account) => account.role === "admin" && usable(listed, account.id))
      .toSorted((a, b) => a.id.localeCompare(b.id))[0]?.id
    for (const current of [...records.values()]) {
      if (current.state === "offboarded") continue
      const shared = current.scope !== "personal"
      if (shared && current.successorID && current.handOverAt && Date.parse(current.handOverAt) <= at.getTime()) {
        await apply(
          usable(listed, current.successorID)
            ? takenOver(current, current.successorID)
            : { ...current, successorID: null, handOverAt: null },
          "config.agent.owner_changed",
          null,
        )
        continue
      }
      if (usable(listed, current.ownerID)) {
        if (current.ownerlessSince)
          await apply({ ...current, ownerlessSince: null }, "config.agent.owner_changed", null)
        continue
      }
      const since = current.ownerlessSince ?? at.toISOString()
      if (at.getTime() - Date.parse(since) < deadlineDays * 24 * 60 * 60 * 1000) {
        if (!current.ownerlessSince)
          await apply({ ...current, ownerlessSince: since }, "config.agent.owner_changed", null)
        continue
      }
      if (!shared) {
        const ended = await apply(
          { ...current, state: "offboarded", statusReason: "No active owner within the set time." },
          "config.agent.shutdown",
          null,
        )
        if (ended) expired.push(ended)
        continue
      }
      const next = [current.successorID, current.backupOwnerID].find((id) => usable(listed, id)) ?? admin
      if (next) await apply(takenOver(current, next), "config.agent.owner_changed", null)
    }
    return { expired }
  }

  /**
   * Moves each shared agent this person owns to its backup, or pauses it when no active backup remains.
   * Safe to repeat: an agent whose owner already changed is left alone. Re-enabling the person does not undo this.
   */
  async function handOver(userID: string, actor: Auth.Actor) {
    const listed = await accounts()
    const active = (id: string | null) => {
      if (!id || id === userID) return false
      if (listed.length === 0) return true
      const account = listed.find((item) => item.id === id)
      return account !== undefined && !account.disabled && !account.service
    }
    const moved: AgentRecord.Info[] = []
    const move = async (current: AgentRecord.Info, retry: boolean): Promise<void> => {
      if (current.ownerID !== userID || current.state === "offboarded") return
      try {
        // A personal agent never moves to someone else. It is paused below. A planned successor comes before the backup.
        const heir = [current.successorID, current.backupOwnerID].find((id) => active(id ?? null))
        if (current.scope !== "personal" && heir) {
          const saved = remember(await deps.store.save(takenOver(current, heir), current.revision))
          await deps.recordConfig(
            "config.agent.owner_changed",
            actor.id,
            current.agentID,
            saved.revision,
            Hash.sha256({ ownerID: saved.ownerID, backupOwnerID: saved.backupOwnerID }),
          )
          moved.push(saved)
          return
        }
        if (!live.has(current.state)) return
        const saved = remember(
          await deps.store.save(
            {
              ...current,
              state: "paused",
              statusReason: "The owner was disabled.",
              ownerlessSince: current.ownerlessSince ?? new Date().toISOString(),
            },
            current.revision,
          ),
        )
        await deps.recordConfig(
          "config.agent.paused",
          actor.id,
          current.agentID,
          saved.revision,
          Hash.sha256({ state: saved.state }),
        )
        moved.push(saved)
      } catch (cause) {
        if (!(cause instanceof Revision.ConflictError)) throw cause
        await load()
        // Another process wrote the record first. A second loss fails the request, so disabling is repeated.
        const fresh = records.get(current.agentID)
        if (!retry || !fresh) throw cause
        await move(fresh, false)
      }
    }
    for (const current of [...records.values()]) await move(current, true)
    return moved
  }

  async function setTier(agentID: string, input: AgentRecord.TierInput, actor: Auth.Actor) {
    Access.requireAdmin(actor)
    const current = records.get(agentID)
    if (!current) return undefined
    const tighten = current.liveTier !== input.riskTier && Governance.tightens(input.riskTier, current.liveTier)
    try {
      const saved = remember(
        await deps.store.save(
          {
            ...current,
            riskTier: input.riskTier,
            liveTier: tighten || current.liveTier === null ? input.riskTier : current.liveTier,
          },
          input.expectedRevision,
        ),
      )
      await deps.recordConfig(
        "config.agent.tier_changed",
        actor.id,
        agentID,
        saved.revision,
        Hash.sha256({ riskTier: saved.riskTier, liveTier: saved.liveTier }),
      )
      if (saved.liveTier !== current.liveTier) deps.refresh?.()
      return saved
    } catch (cause) {
      if (!(cause instanceof Revision.ConflictError)) throw cause
      await load()
      return {
        conflict: {
          fields: [{ path: ["expectedRevision"], message: "The record changed; reload and retry." }],
          current: records.get(agentID),
        },
      }
    }
  }

  async function setExposure(agentID: string, input: AgentRecord.ExposureInput, actor: Auth.Actor) {
    Access.requireAdmin(actor)
    const current = records.get(agentID)
    if (!current) return undefined
    try {
      const saved = remember(
        await deps.store.save(
          { ...current, mcp: input.mcp ?? current.mcp, a2a: input.a2a ?? current.a2a },
          input.expectedRevision,
        ),
      )
      await deps.recordConfig(
        "config.agent.exposure_changed",
        actor.id,
        agentID,
        saved.revision,
        Hash.sha256({ mcp: saved.mcp, a2a: saved.a2a }),
      )
      return saved
    } catch (cause) {
      if (!(cause instanceof Revision.ConflictError)) throw cause
      await load()
      return {
        conflict: {
          fields: [{ path: ["expectedRevision"], message: "The record changed; reload and retry." }],
          current: records.get(agentID),
        },
      }
    }
  }

  async function confirm(agentID: string, input: AgentRecord.ConfirmInput, actor: Auth.Actor) {
    Access.requireAdmin(actor)
    const current = records.get(agentID)
    if (!current) return undefined
    if (current.scope === "personal")
      return { errors: [{ path: ["ownerID"], message: "A personal agent needs no confirmation" }] }
    const ownerID = input.ownerID ?? current.ownerID
    if (!ownerID) return { errors: [{ path: ["ownerID"], message: "Name an owner before confirming" }] }
    const refused = await personError(ownerID, "ownerID")
    if (refused) return { errors: [refused] }
    if (ownerID === current.backupOwnerID)
      return { errors: [{ path: ["ownerID"], message: "The backup must be a different person" }] }
    try {
      const saved = remember(
        await deps.store.save(
          { ...current, ownerID, ownerConfirmedAt: new Date().toISOString() },
          input.expectedRevision,
        ),
      )
      await deps.recordConfig(
        "config.agent.owner_changed",
        actor.id,
        agentID,
        saved.revision,
        Hash.sha256({ ownerID: saved.ownerID, confirmed: true }),
      )
      return saved
    } catch (cause) {
      if (!(cause instanceof Revision.ConflictError)) throw cause
      await load()
      return {
        conflict: {
          fields: [{ path: ["expectedRevision"], message: "The record changed; reload and retry." }],
          current: records.get(agentID),
        },
      }
    }
  }

  /** Turns a personal record into a shared one, with the agent's own account. The caller holds the write queue. */
  async function share(
    agentID: string,
    next: Pick<
      AgentRecord.Info,
      "scope" | "teamID" | "ownerID" | "backupOwnerID" | "purpose" | "riskTier" | "reviewDue"
    >,
  ) {
    const current = records.get(agentID)
    if (!current) throw new Error(`Agent ${agentID} has no record`)
    const principalID =
      current.principalID ??
      (await accounts()).find((account) => account.agentID === agentID && !account.disabled)?.id ??
      (await deps.createPrincipal?.(agentID, deps.names?.().find(([id]) => id === agentID)?.[1] ?? agentID)) ??
      null
    const now = new Date().toISOString()
    return remember(
      await deps.store.save(
        {
          ...current,
          ...next,
          liveTier: next.riskTier,
          actsAs: principalID ? "agent" : "user",
          principalID: principalID as AgentRecord.Info["principalID"],
          state: "configuring",
          statusReason: null,
          listed: true,
          ownerConfirmedAt: now,
          lastReviewedAt: now,
        },
        current.revision,
      ),
    )
  }

  /** The owner, purpose and tier an approved request gave a new agent. The caller holds the write queue. */
  async function hire(agentID: string, next: Pick<AgentRecord.Info, "ownerID" | "purpose" | "riskTier">) {
    const current = records.get(agentID)
    if (!current) throw new Error(`Agent ${agentID} has no record`)
    return remember(await deps.store.save({ ...current, ...next, liveTier: next.riskTier }, current.revision))
  }

  const api = {
    get: (agentID: string, actor?: Auth.Actor) => {
      const record = visible(agentID, actor)
      return record ? structuredClone(record) : undefined
    },
    list: (actor?: Auth.Actor) => {
      if (actor) Access.requireAdmin(actor)
      const names = new Map(deps.names?.() ?? [])
      return [...records.values()]
        .map((record) => structuredClone(record))
        .map((record) =>
          record.scope === "personal" ? { ...record, name: names.get(record.agentID) ?? record.agentID } : record,
        )
        .toSorted((a, b) => a.agentID.localeCompare(b.agentID))
    },
    people: async (actor?: Auth.Actor) => {
      if (!actor) throw new Access.ForbiddenError("Sign in to list people")
      return (await accounts())
        .filter((account) => !account.disabled && !account.service)
        .map((account) => ({ id: account.id, name: account.name ?? account.id }))
        .toSorted((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    },
    update: (agentID: string, input: AgentRecord.UpdateInput, actor: Auth.Actor) =>
      deps.serialize(() => update(agentID, input, actor)),
    confirm: (agentID: string, input: AgentRecord.ConfirmInput, actor: Auth.Actor) =>
      deps.serialize(() => confirm(agentID, input, actor)),
    actsAs: (agentID: string, input: AgentRecord.ActsAsInput, actor: Auth.Actor) =>
      deps.serialize(() => setActsAs(agentID, input, actor)),
    prepareCreate,
    applyCreate,
    setExposure: (agentID: string, input: AgentRecord.ExposureInput, actor: Auth.Actor) =>
      deps.serialize(() => setExposure(agentID, input, actor)),
    pause: (agentID: string, input: AgentRecord.LifecycleInput, actor: Auth.Actor) =>
      deps.serialize(() =>
        changeState(
          agentID,
          input,
          actor,
          (record) =>
            record.state === "configuring" || record.state === "probation" || record.state === "active"
              ? "paused"
              : { errors: [{ path: ["state"], message: "Only a live agent can be paused" }] },
          "config.agent.paused",
          (record) => mayPause(record, actor),
        ),
      ),
    resume: (agentID: string, input: AgentRecord.LifecycleInput, actor: Auth.Actor) =>
      deps.serialize(() =>
        changeState(
          agentID,
          input,
          actor,
          async (record) =>
            record.state === "paused"
              ? await restored(agentID)
              : { errors: [{ path: ["state"], message: "Only a paused agent can be resumed" }] },
          "config.agent.resumed",
          (record) => mayPause(record, actor),
        ),
      ),
    suspend: (agentID: string, input: AgentRecord.LifecycleInput, actor: Auth.Actor) =>
      deps.serialize(() =>
        changeState(
          agentID,
          input,
          actor,
          (record) =>
            stopped.has(record.state) && record.state !== "paused"
              ? { errors: [{ path: ["state"], message: "This agent cannot be suspended" }] }
              : "suspended",
          "config.agent.suspended",
          () => Access.isAdmin(actor),
        ),
      ),
    lift: (agentID: string, input: AgentRecord.LifecycleInput, actor: Auth.Actor) =>
      deps.serialize(() =>
        changeState(
          agentID,
          input,
          actor,
          async (record) =>
            record.state === "suspended"
              ? await restored(agentID)
              : { errors: [{ path: ["state"], message: "Only a suspended agent can be lifted" }] },
          "config.agent.lifted",
          () => Access.isAdmin(actor),
        ),
      ),
    handOver: (userID: string, actor: Auth.Actor) => deps.serialize(() => handOver(userID, actor)),
    planHandOver: (agentID: string, input: AgentRecord.HandOverInput, actor: Auth.Actor) =>
      deps.serialize(() => planHandOver(agentID, input, actor)),
    enforceOwners: (deadlineDays: number, at: Date) => deps.serialize(() => enforceOwners(deadlineDays, at)),
    setTier: (agentID: string, input: AgentRecord.TierInput, actor: Auth.Actor) =>
      deps.serialize(() => setTier(agentID, input, actor)),
    shutdown: (agentID: string, input: AgentRecord.LifecycleInput, actor: Auth.Actor) =>
      deps.serialize(() =>
        changeState(
          agentID,
          input,
          actor,
          (record) =>
            record.state === "offboarded"
              ? { errors: [{ path: ["state"], message: "This agent is already shut down" }] }
              : "offboarded",
          "config.agent.shutdown",
          () => Access.isAdmin(actor),
        ),
      ),
    /** Why a new run or a further step must stop. Undefined when the agent may still act. */
    refusal: (agentID: string, step: "start" | "continue") => {
      const state = records.get(agentID)?.state
      if (!state) return undefined
      if (step === "start" && stopped.has(state)) return "This agent is unavailable."
      if (step === "continue" && (state === "suspended" || state === "offboarding" || state === "offboarded"))
        return "This agent is unavailable."
      return undefined
    },
  }

  return { api, share, hire, graduate, opened, published, mark, removed, reload, backfill, prepareCreate, applyCreate }
}

export type Service = Awaited<ReturnType<typeof create>>
