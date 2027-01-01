export * as PlatformRoutes from "./platform"

import { z } from "zod"

import { Audit } from "../audit"
import { AuditStream } from "../audit-stream"
import { RunFact } from "../run-fact"
import { Evaluation } from "../evaluation"
import { Health } from "../health"
import { McpEndpoint } from "../mcp-endpoint"
import { Preferences } from "../preferences"
import { Provider } from "../provider"
import { Registry } from "../registry"
import { Search } from "../search"
import { Settings } from "../settings"
import { Spend } from "../spend"
import { Usage } from "../usage"

export const health = {
  get: { method: "GET", path: "/api/health", response: Health.Info },
} as const

/** The OpenAPI document of the public routes (`docs/public-api.md`). */
export const apiDocument = {
  get: { method: "GET", path: "/api/openapi.json" },
} as const

export const provider = {
  list: { method: "GET", path: "/api/providers", response: z.array(Provider.Detail) },
  create: { method: "POST", path: "/api/providers", body: Provider.CreateInput, response: Provider.Detail },
  get: { method: "GET", path: "/api/providers/:providerID", response: Provider.Detail },
  update: {
    method: "PUT",
    path: "/api/providers/:providerID",
    body: Provider.UpdateInput,
    response: Provider.Detail,
  },
  remove: { method: "DELETE", path: "/api/providers/:providerID" },
} as const

export const audit = {
  toolboxCalls: {
    method: "GET",
    path: "/api/audit/toolbox-calls",
    query: Audit.Query,
    response: Audit.Export,
  },
  auth: {
    method: "GET",
    path: "/api/audit/auth",
    query: Audit.AuthQuery,
    response: Audit.AuthExport,
  },
  config: {
    method: "GET",
    path: "/api/audit/config",
    query: Audit.ConfigQuery,
    response: Audit.ConfigExport,
  },
  /** What each finished run did, kept after its chat is deleted. */
  /** Every audit record in one shape: search newest first, or pull oldest first with `after`. */
  stream: {
    method: "GET",
    path: "/api/audit/stream",
    query: AuditStream.Query,
    response: AuditStream.Page,
  },
  runs: {
    method: "GET",
    path: "/api/audit/runs",
    query: RunFact.Query,
    response: RunFact.Export,
  },
} as const

export const usage = {
  get: { method: "GET", path: "/api/usage", query: Usage.Query, response: Usage.Report },
} as const

/** Spending limits against what was spent this day and month. */
export const spend = {
  get: { method: "GET", path: "/api/spend", response: Spend.Report },
} as const

export const settings = {
  get: { method: "GET", path: "/api/settings", response: Settings.Detail },
  update: { method: "PUT", path: "/api/settings", body: Settings.UpdateInput, response: Settings.Detail },
  ceiling: { method: "GET", path: "/api/settings/ceiling", response: Registry.CeilingDetail },
  /** Recompiles every agent; runs already going keep their rules. */
  setCeiling: {
    method: "PUT",
    path: "/api/settings/ceiling",
    body: Registry.CeilingUpdate,
    response: Registry.CeilingDetail,
  },
  preferences: {
    method: "GET",
    path: "/api/settings/preferences",
    query: z.object({ workspaceID: z.string().optional() }),
    response: Preferences.Detail,
  },
  updatePreferences: {
    method: "PATCH",
    path: "/api/settings/preferences",
    query: z.object({ workspaceID: z.string().optional() }),
    body: Preferences.UpdateInput,
    response: Preferences.Detail,
  },
} as const

/**
 * The streamable HTTP MCP endpoint: JSON-RPC over POST, the server's SSE stream over GET and the session end
 * over DELETE. Bearer tokens only; the bodies are MCP messages, not the API's JSON shapes. `?session=true`
 * maps the MCP session to one Yellow Duck session for follow-up calls.
 */
export const mcp = {
  post: { method: "POST", path: "/api/mcp", query: McpEndpoint.Query },
  stream: { method: "GET", path: "/api/mcp" },
  remove: { method: "DELETE", path: "/api/mcp" },
} as const

/**
 * The A2A 1.0 endpoint of one agent: its Agent Card and JSON-RPC. Bearer tokens only; the bodies are A2A messages,
 * not the API's JSON shapes.
 */
export const a2a = {
  card: { method: "GET", path: "/api/a2a/:agentID/.well-known/agent-card.json" },
  rpc: { method: "POST", path: "/api/a2a/:agentID" },
} as const

/** The signed-in user's own consent to sampled evaluation of their runs. */
export const evaluationConsent = {
  get: { method: "GET", path: "/api/evaluation-consent", response: Evaluation.Consent },
  put: { method: "PUT", path: "/api/evaluation-consent", body: Evaluation.Consent, response: Evaluation.Consent },
} as const

export const search = {
  query: { method: "GET", path: "/api/search", query: Search.Query, response: Search.Result },
} as const
