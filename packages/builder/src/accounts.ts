export * as Accounts from "./accounts"

import type { Auth } from "@xone/contracts/auth"

import type { AuditStore } from "./audit-store"
import type { IdentityStore } from "./identity-store"

export interface Deps {
  identity: IdentityStore.Store
  audit: AuditStore.Store
  /** What the platform reads from this admin's stored secrets. */
  secretUses?: (userID: string) => Promise<string[]>
  /** Moves or pauses shared agents the disabled person owns. Safe to repeat. */
  disabled?: (userID: string, actor: Auth.Actor) => Promise<void>
}

export function secretInUse(uses: readonly string[]) {
  return `The platform uses this admin's stored secrets for ${uses.join(", ")}. Point those at another admin's secret first`
}

/** Why an enabled admin may not be disabled or demoted, if they may not. */
export async function adminRefusal(deps: Deps, account: IdentityStore.Account) {
  const others = (await deps.identity.listUsers()).filter(
    (user) => user.id !== account.id && user.role === "admin" && !user.disabled,
  )
  if (!others.length) return "The last admin account cannot be disabled or demoted"
  const uses = (await deps.secretUses?.(account.id)) ?? []
  return uses.length ? secretInUse(uses) : undefined
}

/**
 * Changes an account the same way whoever asks, the user page or the company directory: the last admin is kept,
 * disabling ends sessions, tokens and grants and hands over agents, and every change is audited. Returns why it
 * was refused, changing nothing, or undefined.
 */
export async function change(
  deps: Deps,
  account: IdentityStore.Account,
  next: IdentityStore.Account,
  by: { actor: Auth.Actor; ip: string | null; userAgent: string | null },
): Promise<string | undefined> {
  const demoting = account.role === "admin" && next.role !== "admin"
  const disabling = !account.disabled && next.disabled
  if (account.role === "admin" && !account.disabled && (demoting || disabling)) {
    const refused = await adminRefusal(deps, account)
    if (refused) return refused
  }
  if (disabling) await deps.identity.updateUserAndRevokeSessions(next)
  else await deps.identity.updateUser(next)
  const record = (type: "user.role_changed" | "user.region_changed" | "user.disabled", reason: string) =>
    deps.audit.append({
      type,
      actor: by.actor.id,
      subject: account.id,
      ip: by.ip,
      userAgent: by.userAgent,
      outcome: "ok",
      reason,
    })
  if (next.role !== account.role) await record("user.role_changed", `${account.role}->${next.role}`)
  if (next.region !== account.region)
    await record("user.region_changed", `${account.region ?? "none"}->${next.region ?? "none"}`)
  if (next.disabled !== account.disabled) await record("user.disabled", next.disabled ? "disabled" : "enabled")
  // Last, so a hand-over that fails leaves the change above audited. Disabling again finishes it.
  if (next.disabled) await deps.disabled?.(account.id, by.actor)
  return undefined
}
