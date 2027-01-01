export * as AccessRequests from "./access-requests"

import { AccessRequest } from "@xone/contracts/access-request"
import type { AgentSpec } from "@xone/contracts/agent-spec"
import type { Audit } from "@xone/contracts/audit"
import type { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"
import type { Knowledge } from "@xone/contracts/knowledge"

import { Access } from "./access"
import type { AccessRequestStore } from "./access-request-store"
import { Hash } from "./hash"
import type { ToolboxStore } from "./toolbox-store"

export interface Input {
  store: AccessRequestStore.Store
  spec: (agentID: string) => AgentSpec.Info | undefined
  listed: (agentID: string) => boolean
  published: (agentID: string) => boolean
  agentName: (agentID: string) => string | undefined
  mayUse: (agentID: string, actor: Auth.Actor) => boolean
  mayUseToolbox: (toolboxID: string, actor: Access.Person) => boolean
  toolbox: (id: string) => ToolboxStore.HeadRecord | undefined
  knowledgeBase: (id: string) => Knowledge.Info | undefined
  canGrant: (record: AccessRequestStore.Record, actor: Auth.Actor) => boolean
  grantors: (record: AccessRequestStore.Record) => Promise<string[]>
  grantUse: (agentID: string, userID: string, actor: Auth.Actor) => Promise<void>
  accounts: () => Promise<{ id: string; name: string; role: Auth.Role; disabled?: boolean }[]>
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

export async function create(deps: Input) {
  const records = new Map<string, AccessRequestStore.Record>()
  const readers = new Set<string>()
  const now = () => deps.now?.() ?? Date.now()
  const readerKey = (kind: "toolbox" | "knowledge", itemID: string, userID: string) => `${kind}:${itemID}:${userID}`

  async function load() {
    records.clear()
    readers.clear()
    for (const record of await deps.store.list()) records.set(record.id, record)
    for (const reader of await deps.store.readers()) readers.add(readerKey(reader.kind, reader.itemID, reader.userID))
  }

  function grantedRead(kind: "toolbox" | "knowledge", itemID: string, userID: string) {
    return readers.has(readerKey(kind, itemID, userID))
  }

  function maySee(agentID: string, actor: Auth.Actor) {
    return deps.mayUse(agentID, actor) || (deps.listed(agentID) && deps.published(agentID))
  }

  function missing(agentID: string, actor: Auth.Actor): { need: AccessRequest.Need; itemID: string } | undefined {
    if (!deps.mayUse(agentID, actor)) return { need: "use", itemID: agentID }
    const spec = deps.spec(agentID)
    if (!spec) return undefined
    for (const ref of spec.tools) {
      if (!("toolbox" in ref) || deps.mayUseToolbox(ref.toolbox, actor)) continue
      return { need: "tool", itemID: ref.toolbox }
    }
    for (const id of spec.knowledgeBases ?? []) {
      const base = deps.knowledgeBase(id)
      if (!base) continue
      if (Access.canReadKnowledge(base, actor) || grantedRead("knowledge", id, actor.id)) continue
      return { need: "knowledge", itemID: id }
    }
    return undefined
  }

  function openOf(requesterID: string, need: AccessRequest.Need, itemID: string) {
    return [...records.values()].find(
      (record) =>
        record.requesterID === requesterID &&
        record.need === need &&
        record.itemID === itemID &&
        record.state === "pending",
    )
  }

  function todayCount(requesterID: string) {
    const start = new Date(now())
    start.setUTCHours(0, 0, 0, 0)
    return [...records.values()].filter(
      (record) => record.requesterID === requesterID && Date.parse(record.createdAt) >= start.getTime(),
    ).length
  }

  async function names() {
    return new Map((await deps.accounts()).map((account) => [account.id, account.name]))
  }

  function publicOf(record: AccessRequestStore.Record, agentName: string): AccessRequest.Public {
    return AccessRequest.Public.parse({
      id: record.id,
      agentID: record.agentID,
      agentName,
      reason: record.reason,
      need: record.need,
      state: record.state,
      decisionNote: record.decisionNote,
      createdAt: record.createdAt,
      decidedAt: record.decidedAt,
    })
  }

  async function createRequest(agentID: string, input: AccessRequest.CreateInput, actor: Auth.Actor) {
    const parsed = AccessRequest.CreateInput.safeParse(input)
    if (!parsed.success)
      return { errors: parsed.error.issues.map((issue) => ({ path: issue.path.map(String), message: issue.message })) }
    if (!maySee(agentID, actor) || !deps.published(agentID)) return undefined
    const need = missing(agentID, actor)
    if (!need) return { errors: [{ path: ["agentID"], message: "You already have the access this agent needs" }] }
    const existing = openOf(actor.id, need.need, need.itemID)
    if (existing) return publicOf(existing, deps.agentName(agentID) ?? agentID)
    if (todayCount(actor.id) >= AccessRequest.DAILY_LIMIT)
      return { errors: [{ path: ["reason"], message: "You have reached today's limit for access requests" }] }
    const saved = await deps.store.insert({
      id: Id.create("accessRequest"),
      agentID,
      requesterID: actor.id,
      reason: parsed.data.reason,
      need: need.need,
      itemID: need.itemID,
      state: "pending",
      decisionNote: null,
      reviewerID: null,
      createdAt: new Date(now()).toISOString(),
      decidedAt: null,
    })
    records.set(saved.id, saved)
    await deps.recordConfig("config.agent.access_requested", actor.id, saved.id, null, Hash.sha256(saved))
    return publicOf(saved, deps.agentName(agentID) ?? agentID)
  }

  async function decide(id: string, note: string | undefined, actor: Auth.Actor, approve: boolean) {
    const current = records.get(id)
    if (!current) return undefined
    if (!deps.canGrant(current, actor)) throw new Access.ForbiddenError("You cannot give this access")
    if (current.state !== "pending")
      return { errors: [{ path: ["state"], message: `Request is already ${current.state}` }] }
    if (approve) {
      if (current.need === "use") await deps.grantUse(current.agentID, current.requesterID, actor)
      if (current.need === "tool") {
        await deps.store.addReader({ kind: "toolbox", itemID: current.itemID, userID: current.requesterID })
        readers.add(readerKey("toolbox", current.itemID, current.requesterID))
      }
      if (current.need === "knowledge") {
        await deps.store.addReader({ kind: "knowledge", itemID: current.itemID, userID: current.requesterID })
        readers.add(readerKey("knowledge", current.itemID, current.requesterID))
      }
    }
    const saved = await deps.store.save({
      ...current,
      state: approve ? "approved" : "declined",
      decisionNote: note?.trim() ? note.trim() : null,
      reviewerID: actor.id,
      decidedAt: new Date(now()).toISOString(),
    })
    records.set(saved.id, saved)
    await deps.recordConfig(
      approve ? "config.agent.access_approved" : "config.agent.access_declined",
      actor.id,
      saved.id,
      null,
      Hash.sha256(saved),
    )
    return saved
  }

  /** Declines what is still open for an agent that was shut down: there is nothing left to give. */
  async function closeFor(agentID: string, actorID: string | null) {
    for (const current of [...records.values()]) {
      if (current.agentID !== agentID || current.state !== "pending") continue
      const saved = await deps.store.save({
        ...current,
        state: "declined",
        decisionNote: "This agent was shut down.",
        reviewerID: null,
        decidedAt: new Date(now()).toISOString(),
      })
      records.set(saved.id, saved)
      await deps.recordConfig("config.agent.access_declined", actorID, saved.id, null, Hash.sha256(saved))
    }
  }

  await load()

  return {
    closeFor: (agentID: string, actorID: string | null) => deps.serialize(() => closeFor(agentID, actorID)),
    maySee,
    missing,
    grantedToolbox: (toolboxID: string, userID: string) => grantedRead("toolbox", toolboxID, userID),
    grantedKnowledge: (baseID: string, userID: string) => grantedRead("knowledge", baseID, userID),
    get: (id: string) => records.get(id),
    list: () => [...records.values()].map((record) => structuredClone(record)),
    openFor: (requesterID: string, agentID: string) =>
      [...records.values()].find(
        (record) => record.requesterID === requesterID && record.agentID === agentID && record.state === "pending",
      ),
    mine: async (actor: Auth.Actor) =>
      [...records.values()]
        .filter((record) => record.requesterID === actor.id)
        .map((record) => publicOf(record, deps.agentName(record.agentID) ?? record.agentID))
        .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt)),
    view: async (record: AccessRequestStore.Record, actor: Auth.Actor) => {
      const lookup = await names()
      const agentName = deps.agentName(record.agentID) ?? record.agentID
      if (record.requesterID === actor.id)
        return { ...publicOf(record, agentName), requesterName: lookup.get(actor.id) ?? "" }
      if (!deps.canGrant(record, actor) && record.reviewerID !== actor.id) return undefined
      return {
        ...publicOf(record, agentName),
        requesterName: lookup.get(record.requesterID) ?? record.requesterID,
      }
    },
    grantors: (record: AccessRequestStore.Record) => deps.grantors(record),
    canGrant: deps.canGrant,
    request: (agentID: string, input: AccessRequest.CreateInput, actor: Auth.Actor) =>
      deps.serialize(() => createRequest(agentID, input, actor)),
    approve: (id: string, note: string | undefined, actor: Auth.Actor) =>
      deps.serialize(() => decide(id, note, actor, true)),
    decline: (id: string, note: string | undefined, actor: Auth.Actor) =>
      deps.serialize(() => decide(id, note, actor, false)),
    reload: () => load(),
    close: () => deps.store.close(),
  }
}
