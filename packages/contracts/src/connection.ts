export * as Connection from "./connection"

import { z } from "zod"

import { Id } from "./id"
import { Secret } from "./secret"
import { Toolbox } from "./toolbox"

/** A personal connection belongs to one user; a shared connection belongs to the org; an agent connection belongs to one agent. */
export const Scope = z.enum(["personal", "shared", "agent"])
export type Scope = z.infer<typeof Scope>

export const Status = z.enum(["needs_authorization", "authorized"])
export type Status = z.infer<typeof Status>

/** How a paused connect ask ended. Only `connected` resumes the run; the others turn the call into an error. */
export const Outcome = z.enum(["connected", "rejected", "timed_out", "cancelled"])
export type Outcome = z.infer<typeof Outcome>

/** Everything a connection is bound to. A mismatch with the pinned scheme refuses reuse and asks to authorize again. */
export const Fingerprint = z.strictObject({
  toolboxID: Id.Toolbox,
  authSchemeID: Toolbox.AuthSchemeID,
  type: Toolbox.AuthType,
  hosts: z.array(Toolbox.Host).min(1),
  scheme: Toolbox.TransportScheme,
  flow: Toolbox.OAuthFlow.nullable(),
  authorizationUrl: Toolbox.OAuthUrl.nullable(),
  tokenUrl: Toolbox.OAuthUrl.nullable(),
  scopes: z.array(z.string()),
  clientRegistrationID: z.string().nullable(),
})
export type Fingerprint = z.infer<typeof Fingerprint>

/** Connection metadata only: no access token, refresh token, client secret, authorization code or PKCE verifier. */
export const Metadata = z.strictObject({
  id: Id.Connection,
  toolboxID: Id.Toolbox,
  authSchemeID: Toolbox.AuthSchemeID,
  scope: Scope,
  status: Status,
  /** The owning user of a personal connection, or the agent principal of an agent connection; null for a shared connection. */
  ownerID: Id.User.nullable(),
  /** Workspace of a shared connection. Absent on personal connections and on records stored before workspaces. */
  workspaceID: Id.Workspace.nullable().optional(),
  ownerName: z.string().nullable(),
  /** Scopes the provider granted. Empty for non-OAuth schemes. */
  scopes: z.array(z.string()).default([]),
  /** Token expiry for an authorized OAuth connection; never token material. */
  tokenExpiresAt: z.string().nullable(),
  fingerprint: Fingerprint,
  /** A disabled connection fails future calls closed until an admin re-enables it. */
  disabled: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type Metadata = z.infer<typeof Metadata>

/**
 * Create one connection for a toolbox auth scheme. Credential and client values are write-only and are stored
 * encrypted; they are accepted on write and never returned by any response.
 */
export const CreateInput = z.strictObject({
  toolboxID: Id.Toolbox,
  authSchemeID: Toolbox.AuthSchemeID,
  scope: Scope.default("personal"),
  /** Required when scope is `agent`. The agent whose principal owns the connection. */
  agentID: Id.Agent.optional(),
  /** Name of the stored secret holding the apiKey, bearer or basic credential. */
  secret: Secret.Name.optional(),
  /** Admin-only org OAuth client registration values for a shared oauth2 connection. */
  clientID: z.string().min(1).max(512).optional(),
  clientSecret: Secret.PutInput.shape.value.optional(),
})
export type CreateInput = z.infer<typeof CreateInput>

/** Replace write-only values or disable a connection; metadata never exposes what was written. */
export const UpdateInput = z.strictObject({
  secret: Secret.Name.optional(),
  clientID: z.string().min(1).max(512).optional(),
  clientSecret: Secret.PutInput.shape.value.optional(),
  disabled: z.boolean().optional(),
})
export type UpdateInput = z.infer<typeof UpdateInput>

/** Begin an authorization-code OAuth attempt for a new connection or to re-authorize an existing one. */
export const OAuthStartInput = z.strictObject({
  toolboxID: Id.Toolbox,
  authSchemeID: Toolbox.AuthSchemeID,
  scope: Scope.default("personal"),
  connectionID: Id.Connection.optional(),
})
export type OAuthStartInput = z.infer<typeof OAuthStartInput>

/** A provider authorization URL for one attempt: https, with a host and no credentials. It may carry state/PKCE query. */
export const AuthorizationUrl = z
  .string()
  .max(4096, "Use an authorization URL of at most 4096 characters")
  .refine((value) => {
    try {
      const url = new URL(value)
      return url.protocol === "https:" && url.host.length > 0 && url.username === "" && url.password === ""
    } catch {
      return false
    }
  }, "Use an absolute https URL with a host and no credentials")
export type AuthorizationUrl = z.infer<typeof AuthorizationUrl>

/** The browser navigates to this exact provider URL; the server owns the fixed redirect URI and state. */
export const OAuthStart = z.strictObject({
  authorizationUrl: AuthorizationUrl,
})
export type OAuthStart = z.infer<typeof OAuthStart>

/** Provider callback query. Unknown, expired, mismatched or replayed states answer one generic error. */
export const OAuthCallbackQuery = z.object({
  state: z.string().min(1),
  code: z.string().min(1).optional(),
  error: z.string().min(1).optional(),
  error_description: z.string().max(2048).optional(),
})
export type OAuthCallbackQuery = z.infer<typeof OAuthCallbackQuery>

/** One run paused waiting for its user to connect an account for a toolbox auth scheme. */
export const Request = z.strictObject({
  id: z.string(),
  runID: z.string(),
  callID: z.string(),
  tool: z.string(),
  toolboxID: Id.Toolbox,
  /** Toolbox name for the "Connect <toolbox>" card. */
  toolbox: z.string(),
  authSchemeID: Toolbox.AuthSchemeID,
  arguments: z.string(),
})
export type Request = z.infer<typeof Request>
