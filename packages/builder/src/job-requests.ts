export * as JobRequests from "./job-requests"

import type { Approval } from "@xone/contracts/approval"
import type { AgentRecord } from "@xone/contracts/agent-record"
import type { AgentSpec } from "@xone/contracts/agent-spec"
import type { Audit } from "@xone/contracts/audit"
import type { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"
import { JobRequest } from "@xone/contracts/job-request"

import { Access } from "./access"
import type { AgentRequestStore } from "./agent-request-store"
import { Governance } from "./governance"
import { Hash } from "./hash"

type FieldError = AgentSpec.FieldError
type Row = AgentRequestStore.HiringRecord

/** The most requests one person may have waiting. */
export const OPEN_LIMIT = 5

export interface Input {
  store: AgentRequestStore.Store
  /** Agents that came from an approved request. Their tier holds whatever the governance mode. */
  hired: Set<string>
  accounts: () => Promise<{ id: string; name?: string; disabled: boolean; service?: boolean }[]>
  nameTaken: (name: string) => boolean
  /** Whether this person builds agents at all, and so sets up what was asked for. */
  builds: (agentID: string, actor: Auth.Actor) => boolean
  /** Creates the agent record and its first draft. */
  hire: (input: {
    description: JobRequest.Description
    prompt: string
    requesterID: string
    riskTier: AgentRecord.RiskTier
    builderID?: string
    actor: Auth.Actor
  }) => Promise<{ agentID: string } | { errors: FieldError[] }>
  notify: (record: AgentRequestStore.Record) => Promise<void>
  serialize: <T>(task: () => Promise<T>) => Promise<T>
  recordConfig: (
    type: Audit.ConfigType,
    actor: string | null,
    target: string,
    version: number | null,
    hash: string | null,
  ) => Promise<unknown>
}

/** What each class of call does in a tier. */
export function permissionsOf(tier: AgentRecord.RiskTier): JobRequest.PermissionSet {
  return {
    read: Governance.action(tier, "read"),
    write: Governance.action(tier, "write"),
    destructive: Governance.action(tier, "destructive"),
  }
}

export function promptOf(description: JobRequest.Description) {
  const list = (items: string[]) => items.map((item) => `- ${item}`).join("\n")
  return [
    description.purpose,
    `Your tasks:\n${list(description.inScope)}`,
    `Not your tasks. Refuse them and say who to ask:\n${list(description.outOfScope)}`,
    `Systems you work with:\n${list(description.systems)}`,
    `Limits:\n${description.limits}`,
  ].join("\n\n")
}

export async function create(deps: Input) {
  const records = new Map<string, Row>()

  function remember(record: Row) {
    records.set(record.id, record)
    if (record.data.agentID) deps.hired.add(record.data.agentID)
    return record
  }

  async function load() {
    records.clear()
    deps.hired.clear()
    for (const record of await deps.store.list()) if (record.kind === "hiring") remember(record)
  }

  await load()

  const sees = (record: Row, actor: Auth.Actor) =>
    record.requesterID === actor.id ||
    Access.canDecide(actor) ||
    (record.data.agentID !== null && deps.builds(record.data.agentID, actor))

  async function view(record: Row): Promise<JobRequest.Info> {
    const people = new Map((await deps.accounts()).map((account) => [account.id, account.name ?? account.id]))
    const { description } = record.data
    return JobRequest.Info.parse({
      ...record.data,
      id: record.id,
      requesterID: record.requesterID,
      requesterName: people.get(record.requesterID) ?? record.requesterID,
      contactName: people.get(description.contactID) ?? description.contactID,
      state: record.state,
      reviewerID: record.reviewerID,
      createdAt: record.createdAt,
      decidedAt: record.decidedAt,
    })
  }

  async function request(
    raw: JobRequest.Description,
    actor: Auth.Actor,
  ): Promise<JobRequest.Info | { errors: FieldError[] }> {
    const parsed = JobRequest.Description.safeParse(raw)
    if (!parsed.success)
      return { errors: parsed.error.issues.map((issue) => ({ path: issue.path.map(String), message: issue.message })) }
    const description = parsed.data
    const contact = (await deps.accounts()).find((account) => account.id === description.contactID)
    if (!contact || contact.disabled || contact.service)
      return { errors: [{ path: ["contactID"], message: "Choose an active person" }] }
    if (deps.nameTaken(description.name))
      return { errors: [{ path: ["name"], message: `An agent named '${description.name}' already exists` }] }
    const waiting = [...records.values()].filter((item) => item.requesterID === actor.id && item.state === "pending")
    if (waiting.length >= OPEN_LIMIT)
      return { errors: [{ path: ["name"], message: "You already have as many requests waiting as you may" }] }
    const record: Row = {
      id: Id.create("jobRequest"),
      kind: "hiring",
      agentID: null,
      requesterID: actor.id,
      state: "pending",
      revision: 1,
      reviewerID: null,
      createdAt: new Date().toISOString(),
      decidedAt: null,
      data: { description, agentID: null, riskTier: null, permissions: null, note: null },
    }
    await deps.store.insert(record)
    remember(record)
    await deps.recordConfig("config.agent.hire_requested", actor.id, record.id, null, Hash.sha256(description))
    await deps.notify(record)
    return view(record)
  }

  /** The caller holds the write queue. */
  async function decide(
    id: string,
    action: "approve" | "reject",
    input: Approval.DecideInput,
    actor: Auth.Actor,
  ): Promise<{ errors: FieldError[] } | Record<string, never>> {
    Access.requireDecide(actor)
    const record = records.get(id)!
    if (record.state !== "pending") return { errors: [{ path: ["state"], message: `Request is ${record.state}` }] }
    if (action === "reject" && !input.note) return { errors: [{ path: ["note"], message: "Say why" }] }
    if (action === "approve" && record.requesterID === actor.id)
      throw new Access.ForbiddenError("You asked for this agent, so another person has to approve it")
    const decided: Row = {
      ...record,
      state: action === "approve" ? "approved" : "rejected",
      reviewerID: actor.id,
      decidedAt: new Date().toISOString(),
      data: { ...record.data, note: input.note ?? null },
    }
    // Claimed before anything is made, so two approvals make one agent.
    const claimed = remember((await deps.store.save(decided, record.revision)) as Row)
    let saved = claimed
    if (action === "approve") {
      const riskTier = input.riskTier ?? "read-only"
      const made = await deps.hire({
        description: record.data.description,
        prompt: promptOf(record.data.description),
        requesterID: record.requesterID,
        riskTier,
        ...(input.builderID ? { builderID: input.builderID } : {}),
        actor,
      })
      if ("errors" in made) {
        remember((await deps.store.save({ ...record, revision: claimed.revision }, claimed.revision)) as Row)
        return made
      }
      saved = remember(
        (await deps.store.save(
          {
            ...claimed,
            data: { ...claimed.data, agentID: made.agentID as never, riskTier, permissions: permissionsOf(riskTier) },
          },
          claimed.revision,
        )) as Row,
      )
    }
    await deps.recordConfig(
      action === "approve" ? "config.agent.hire_approved" : "config.agent.hire_rejected",
      actor.id,
      saved.data.agentID ?? id,
      null,
      Hash.sha256(record.data.description),
    )
    await deps.notify(saved)
    return {}
  }

  function items(personName: (userID: string) => string): Approval.Item[] {
    return [...records.values()].map((record) => ({
      id: record.id,
      kind: "hiring" as const,
      subjectID: record.data.agentID ?? record.id,
      subjectName: record.data.description.name,
      version: record.revision,
      hash: Hash.sha256(record.data.description),
      submitterID: record.requesterID as Approval.Item["submitterID"],
      submitterName: personName(record.requesterID),
      state: record.state === "approved" ? "approved" : record.state === "rejected" ? "rejected" : "pending",
      note: record.data.description.purpose,
      decisionNote: record.data.note,
      reviewerID: record.reviewerID as Approval.Item["reviewerID"],
      reviewerName: record.reviewerID ? personName(record.reviewerID) : null,
      publishedVersion: null,
      createdAt: record.createdAt,
      decidedAt: record.decidedAt,
      contributors: [record.requesterID],
    }))
  }

  return {
    load,
    items,
    decide,
    all: () => [...records.values()],
    request: (input: JobRequest.Description, actor: Auth.Actor) => deps.serialize(() => request(input, actor)),
    list: async (actor: Auth.Actor) =>
      Promise.all(
        [...records.values()]
          .filter((record) => sees(record, actor))
          .toSorted((a, b) => b.id.localeCompare(a.id))
          .map(view),
      ),
    get: async (id: string, actor: Auth.Actor) => {
      const record = records.get(id)
      return record && sees(record, actor) ? view(record) : undefined
    },
  }
}

export type Service = Awaited<ReturnType<typeof create>>
