export * as OAuthSignIn from "./oauth-sign-in"

import { z } from "zod"

import { Id } from "./id"

/** An app signing a person in over MCP: what the consent page sends and gets. See docs/proposals/mcp-sign-in.md. */

export const MAX_QUERY_LENGTH = 8192

/** The query string the app opened `/oauth/authorize` with, as it is. The server parses it. */
export const RequestInput = z.object({ query: z.string().max(MAX_QUERY_LENGTH) })
export type RequestInput = z.infer<typeof RequestInput>

export const RequestResult = z.discriminatedUnion("status", [
  /** The request is stored for this person and session. Show it and ask. */
  z.object({
    status: z.literal("consent"),
    requestID: Id.OAuthRequest,
    client: z.object({
      id: z.string(),
      /** The app's own name for itself. Show it as unverified. */
      name: z.string(),
      /** The host of its metadata document; null for a client an admin added. */
      host: z.string().nullable(),
    }),
    /** Where the answer goes. */
    redirectHost: z.string(),
    /** The answer goes to a program on this computer, and any local program could be asking. */
    loopback: z.boolean(),
    account: z.object({ name: z.string(), email: z.string() }),
    scopes: z.array(z.string()),
    expiresAt: z.string(),
  }),
  /** A faulty request from a confirmed app. Show it, and go to `redirectTo` only when the person chooses to. */
  z.object({
    status: z.literal("error"),
    error: z.enum(["unsupported_response_type", "invalid_request", "invalid_target", "invalid_scope"]),
    errorDescription: z.string(),
    redirectTo: z.string(),
  }),
])
export type RequestResult = z.infer<typeof RequestResult>

export const DecisionInput = z.object({
  approve: z.boolean(),
  /** Let the app answer approval requests for the person. */
  approvals: z.boolean().default(false),
})
export type DecisionInput = z.input<typeof DecisionInput>

/** The app's return address with `code` or `error=access_denied`, `state` and `iss`. Send the browser there. */
export const DecisionResult = z.object({ redirectTo: z.string() })
export type DecisionResult = z.infer<typeof DecisionResult>

/** A connected app: the access one person gave one client. Ended ones are not listed. */
export const Grant = z.object({
  id: Id.OAuthGrant,
  userID: Id.User,
  clientID: z.string(),
  /** The app's own name for itself, as the person saw it. Show it as unverified. */
  clientName: z.string(),
  redirectHost: z.string(),
  /** The app may answer approval requests for the person. */
  approvals: z.boolean(),
  createdAt: z.string(),
  expiresAt: z.string(),
  lastUsedAt: z.string().nullable(),
})
export type Grant = z.infer<typeof Grant>

export const TokenResponse = z.object({
  access_token: z.string(),
  token_type: z.literal("Bearer"),
  expires_in: z.number().int(),
  refresh_token: z.string(),
  scope: z.string(),
})
export type TokenResponse = z.infer<typeof TokenResponse>

/** The error body of the token and revocation endpoints (RFC 6749 section 5.2), not our envelope. */
export const TokenError = z.object({
  error: z.enum([
    "invalid_request",
    "invalid_client",
    "invalid_grant",
    "invalid_scope",
    "unsupported_grant_type",
    "temporarily_unavailable",
  ]),
  error_description: z.string(),
})
export type TokenError = z.infer<typeof TokenError>
