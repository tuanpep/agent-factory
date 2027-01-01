export * as Auth from "./auth"

import { z } from "zod"

import { Id } from "./id"
import { ModelChoice } from "./model-choice"
import { ReturnPath } from "./return-path"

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
  /** Install duty beside the role. Admins receive it at first; an admin may give it to a contributor. */
  approver: z.boolean().optional(),
  disabled: z.boolean(),
  /** A non-signing identity that triggers and agent keys may run as without a personal grant. */
  service: z.boolean().optional(),
  /** Set on the principal of one shared agent. That account cannot sign in. */
  agentID: Id.Agent.optional(),
  /** Set by an admin. Routing rules read it as `user.region`; the user cannot change it. */
  region: ModelChoice.Slug.optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type User = z.infer<typeof User>

/** Admin-only creation of a non-human account that may be selected as a trigger or key run-as identity. */
export const ServiceAccountInput = z.object({
  name: z.string().trim().min(1, "Use a service account name").max(100, "Use a name of at most 100 characters"),
})
export type ServiceAccountInput = z.infer<typeof ServiceAccountInput>

/**
 * Explicit consent for one user (`granteeID`) to start triggers and agent-key runs as another (`userID`). Only the
 * user whose identity is used may create or revoke it.
 */
export const RunAsGrant = z.object({
  userID: Id.User,
  granteeID: Id.User,
  createdAt: z.string(),
})
export type RunAsGrant = z.infer<typeof RunAsGrant>

export const RunAsGrantInput = z.object({ granteeID: Id.User })
export type RunAsGrantInput = z.infer<typeof RunAsGrantInput>

export const Actor = z.object({
  id: Id.User,
  email: z.string(),
  name: z.string(),
  role: Role,
  approver: z.boolean().optional(),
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
  /** Gives or takes the approver duty. Beside the role, not a role of its own. */
  approver: z.boolean().optional(),
  /** Null clears it. */
  region: ModelChoice.Slug.nullable().optional(),
})
export type UpdateUserInput = z.infer<typeof UpdateUserInput>

export const PasswordInput = z.object({
  currentPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  newPassword: NewPassword,
})
export type PasswordInput = z.infer<typeof PasswordInput>

/** Step-up confirmation for sensitive actions. A fresh MFA code is required when TOTP is enrolled. */
export const ReauthInput = z.object({
  password: z.string().min(1),
  code: z.string().min(1).optional(),
})
export type ReauthInput = z.infer<typeof ReauthInput>

export const ReauthResult = z.object({
  authenticatedAt: z.string(),
})
export type ReauthResult = z.infer<typeof ReauthResult>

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

/** Returned instead of a session when the account has MFA enrolled. */
export const MfaChallenge = z.object({
  mfaRequired: z.literal(true),
  challenge: z.string().min(1),
  expiresAt: z.string(),
})
export type MfaChallenge = z.infer<typeof MfaChallenge>

/** Session bearer token returned for API clients (passkey `method: "token"` sign-in). */
export const TokenResult = z.object({
  token: z.string().min(1),
  expiresAt: z.string(),
  user: User,
})
export type TokenResult = z.infer<typeof TokenResult>

export const LoginResult = z.union([User, MfaChallenge])
export type LoginResult = z.infer<typeof LoginResult>

/** Shown once when enrollment starts; the secret is sealed with the server keyring before storage. */
export const MfaEnrollResult = z.object({
  secret: z.string().min(1),
  otpauthUri: z.string().url(),
})
export type MfaEnrollResult = z.infer<typeof MfaEnrollResult>

export const MfaCodeInput = z.object({
  code: z.string().min(1),
})
export type MfaCodeInput = z.infer<typeof MfaCodeInput>

/** Recovery codes are shown once, when enrollment is confirmed. */
export const MfaConfirmResult = z.object({
  recoveryCodes: z.array(z.string().min(1)).length(10),
})
export type MfaConfirmResult = z.infer<typeof MfaConfirmResult>

export const MfaVerifyInput = z.object({
  challenge: z.string().min(1),
  code: z.string().min(1),
})
export type MfaVerifyInput = z.infer<typeof MfaVerifyInput>

export const MfaVerifyResult = User
export type MfaVerifyResult = z.infer<typeof MfaVerifyResult>

/** Public provider listing. Issuer, client IDs and secret references stay on the server. */
export const SsoProvider = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  /** Present for Google and GitHub so the sign-in page can use those product names and marks. */
  brand: z.enum(["google", "github"]).optional(),
})
export type SsoProvider = z.infer<typeof SsoProvider>

export const SsoStartInput = z.object({
  provider: z.string().min(1),
  /** Where to send the person once signed in. The server keeps only a same-site path. */
  next: z.string().max(ReturnPath.MAX_LENGTH).optional(),
})
export type SsoStartInput = z.infer<typeof SsoStartInput>

export const SsoStartResult = z.object({
  authorizationUrl: z.string().url(),
})
export type SsoStartResult = z.infer<typeof SsoStartResult>

/** One external sign-in linked to the signed-in account. `name` is the configured provider's display name. */
export const LinkedIdentity = z.object({
  provider: z.string().min(1),
  name: z.string().min(1),
  subject: z.string().min(1),
})
export type LinkedIdentity = z.infer<typeof LinkedIdentity>

export const UnlinkIdentityInput = z.object({
  provider: z.string().min(1),
  subject: z.string().min(1),
})
export type UnlinkIdentityInput = z.infer<typeof UnlinkIdentityInput>

const Base64URL = z.string().min(1)

/** Browser WebAuthn registration response, validated once at the HTTP boundary. */
export const RegistrationResponse = z.object({
  id: Base64URL,
  rawId: Base64URL,
  response: z.object({
    clientDataJSON: Base64URL,
    attestationObject: Base64URL,
    authenticatorData: Base64URL.optional(),
    transports: z.array(z.string()).optional(),
    publicKeyAlgorithm: z.number().optional(),
    publicKey: Base64URL.optional(),
  }),
  authenticatorAttachment: z.enum(["platform", "cross-platform"]).optional(),
  clientExtensionResults: z.record(z.string(), z.unknown()).default({}),
  type: z.literal("public-key"),
})
export type RegistrationResponse = z.infer<typeof RegistrationResponse>

/** Browser WebAuthn authentication response, validated once at the HTTP boundary. */
export const AuthenticationResponse = z.object({
  id: Base64URL,
  rawId: Base64URL,
  response: z.object({
    clientDataJSON: Base64URL,
    authenticatorData: Base64URL,
    signature: Base64URL,
    userHandle: z.string().optional(),
  }),
  authenticatorAttachment: z.enum(["platform", "cross-platform"]).optional(),
  clientExtensionResults: z.record(z.string(), z.unknown()).default({}),
  type: z.literal("public-key"),
})
export type AuthenticationResponse = z.infer<typeof AuthenticationResponse>

export const PasskeyRegistrationOptions = z.looseObject({
  challenge: z.string().min(1),
  rp: z.object({ id: z.string().min(1), name: z.string().min(1) }),
  user: z.object({ id: z.string(), name: z.string(), displayName: z.string() }),
  pubKeyCredParams: z.array(z.unknown()),
  excludeCredentials: z.array(z.unknown()).optional(),
})
export type PasskeyRegistrationOptions = z.infer<typeof PasskeyRegistrationOptions>

export const PasskeyAuthenticationOptions = z.looseObject({
  challenge: z.string().min(1),
  rpId: z.string().min(1).optional(),
  allowCredentials: z.array(z.unknown()).optional(),
  userVerification: z.string().optional(),
})
export type PasskeyAuthenticationOptions = z.infer<typeof PasskeyAuthenticationOptions>

/** Public metadata for one registered passkey. The public key and counter never leave the server. */
export const Passkey = z.object({
  credentialID: z.string().min(1),
  name: z.string().min(1),
  transports: z.array(z.string()).optional(),
  createdAt: z.string(),
  lastUsedAt: z.string().optional(),
})
export type Passkey = z.infer<typeof Passkey>

export const PasskeyRegistrationInput = z.object({
  name: z.string().trim().min(1).max(100),
  response: RegistrationResponse,
})
export type PasskeyRegistrationInput = z.infer<typeof PasskeyRegistrationInput>

export const PasskeyRemoveInput = z.object({
  credentialID: z.string().min(1),
})
export type PasskeyRemoveInput = z.infer<typeof PasskeyRemoveInput>

export const PasskeySignInOptionsInput = z.object({
  method: z.enum(["cookie", "token"]).default("cookie"),
})
export type PasskeySignInOptionsInput = z.infer<typeof PasskeySignInOptionsInput>

export const PasskeySignInInput = z.object({
  response: AuthenticationResponse,
})
export type PasskeySignInInput = z.infer<typeof PasskeySignInInput>

export const PasskeyMfaOptionsInput = z.object({
  challenge: z.string().min(1),
})
export type PasskeyMfaOptionsInput = z.infer<typeof PasskeyMfaOptionsInput>

export const PasskeyMfaVerifyInput = z.object({
  challenge: z.string().min(1),
  response: AuthenticationResponse,
})
export type PasskeyMfaVerifyInput = z.infer<typeof PasskeyMfaVerifyInput>

export const PasskeySignInResult = z.union([User, TokenResult])
export type PasskeySignInResult = z.infer<typeof PasskeySignInResult>

/** `audit` reads the audit stream and nothing else. Only an admin may grant it. */
export const Scope = z.enum(["read", "write", "admin", "audit"])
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
