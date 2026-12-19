export * as Bootstrap from "./bootstrap"

import type { IdentityStore } from "@xone/builder/identity-store"
import { SecretBox } from "@xone/builder/secret-box"
import { Auth } from "@xone/contracts/auth"
import { Hosts } from "@xone/contracts/hosts"
import { Id } from "@xone/contracts/id"

import { Account } from "./auth/account"
import { Password } from "./auth/password"

/**
 * Creates the first admin from environment variables when no accounts exist. Existing accounts are never changed;
 * missing or weak bootstrap settings fail startup with a clear message. The password is never logged.
 */
export async function admin(identity: IdentityStore.Store, env: Record<string, string | undefined>) {
  if ((await identity.listUsers()).length > 0) return false
  const email = Account.normalizeEmail(env.XONE_BOOTSTRAP_ADMIN_EMAIL ?? "")
  const password = env.XONE_BOOTSTRAP_ADMIN_PASSWORD ?? ""
  const name = env.XONE_BOOTSTRAP_ADMIN_NAME?.trim() || "Admin"
  if (!email || !password)
    throw new Error(
      "No accounts exist yet. Set XONE_BOOTSTRAP_ADMIN_EMAIL and XONE_BOOTSTRAP_ADMIN_PASSWORD (12+ characters) to create the first admin.",
    )
  const parsed = Auth.InviteUserInput.safeParse({ email, name, role: "admin" })
  const passwordCheck = Auth.NewPassword.safeParse(password)
  if (!parsed.success || !passwordCheck.success) {
    const issues = [
      ...(parsed.success ? [] : parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`)),
      ...(passwordCheck.success ? [] : passwordCheck.error.issues.map((issue) => `password: ${issue.message}`)),
    ]
    throw new Error(`Invalid bootstrap admin configuration: ${issues.join("; ")}`)
  }
  const now = new Date().toISOString()
  await identity.createUser({
    id: Id.create("user"),
    email: parsed.data.email,
    name: parsed.data.name,
    role: parsed.data.role,
    passwordHash: await Password.hash(passwordCheck.data),
    disabled: false,
    createdAt: now,
    updatedAt: now,
  })
  return true
}

/**
 * Parses `XONE_SECRET_KEYS` (`id:base64key,...`) and `XONE_SECRET_KEY_ACTIVE`. Neither set means no keyring; setting
 * either validates strictly and throws on a malformed key, wrong length or a missing active key.
 */
export async function secretKeyring(env: Record<string, string | undefined>): Promise<SecretBox.Keyring | undefined> {
  const rawKeys = env.XONE_SECRET_KEYS
  const active = env.XONE_SECRET_KEY_ACTIVE?.trim()
  if (rawKeys === undefined && env.XONE_SECRET_KEY_ACTIVE === undefined) return undefined
  if (!active) throw new Error("XONE_SECRET_KEY_ACTIVE is required when XONE_SECRET_KEYS is set")
  const keys: Record<string, string> = {}
  for (const raw of rawKeys?.split(",") ?? []) {
    const entry = raw.trim()
    if (!entry) continue
    const index = entry.indexOf(":")
    if (index <= 0 || index === entry.length - 1)
      throw new Error("XONE_SECRET_KEYS entries must be id:base64key pairs separated by commas")
    const id = entry.slice(0, index).trim()
    const encoded = entry.slice(index + 1).trim()
    if (!id || !encoded) throw new Error("XONE_SECRET_KEYS entries must be id:base64key pairs separated by commas")
    if (id in keys) throw new Error(`XONE_SECRET_KEYS lists key '${id}' more than once`)
    keys[id] = encoded
  }
  if (!Object.keys(keys).length) throw new Error("XONE_SECRET_KEYS must list at least one id:base64key pair")
  const keyring: SecretBox.Keyring = { active, keys }
  await SecretBox.create(keyring)
  return keyring
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"])

function hostName(entry: string) {
  const value = entry.trim().toLowerCase()
  const end = value.startsWith("[") ? value.indexOf("]") + 1 : value.lastIndexOf(":")
  return end > 0 ? value.slice(0, end) : value
}

/** Secure is the default unless every allowed host is localhost, 127.0.0.1 or [::1]. */
export function defaultCookieSecure(allowedHosts: readonly string[]) {
  return !allowedHosts.every((host) => LOCAL_HOSTS.has(hostName(host)))
}

/**
 * `XONE_COOKIE_SECURE=0` opts out and `1`/`true` forces Secure. Otherwise Secure is the default unless every allowed
 * host (`XONE_ALLOWED_HOSTS`) is local.
 */
export function cookieSecure(env: Record<string, string | undefined>) {
  const value = env.XONE_COOKIE_SECURE?.trim().toLowerCase()
  if (value === "0" || value === "false") return false
  if (value === "1" || value === "true") return true
  return defaultCookieSecure(Hosts.parse(env.XONE_ALLOWED_HOSTS))
}
