export * as IdentityRoutes from "./identity"

import { z } from "zod"

import { Auth } from "../auth"
import { Connection } from "../connection"
import { Secret } from "../secret"
import { Keyring } from "../keyring"
import { OAuthClient } from "../oauth-client"
import { OAuthMetadata } from "../oauth-metadata"
import { OAuthSignIn } from "../oauth-sign-in"
import { Workspace } from "../workspace"

export const auth = {
  me: { method: "GET", path: "/api/auth/me", response: Workspace.Me },
  login: { method: "POST", path: "/api/auth/login", body: Auth.LoginInput, response: Auth.LoginResult },
  logout: { method: "POST", path: "/api/auth/logout" },
  sessions: { method: "GET", path: "/api/auth/sessions", response: z.array(Auth.Session) },
  revokeSession: { method: "DELETE", path: "/api/auth/sessions/:sessionID" },
  revokeOtherSessions: { method: "POST", path: "/api/auth/sessions/revoke-others" },
  password: {
    method: "POST",
    path: "/api/auth/password",
    body: Auth.PasswordInput,
    response: Auth.User,
  },
  /** Re-confirms the signed-in account so recent-only routes accept the session for another 10 minutes. */
  reauth: {
    method: "POST",
    path: "/api/auth/reauth",
    body: Auth.ReauthInput,
    response: Auth.ReauthResult,
  },
  /** Starts MFA enrollment; returns the secret and otpauth URI once. */
  mfaEnroll: { method: "POST", path: "/api/auth/mfa/enroll", response: Auth.MfaEnrollResult },
  /** Confirms the pending TOTP secret and returns ten single-use recovery codes once. */
  mfaConfirm: {
    method: "POST",
    path: "/api/auth/mfa/confirm",
    body: Auth.MfaCodeInput,
    response: Auth.MfaConfirmResult,
  },
  /** Disables MFA after a fresh TOTP code or an unused recovery code. */
  mfaDisable: { method: "POST", path: "/api/auth/mfa/disable", body: Auth.MfaCodeInput },
  /** Public; exchanges a pending MFA challenge and TOTP or recovery code for a session. */
  mfaVerify: {
    method: "POST",
    path: "/api/auth/mfa/verify",
    body: Auth.MfaVerifyInput,
    response: Auth.MfaVerifyResult,
  },
  /** Passkey metadata for the signed-in account. */
  passkeys: { method: "GET", path: "/api/auth/passkeys", response: z.array(Auth.Passkey) },
  /** Starts passkey registration; the challenge is stored server-side and single-use. */
  passkeyRegisterOptions: {
    method: "POST",
    path: "/api/auth/passkeys/register/options",
    response: Auth.PasskeyRegistrationOptions,
  },
  /** Verifies the registration response and stores one named passkey. */
  passkeyRegister: {
    method: "POST",
    path: "/api/auth/passkeys/register",
    body: Auth.PasskeyRegistrationInput,
    response: Auth.Passkey,
  },
  passkeyRemove: { method: "DELETE", path: "/api/auth/passkeys", body: Auth.PasskeyRemoveInput },
  /** Public; starts passwordless passkey sign-in with a single-use server-side challenge. */
  passkeySignInOptions: {
    method: "POST",
    path: "/api/auth/passkeys/signin/options",
    body: Auth.PasskeySignInOptionsInput,
    response: Auth.PasskeyAuthenticationOptions,
  },
  /** Public; verifies a passwordless passkey assertion and creates a session. */
  passkeySignIn: {
    method: "POST",
    path: "/api/auth/passkeys/signin",
    body: Auth.PasskeySignInInput,
    response: Auth.PasskeySignInResult,
  },
  /** Public; starts a passkey assertion for a pending MFA challenge. */
  passkeyMfaOptions: {
    method: "POST",
    path: "/api/auth/passkeys/mfa/options",
    body: Auth.PasskeyMfaOptionsInput,
    response: Auth.PasskeyAuthenticationOptions,
  },
  /** Public; satisfies a pending MFA challenge with a passkey assertion. */
  passkeyMfaVerify: {
    method: "POST",
    path: "/api/auth/passkeys/mfa/verify",
    body: Auth.PasskeyMfaVerifyInput,
    response: Auth.MfaVerifyResult,
  },
  /** Public provider names, plus a Google or GitHub brand when that is the configured provider. */
  ssoProviders: { method: "GET", path: "/api/auth/sso/providers", response: z.array(Auth.SsoProvider) },
  /** Public; requires an allowed Origin like login and builds the redirect URI from it. */
  ssoStart: {
    method: "POST",
    path: "/api/auth/sso/start",
    body: Auth.SsoStartInput,
    response: Auth.SsoStartResult,
  },
  /** Public; a top-level GET redirect from the identity provider, protected by single-use server-side state. */
  ssoCallback: { method: "GET", path: "/api/auth/sso/callback" },
  identities: { method: "GET", path: "/api/auth/identities", response: z.array(Auth.LinkedIdentity) },
  /** Refused when it would remove the account's last sign-in method. */
  unlinkIdentity: {
    method: "DELETE",
    path: "/api/auth/identities",
    body: Auth.UnlinkIdentityInput,
  },
  forgotPassword: {
    method: "POST",
    path: "/api/auth/forgot-password",
    body: Auth.ForgotPasswordInput,
    response: Auth.ForgotPasswordResult,
  },
  acceptInvite: {
    method: "POST",
    path: "/api/auth/invite/accept",
    body: Auth.AcceptInviteInput,
    response: Auth.User,
  },
  acceptReset: {
    method: "POST",
    path: "/api/auth/reset/accept",
    body: Auth.AcceptResetInput,
    response: Auth.User,
  },
} as const

export const token = {
  list: { method: "GET", path: "/api/tokens", response: z.array(Auth.Token) },
  create: { method: "POST", path: "/api/tokens", body: Auth.CreateTokenInput, response: Auth.CreatedToken },
  revoke: { method: "DELETE", path: "/api/tokens/:tokenID" },
} as const

/** Clients an admin adds by hand for MCP sign-in. */
export const oauthClient = {
  list: { method: "GET", path: "/api/oauth/clients", response: z.array(OAuthClient.Info) },
  create: { method: "POST", path: "/api/oauth/clients", body: OAuthClient.CreateInput, response: OAuthClient.Info },
  remove: { method: "DELETE", path: "/api/oauth/clients/:clientID" },
} as const

/** Signing an app in over MCP. `token` and `revoke` take `application/x-www-form-urlencoded` and answer as OAuth does. */
export const oauth = {
  request: {
    method: "POST",
    path: "/api/oauth/requests",
    body: OAuthSignIn.RequestInput,
    response: OAuthSignIn.RequestResult,
  },
  decide: {
    method: "POST",
    path: "/api/oauth/requests/:requestID/decision",
    body: OAuthSignIn.DecisionInput,
    response: OAuthSignIn.DecisionResult,
  },
  /** Connected apps: the caller's own, or with `?userID=` another person's, for an admin. */
  grants: { method: "GET", path: "/api/oauth/grants", response: z.array(OAuthSignIn.Grant) },
  /** Ends an app's access. Its tokens stop working at once. */
  removeGrant: { method: "DELETE", path: "/api/oauth/grants/:grantID" },
  token: { method: "POST", path: "/api/oauth/token", response: OAuthSignIn.TokenResponse },
  revoke: { method: "POST", path: "/api/oauth/revoke" },
} as const

/**
 * How an MCP client finds the sign-in server from the endpoint's address. The paths are fixed by RFC 9728 and RFC 8414,
 * so they are the routes outside `/api`; Studio forwards exactly these.
 */
export const oauthMetadata = {
  resource: {
    method: "GET",
    path: "/.well-known/oauth-protected-resource/api/mcp",
    response: OAuthMetadata.Resource,
  },
  resourceRoot: { method: "GET", path: "/.well-known/oauth-protected-resource", response: OAuthMetadata.Resource },
  server: { method: "GET", path: "/.well-known/oauth-authorization-server", response: OAuthMetadata.Server },
} as const

export const user = {
  list: { method: "GET", path: "/api/users", response: z.array(Auth.User) },
  /** Creates the account without a password and returns a one-time invite link. */
  invite: { method: "POST", path: "/api/users/invite", body: Auth.InviteUserInput, response: Auth.IssuedLink },
  update: {
    method: "PATCH",
    path: "/api/users/:userID",
    body: Auth.UpdateUserInput,
    response: Auth.User,
  },
  /** Issues a one-time password-reset link for an existing account. */
  resetLink: { method: "POST", path: "/api/users/:userID/reset-link", response: Auth.IssuedLink },
  /** Deletes an account, revokes its credentials and purges its personal memory namespaces and versions. */
  remove: { method: "DELETE", path: "/api/users/:userID" },
  /** Admin: create a non-signing service account that may be used as a trigger or key run-as identity. */
  service: { method: "POST", path: "/api/service-accounts", body: Auth.ServiceAccountInput, response: Auth.User },
} as const

export const runAs = {
  /** Grants the caller gave or received. */
  list: { method: "GET", path: "/api/run-as-grants", response: z.array(Auth.RunAsGrant) },
  /** The caller explicitly allows `granteeID` to run as them. */
  grant: { method: "POST", path: "/api/run-as-grants", body: Auth.RunAsGrantInput, response: Auth.RunAsGrant },
  revoke: { method: "DELETE", path: "/api/run-as-grants/:granteeID" },
} as const

/** Which keys protect stored secrets, and moving them to the active key. Counts only, never values. */
export const keyring = {
  status: { method: "GET", path: "/api/keyring", response: Keyring.Status },
  rewrap: {
    method: "POST",
    path: "/api/keyring/rewrap",
    body: Keyring.RewrapInput,
    response: Keyring.RewrapResult,
  },
} as const

export const secret = {
  list: { method: "GET", path: "/api/secrets", response: z.array(Secret.Metadata) },
  put: { method: "PUT", path: "/api/secrets/:name", body: Secret.PutInput, response: Secret.Metadata },
  remove: { method: "DELETE", path: "/api/secrets/:name" },
} as const

export const connection = {
  list: { method: "GET", path: "/api/connections", query: Workspace.ListQuery, response: z.array(Connection.Metadata) },
  create: {
    method: "POST",
    path: "/api/connections",
    body: Connection.CreateInput,
    response: Connection.Metadata,
  },
  get: { method: "GET", path: "/api/connections/:connectionID", response: Connection.Metadata },
  update: {
    method: "PATCH",
    path: "/api/connections/:connectionID",
    body: Connection.UpdateInput,
    response: Connection.Metadata,
  },
  remove: { method: "DELETE", path: "/api/connections/:connectionID" },
  /** Start an authorization-code OAuth attempt; the server owns the fixed redirect URI and state. */
  oauthStart: {
    method: "POST",
    path: "/api/connections/oauth/start",
    body: Connection.OAuthStartInput,
    response: Connection.OAuthStart,
  },
  /** Public provider callback protected by single-use state and PKCE; answers a fixed same-origin result page. */
  oauthCallback: {
    method: "GET",
    path: "/api/connections/oauth/callback",
    query: Connection.OAuthCallbackQuery,
  },
} as const
