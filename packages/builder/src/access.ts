export * as Access from "./access"

import type { Auth } from "@xone/contracts/auth"
import type { Knowledge } from "@xone/contracts/knowledge"
import type { Toolbox } from "@xone/contracts/toolbox"

/** Thrown when the authenticated actor may not perform a toolbox operation. The server maps it to HTTP 403. */
export class ForbiddenError extends Error {
  override name = "ForbiddenError"
}

/** A run of an agent with no published version, asked for by someone who may not run its draft. */
export class NotPublishedError extends Error {
  override name = "NotPublishedError"
}

/** A run named a version or label that is not the one its session is pinned to. */
export class SelectorConflictError extends Error {
  override name = "SelectorConflictError"
  constructor(
    readonly field: "version" | "label",
    message: string,
  ) {
    super(message)
  }
}

/** The session does not exist, or is not the caller's to continue. The two are told apart to nobody. */
export class SessionNotFoundError extends Error {
  override name = "SessionNotFoundError"
}

/** The part of an actor that decides what they may use. */
export type Person = Pick<Auth.Actor, "id" | "role"> & { approver?: boolean }

export function actor(user: Auth.User): Auth.Actor {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    ...(user.approver === true || (user.approver === undefined && user.role === "admin") ? { approver: true } : {}),
  }
}

export function isAdmin(actor: Person): boolean {
  return actor.role === "admin"
}

/** Admins decide, and so does anyone an admin has given the approver duty. */
export function canDecide(actor: Person & { approver?: boolean }): boolean {
  return isAdmin(actor) || actor.approver === true
}

export function requireDecide(actor: Person & { approver?: boolean }): void {
  if (!canDecide(actor)) throw new ForbiddenError("Approver duty required")
}

/** Workspace roles, lowest to highest. Install admin is treated as workspace admin by the workspace service. */
export const WORKSPACE_RANK = { viewer: 1, builder: 2, operator: 3, admin: 4 } as const

export function workspaceAtLeast(
  role: keyof typeof WORKSPACE_RANK | undefined,
  minimum: keyof typeof WORKSPACE_RANK,
): boolean {
  return role !== undefined && WORKSPACE_RANK[role] >= WORKSPACE_RANK[minimum]
}

/** A personal agent, one with an owner here, is hidden from everyone but that owner. Admins are no exception. */
export function hiddenFrom(personalOwner: string | undefined, userID: string | undefined): boolean {
  return personalOwner !== undefined && personalOwner !== userID
}

export function isOwner(ownerID: string | null, actor: Auth.Actor): boolean {
  return ownerID !== null && ownerID === actor.id
}

/** Runs and saved approvals belong to the user who started or saved them. Admins manage every one. */
export function canManage(ownerID: string | null, actor: Auth.Actor): boolean {
  return isAdmin(actor) || isOwner(ownerID, actor)
}

/**
 * Whether an agent-scoped API key may name this agent. A signed-in caller is limited by access grants, which
 * `AgentGrants.mayUse` decides. A key may run only its own agent, and only while that caller still has a grant
 * or maintains it.
 */
export function canRunAgent(agentID: string, agentKey: { agentID: string } | undefined): boolean {
  return agentKey === undefined || agentKey.agentID === agentID
}

export function isMaintainer(maintainers: readonly string[], actor: Person): boolean {
  return maintainers.includes(actor.id)
}

/** Admins maintain every toolbox; other users maintain the toolboxes that list them. */
export function canMaintain(maintainers: readonly string[], actor: Person): boolean {
  return isAdmin(actor) || isMaintainer(maintainers, actor)
}

/** Private toolboxes are readable only by their maintainers; org toolboxes by every signed-in user. */
export function canRead(
  maintainers: readonly string[],
  visibility: Toolbox.Visibility | undefined,
  actor: Person,
): boolean {
  return canMaintain(maintainers, actor) || visibility === "org"
}

/** Anyone who can read a toolbox may propose a change request against it. */
export function canPropose(
  maintainers: readonly string[],
  visibility: Toolbox.Visibility | undefined,
  actor: Auth.Actor,
): boolean {
  return canRead(maintainers, visibility, actor)
}

/** Owners and admins manage a knowledge base; org bases are readable by every signed-in user. */
export function canReadKnowledge(base: Knowledge.Info, actor: Auth.Actor): boolean {
  return canManage(base.ownerID, actor) || base.visibility === "org"
}

/**
 * Whether a run may retrieve from a base. Narrower than reading it: an admin's runs see only org bases and their own.
 */
export function canRetrieveKnowledge(base: Knowledge.Info, userID: string | undefined): boolean {
  return base.visibility === "org" || (userID !== undefined && base.ownerID === userID)
}

export function requireAdmin(actor: Auth.Actor): void {
  if (!isAdmin(actor)) throw new ForbiddenError("Admin role required")
}

export function requireMaintain(maintainers: readonly string[], actor: Auth.Actor): void {
  if (!canMaintain(maintainers, actor))
    throw new ForbiddenError("Only the toolbox maintainers or an admin may change this toolbox")
}

export function requireRead(
  maintainers: readonly string[],
  visibility: Toolbox.Visibility | undefined,
  actor: Auth.Actor,
): void {
  if (!canRead(maintainers, visibility, actor)) throw new ForbiddenError("Only the toolbox maintainers may read it")
}

export function requirePropose(
  maintainers: readonly string[],
  visibility: Toolbox.Visibility | undefined,
  actor: Auth.Actor,
): void {
  if (!canPropose(maintainers, visibility, actor))
    throw new ForbiddenError("Only the toolbox maintainers may propose changes")
}

export function requireOwnerOrAdmin(ownerID: string | null, actor: Auth.Actor): void {
  if (!canManage(ownerID, actor)) throw new ForbiddenError("Only the toolbox owner or an admin may change this toolbox")
}

/** Lifecycle changes (deprecate, yank, undeprecate) belong to the toolbox owner or an admin. */
export function requireLifecycleManager(ownerID: string | null, actor: Auth.Actor): void {
  if (!canManage(ownerID, actor))
    throw new ForbiddenError("Only the toolbox owner or an admin may deprecate or yank its versions")
}

/** Direct publishing is limited to admins acting on legacy toolboxes or their own; other toolboxes need review. */
export function canDirectPublish(ownerID: string | null, actor: Auth.Actor): boolean {
  return isAdmin(actor) && (ownerID === null || ownerID === actor.id)
}
/** Admins maintain every registry item and agent; other users maintain the items that list them. */
export function canMaintainItem(maintainers: readonly string[], actor: Auth.Actor): boolean {
  return canMaintain(maintainers, actor)
}

export function requireItemMaintainer(maintainers: readonly string[], actor: Auth.Actor): void {
  if (!canMaintainItem(maintainers, actor))
    throw new ForbiddenError("Admin role required or item maintainer role required to change this item")
}

export function requireAgentMaintainer(maintainers: readonly string[], actor: Auth.Actor): void {
  if (!canMaintain(maintainers, actor))
    throw new ForbiddenError("Admin role required or agent maintainer role required to change this agent")
}

export function requireAgentRead(maintainers: readonly string[], actor: Auth.Actor): void {
  if (!canMaintain(maintainers, actor))
    throw new ForbiddenError("Only the agent maintainers or an admin may read this agent")
}

/** Registry writes, publishing a version and moving a label (including the protected `production` label) belong to
 * the item's maintainers or admins. */
export function canManageRegistry(actor: Auth.Actor): boolean {
  return isAdmin(actor)
}

export function requireRegistryAdmin(actor: Auth.Actor): void {
  if (!canManageRegistry(actor))
    throw new ForbiddenError("Admin role required to change registry items, publish or move labels")
}

/** Shared agent memory belongs to the agent's maintainers; admins maintain every agent. */
export function canMaintainSharedMemory(actor: Auth.Actor): boolean {
  return isAdmin(actor)
}

/** Only an agent's maintainer may seed, review, edit, promote or purge its shared memory. */
export function requireSharedMemoryMaintainer(actor: Auth.Actor): void {
  if (!canMaintainSharedMemory(actor))
    throw new ForbiddenError("Only an agent maintainer or an admin may manage shared memory")
}
