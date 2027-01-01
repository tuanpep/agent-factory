export * as Account from "./account"

import type { IdentityStore } from "@xone/builder/identity-store"
import type { Auth } from "@xone/contracts/auth"

/** Normalize an email at the boundary so lookups and uniqueness are case-insensitive. */
export function normalizeEmail(email: string) {
  return email.trim().toLowerCase()
}

/** The public account shape. The password hash never leaves the server. */
export function publicUser(account: IdentityStore.Account): Auth.User {
  return {
    id: account.id as Auth.User["id"],
    email: account.email,
    name: account.name,
    role: account.role,
    approver: account.approver ?? account.role === "admin",
    ...(account.region ? { region: account.region } : {}),
    disabled: account.disabled,
    service: account.service === true,
    ...(account.agentID ? { agentID: account.agentID as Auth.User["agentID"] } : {}),
    createdAt: account.createdAt,
    updatedAt: account.updatedAt,
  }
}
