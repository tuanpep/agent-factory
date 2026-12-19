export * as Auth from "./auth"

import { z } from "zod"

import { Id } from "./id"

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
  password: z.string().min(1),
})
export type LoginInput = z.infer<typeof LoginInput>

export const CreateUserInput = z.object({
  email: z.string().min(1),
  name: z.string().min(1),
  role: Role,
  password: z.string().min(12),
})
export type CreateUserInput = z.infer<typeof CreateUserInput>

export const UpdateUserInput = z.object({
  name: z.string().min(1).optional(),
  role: Role.optional(),
  disabled: z.boolean().optional(),
})
export type UpdateUserInput = z.infer<typeof UpdateUserInput>

export const PasswordInput = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(12),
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

export const ResetPasswordInput = z.object({
  password: z.string().min(12),
})
export type ResetPasswordInput = z.infer<typeof ResetPasswordInput>

export const TokenResult = z.object({
  token: z.string().min(1),
  expiresAt: z.string(),
  user: User,
})
export type TokenResult = z.infer<typeof TokenResult>

/** Returned instead of a session when the account has MFA enrolled. */
export const MfaChallenge = z.object({
  mfaRequired: z.literal(true),
  challenge: z.string().min(1),
  expiresAt: z.string(),
})
export type MfaChallenge = z.infer<typeof MfaChallenge>

export const LoginResult = z.union([User, MfaChallenge])
export type LoginResult = z.infer<typeof LoginResult>

export const TokenLoginResult = z.union([TokenResult, MfaChallenge])
export type TokenLoginResult = z.infer<typeof TokenLoginResult>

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

export const MfaVerifyResult = z.union([User, TokenResult])
export type MfaVerifyResult = z.infer<typeof MfaVerifyResult>

/** Public provider listing: names only. Issuer, client IDs and secret references stay on the server. */
export const SsoProvider = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
})
export type SsoProvider = z.infer<typeof SsoProvider>

export const SsoStartInput = z.object({
  provider: z.string().min(1),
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
