export * as Approvals from "./approvals"

import { Approval } from "@xone/contracts/approval"
import type { Auth } from "@xone/contracts/auth"
import type { ToolboxReview } from "@xone/contracts/toolbox-review"

import { Access } from "./access"
import type { AccessRequestStore } from "./access-request-store"
import type { AgentStore } from "./agent-store"
import type { Builder } from "./builder"
import type { RegistryStore } from "./registry-store"

type FieldError = { path: (string | number)[]; message: string }

export type Decided =
  { item: Approval.Item } | { errors: FieldError[] } | { conflict: { fields: FieldError[]; current: unknown } }

export interface Input {
  agentChanges: () => AgentStore.ChangeRequestRecord[]
  agentName: (agentID: string) => string | undefined
  registryChanges: () => RegistryStore.ChangeRequestRecord[]
  registryName: (itemID: string) => string | undefined
  toolboxReviews: () => ToolboxReview.Record[]
  toolboxName: (toolboxID: string) => string | undefined
  agents: Pick<Builder.Info["agents"], "approveChange" | "rejectChange">
  registry: Pick<Builder.Info["registry"], "approveChange" | "rejectChange">
  toolboxes: Pick<Builder.Info["toolboxes"], "approve" | "reject" | "approveChange" | "rejectChange">
  accessRequests: () => AccessRequestStore.Record[]
  canGrantAccess: (record: AccessRequestStore.Record, actor: Auth.Actor) => boolean
  approveAccess: (
    id: string,
    note: string | undefined,
    actor: Auth.Actor,
  ) => Promise<AccessRequestStore.Record | { errors: FieldError[] } | undefined>
  declineAccess: (
    id: string,
    note: string | undefined,
    actor: Auth.Actor,
  ) => Promise<AccessRequestStore.Record | { errors: FieldError[] } | undefined>
  personName: (userID: string) => string
  /** Promotions and requests for new agents, which their own modules decide. */
  requestItems?: () => Approval.Item[]
  decideRequest?: (
    id: string,
    action: "approve" | "reject",
    input: Approval.DecideInput,
    actor: Auth.Actor,
  ) => Promise<{ errors: FieldError[] } | { conflict: { fields: FieldError[]; current: unknown } } | undefined>
  /** Whether this person is refused a decision on something they contributed to. */
  refusesContributor: (actor: Auth.Actor) => boolean
  contributorsOfChange: (agentID: string, change: AgentStore.ChangeRequestRecord) => string[]
  toolboxContributors: (review: ToolboxReview.Record) => string[]
  /** Published versions waiting for a decision of their own. */
  versionItems: () => Approval.Item[]
  decideVersion: (
    item: Approval.Item,
    action: "approve" | "reject",
    note: string | null,
    actor: Auth.Actor,
  ) => Promise<{ errors: FieldError[] } | undefined | Record<string, never>>
}

/** One queue over agent releases, toolbox reviews and library changes. Open reviews are read in place. */
export function create(deps: Input) {
  function visible(actor: Auth.Actor) {
    return items().filter((item) => {
      if (item.kind !== "access") return Access.canDecide(actor)
      const record = deps.accessRequests().find((entry) => entry.id === item.id)
      return record !== undefined && deps.canGrantAccess(record, actor)
    })
  }

  function list(query: Approval.ListQuery, actor: Auth.Actor): Approval.Item[] {
    const shown = visible(actor)
    if (
      !Access.canDecide(actor) &&
      shown.length === 0 &&
      !deps.accessRequests().some((record) => deps.canGrantAccess(record, actor))
    )
      Access.requireDecide(actor)
    const state = query.state ?? "pending"
    return shown
      .filter((item) => (!query.kind || item.kind === query.kind) && (state === "all" || item.state === state))
      .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
      .map((item) => forActor(item, actor))
  }

  function get(id: string, actor: Auth.Actor): Approval.Item | undefined {
    const item = visible(actor).find((entry) => entry.id === id)
    if (!item && !Access.canDecide(actor)) {
      const record = deps.accessRequests().find((entry) => entry.id === id)
      if (!record || !deps.canGrantAccess(record, actor)) Access.requireDecide(actor)
    }
    return item && forActor(item, actor)
  }

  /** Says why this person's approve button is unavailable, before they press it. */
  function forActor(item: Approval.Item, actor: Auth.Actor): Approval.Item {
    if (item.state !== "pending" || item.kind === "access") return item
    // A published version is a new decision, so a contributor is refused while observing too.
    const ownVersion = isVersion(item) || item.kind === "promotion" || item.kind === "hiring"
    if ((ownVersion || deps.refusesContributor(actor)) && item.contributors?.includes(actor.id))
      return { ...item, blocked: "contributor" }
    return item.beforeGovernance && !Access.isAdmin(actor) ? { ...item, blocked: "admin" } : item
  }

  async function approve(id: string, input: Approval.DecideInput, actor: Auth.Actor): Promise<Decided | undefined> {
    return decide(id, input, actor, "approve")
  }

  async function reject(id: string, input: Approval.DecideInput, actor: Auth.Actor): Promise<Decided | undefined> {
    return decide(id, input, actor, "reject")
  }

  async function decide(
    id: string,
    rawInput: Approval.DecideInput,
    actor: Auth.Actor,
    action: "approve" | "reject",
  ): Promise<Decided | undefined> {
    const parsed = Approval.DecideInput.safeParse(rawInput)
    if (!parsed.success)
      return { errors: parsed.error.issues.map((issue) => ({ path: issue.path.map(String), message: issue.message })) }
    const access = deps.accessRequests().find((entry) => entry.id === id)
    if (access) {
      if (!deps.canGrantAccess(access, actor)) throw new Access.ForbiddenError("You cannot give this access")
    } else Access.requireDecide(actor)
    const item = items().find((entry) => entry.id === id)
    if (!item) return undefined
    if (item.state !== "pending") return { errors: [{ path: ["state"], message: `Review is already ${item.state}` }] }
    const note = parsed.data.note
    if (item.kind === "promotion" || item.kind === "hiring") {
      const result = await deps.decideRequest!(id, action, parsed.data, actor)
      if (result) return result
      const decided = items().find((entry) => entry.id === id)
      return decided ? { item: decided } : undefined
    }
    if (item.kind === "access") {
      const saved =
        action === "approve" ? await deps.approveAccess(id, note, actor) : await deps.declineAccess(id, note, actor)
      if (!saved) return undefined
      if ("errors" in saved) return { errors: saved.errors }
      const decided = items().find((entry) => entry.id === id)
      return decided ? { item: decided } : undefined
    }
    const saved = isVersion(item)
      ? await deps.decideVersion(item, action, note ?? null, actor)
      : await apply(item, note, actor, action)
    if (!saved) return undefined
    if ("errors" in saved) return { errors: saved.errors }
    if ("conflict" in saved) return { conflict: saved.conflict }
    const decided = items().find((entry) => entry.id === id)
    return decided ? { item: forActor(decided, actor) } : undefined
  }

  /** A version waiting on its own, not behind a change request or a toolbox review. */
  function isVersion(item: Approval.Item) {
    return item.id === `${item.subjectID}.${item.version}`
  }

  async function apply(item: Approval.Item, note: string | undefined, actor: Auth.Actor, action: "approve" | "reject") {
    const changeInput = { expectedRevision: item.revision ?? 0, ...(note ? { note } : {}) }
    if (item.kind === "agent" && item.changeID && item.revision)
      return action === "approve"
        ? deps.agents.approveChange(item.subjectID, item.changeID, changeInput, actor)
        : deps.agents.rejectChange(item.subjectID, item.changeID, changeInput, actor)
    if (item.kind === "library" && item.changeID && item.revision)
      return action === "approve"
        ? deps.registry.approveChange(item.subjectID, item.changeID, changeInput, actor)
        : deps.registry.rejectChange(item.subjectID, item.changeID, changeInput, actor)
    if (item.kind === "toolbox" && item.changeID && item.revision)
      return action === "approve"
        ? deps.toolboxes.approveChange(item.subjectID, item.changeID, changeInput, actor)
        : deps.toolboxes.rejectChange(item.subjectID, item.changeID, changeInput, actor)
    const draftInput = { expectedDraftVersion: item.version, ...(note ? { note } : {}) }
    if (item.kind === "toolbox")
      return action === "approve"
        ? deps.toolboxes.approve(item.subjectID, item.id, draftInput, actor)
        : deps.toolboxes.reject(item.subjectID, item.id, draftInput, actor)
    return { errors: [{ path: ["kind"], message: `Reviews of kind '${item.kind}' are not decided here yet` }] }
  }

  function items(): Approval.Item[] {
    const seen = new Set<string>()
    const listed: Approval.Item[] = []
    const add = (item: Approval.Item | undefined) => {
      if (!item || seen.has(item.id)) return
      seen.add(item.id)
      listed.push(item)
    }
    const built = (item: Approval.Item | undefined, contributors: () => string[]) =>
      add(item && { ...item, contributors: contributors() })
    for (const change of deps.agentChanges())
      built(fromChange("agent", change, deps.agentName(change.agentID)), () =>
        deps.contributorsOfChange(change.agentID, change),
      )
    for (const change of deps.registryChanges())
      built(fromChange("library", change, deps.registryName(change.itemID)), () => [change.authorID])
    for (const review of deps.toolboxReviews())
      built(fromToolboxReview(review, deps.toolboxName(review.toolboxID)), () => deps.toolboxContributors(review))
    deps.versionItems().forEach(add)
    deps.requestItems?.().forEach(add)
    for (const request of deps.accessRequests())
      add(fromAccess(request, deps.agentName(request.agentID), deps.personName))
    return listed
  }

  return { list, get, approve, reject }
}

function fromChange(
  kind: "agent" | "library",
  change: AgentStore.ChangeRequestRecord | RegistryStore.ChangeRequestRecord,
  name: string | undefined,
): Approval.Item | undefined {
  const review = change.review
  if (!review) return undefined
  return Approval.Item.parse({
    id: review.id,
    kind,
    subjectID: "agentID" in change ? change.agentID : change.itemID,
    subjectName: name ?? ("agentID" in change ? change.agentID : change.itemID),
    changeID: change.id,
    revision: review.revision,
    version: review.version,
    hash: review.hash,
    submitterID: review.submitterID,
    submitterName: review.submitterName,
    state: review.state,
    note: review.note,
    decisionNote: review.decisionNote,
    reviewerID: review.reviewerID,
    reviewerName: review.reviewerName,
    publishedVersion: review.publishedVersion,
    createdAt: review.createdAt,
    decidedAt: review.decidedAt,
  })
}

function fromAccess(
  request: AccessRequestStore.Record,
  name: string | undefined,
  personName: (userID: string) => string,
): Approval.Item {
  return Approval.Item.parse({
    id: request.id,
    kind: "access",
    subjectID: request.agentID,
    subjectName: name ?? request.agentID,
    version: 1,
    hash: request.id,
    submitterID: request.requesterID,
    submitterName: personName(request.requesterID),
    state: request.state === "declined" ? "rejected" : request.state,
    note: request.reason,
    decisionNote: request.decisionNote,
    reviewerID: request.reviewerID,
    reviewerName: request.reviewerID ? personName(request.reviewerID) : null,
    publishedVersion: null,
    createdAt: request.createdAt,
    decidedAt: request.decidedAt,
  })
}

function fromToolboxReview(review: ToolboxReview.Record, name: string | undefined): Approval.Item {
  return Approval.Item.parse({
    id: review.id,
    kind: "toolbox",
    subjectID: review.toolboxID,
    subjectName: name ?? review.toolboxID,
    ...(review.changeID ? { changeID: review.changeID } : {}),
    ...(review.revision ? { revision: review.revision } : {}),
    version: review.version,
    hash: review.hash,
    submitterID: review.submitterID,
    submitterName: review.submitterName,
    state: review.state,
    note: review.note,
    decisionNote: review.decisionNote,
    reviewerID: review.reviewerID,
    reviewerName: review.reviewerName,
    publishedVersion: review.publishedVersion,
    createdAt: review.createdAt,
    decidedAt: review.decidedAt,
  })
}
