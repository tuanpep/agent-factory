export * as Auth from "./auth"

import { z } from "zod"

import { Id } from "./id"

/** Password inputs are capped so an attacker cannot send huge strings to argon2. */
const PASSWORD_MIN_LENGTH = 12
const PASSWORD_MAX_LENGTH = 256

/** Passwords people set or change must be 12 to 256 characters. */
export const NewPassword = z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH)

/** Invite and password-reset links live for 48 hours and may be used once. */
export const LINK_TTL_MS = 48 * 60 * 60 * 1000

export const ACCEPT_INVITE_PATH = "/accept-invite"
export const RESET_PASSWORD_PATH = "/reset-password"

export function inviteLink(baseUrl: string, token: string) {
  return `${baseUrl.replace(/\/+$/, "")}${ACCEPT_INVITE_PATH}?token=${encodeURIComponent(token)}`
}

export function resetLink(baseUrl: string, token: string) {
  return `${baseUrl.replace(/\/+$/, "")}${RESET_PASSWORD_PATH}?token=${encodeURIComponent(token)}`
}

export const Role = z.enum(["admin", "contributor"])
export type Role = z.infer<typeof Role>

export const User = z.object({
  id: Id.User,
  email: z.string(),
  name: z.string(),
  role: Role,
  disabled: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type User = z.infer<typeof User>

export const Actor = z.object({
  id: Id.User,
  email: z.string(),
  name: z.string(),
  role: Role,
})
export type Actor = z.infer<typeof Actor>

export const LoginInput = z.object({
  email: z.string().min(1),
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
})
export type LoginInput = z.infer<typeof LoginInput>

/** Creates an account without a password; the invitee sets one by accepting the returned link. */
export const InviteUserInput = z.object({
  email: z.string().min(1),
  name: z.string().min(1),
  role: Role,
})
export type InviteUserInput = z.infer<typeof InviteUserInput>

export const UpdateUserInput = z.object({
  name: z.string().min(1).optional(),
  role: Role.optional(),
  disabled: z.boolean().optional(),
})
export type UpdateUserInput = z.infer<typeof UpdateUserInput>

export const PasswordInput = z.object({
  currentPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  newPassword: NewPassword,
})
export type PasswordInput = z.infer<typeof PasswordInput>

/** Accepts an invite or password-reset link, setting the account password and revoking its sessions and tokens. */
export const AcceptInviteInput = z.object({
  token: z.string().min(1),
  password: NewPassword,
})
export type AcceptInviteInput = z.infer<typeof AcceptInviteInput>

export const AcceptResetInput = z.object({
  token: z.string().min(1),
  password: NewPassword,
})
export type AcceptResetInput = z.infer<typeof AcceptResetInput>

export const ForgotPasswordInput = z.object({
  email: z.string().trim().min(1),
})
export type ForgotPasswordInput = z.infer<typeof ForgotPasswordInput>

export const ForgotPasswordResult = z.object({ ok: z.literal(true) })
export type ForgotPasswordResult = z.infer<typeof ForgotPasswordResult>

/** Returned by admin invite/reset-link routes. The raw token is only inside `link`; the store keeps its digest. */
export const IssuedLink = z.object({
  user: User,
  link: z.string().min(1),
  expiresAt: z.string(),
})
export type IssuedLink = z.infer<typeof IssuedLink>

export const Scope = z.enum(["read", "write", "admin"])
export type Scope = z.infer<typeof Scope>

export const DEFAULT_TOKEN_EXPIRY_DAYS = 90
export const MAX_TOKEN_EXPIRY_DAYS = 365

/** Public metadata for a personal access token. The digest and the raw token are never returned in lists. */
export const Token = z.object({
  id: Id.Token,
  name: z.string().min(1),
  scopes: z.array(Scope).min(1),
  expiresAt: z.string(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
})
export type Token = z.infer<typeof Token>

export const CreateTokenInput = z.object({
  name: z.string().trim().min(1).max(100),
  scopes: z.array(Scope).min(1),
  /** Days until expiry; defaults to 90 and may not exceed one year. */
  expiresInDays: z.number().int().min(1).max(MAX_TOKEN_EXPIRY_DAYS).optional(),
})
export type CreateTokenInput = z.infer<typeof CreateTokenInput>

/** Returned once when a token is created; the raw `token` is not stored and cannot be read again. */
export const CreatedToken = Token.extend({ token: z.string().min(1) })
export type CreatedToken = z.infer<typeof CreatedToken>

/** Public view of an authenticated session. Tokens and token hashes are never returned; `id` is opaque. */
export const Session = z.object({
  id: z.string().min(1),
  createdAt: z.string(),
  lastSeenAt: z.string(),
  expiresAt: z.string(),
  idleExpiresAt: z.string(),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
  current: z.boolean(),
})
export type Session = z.infer<typeof Session>
