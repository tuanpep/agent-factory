export * as Api from "./api"

import { z } from "zod"

import { Artifact } from "./artifact"

import { Agent } from "./agent"
import { AgentSpec } from "./agent-spec"
import { Audit } from "./audit"
import { Auth } from "./auth"
import { Catalog } from "./catalog"
import { Event } from "./event"
import { Health } from "./health"
import { McpReview } from "./mcp-review"
import { Memory } from "./memory"
import { OpenApi } from "./openapi"
import { Permission } from "./permission"
import { Preferences } from "./preferences"
import { Provider } from "./provider"
import { Registry } from "./registry"
import { Run } from "./run"
import { Search } from "./search"
import { Secret } from "./secret"
import { Session } from "./session"
import { Settings } from "./settings"
import { Toolbox } from "./toolbox"
import { ToolboxReview } from "./toolbox-review"
import { Trigger } from "./trigger"
import { Usage } from "./usage"

/**
 * Every route the server answers, grouped by domain. Server handlers and the client both read these,
 * so a path or a body shape is defined once. `stream` routes answer with server-sent events whose
 * `id` is the event's `seq` (absent for live-only events) and whose `data` is one `stream` value.
 */
export const routes = {
  health: {
    get: { method: "GET", path: "/api/health", response: Health.Info },
  },
  auth: {
    me: { method: "GET", path: "/api/auth/me", response: Auth.User },
    login: { method: "POST", path: "/api/auth/login", body: Auth.LoginInput, response: Auth.User },
    token: { method: "POST", path: "/api/auth/token", body: Auth.LoginInput, response: Auth.TokenResult },
    logout: { method: "POST", path: "/api/auth/logout" },
    password: {
      method: "POST",
      path: "/api/auth/password",
      body: Auth.PasswordInput,
      response: Auth.User,
    },
  },
  user: {
    list: { method: "GET", path: "/api/users", response: z.array(Auth.User) },
    create: { method: "POST", path: "/api/users", body: Auth.CreateUserInput, response: Auth.User },
    update: {
      method: "PATCH",
      path: "/api/users/:userID",
      body: Auth.UpdateUserInput,
      response: Auth.User,
    },
    resetPassword: {
      method: "POST",
      path: "/api/users/:userID/password",
      body: Auth.ResetPasswordInput,
      response: Auth.User,
    },
  },
  secret: {
    list: { method: "GET", path: "/api/secrets", response: z.array(Secret.Metadata) },
    put: { method: "PUT", path: "/api/secrets/:name", body: Secret.PutInput, response: Secret.Metadata },
    remove: { method: "DELETE", path: "/api/secrets/:name" },
  },
  memory: {
    /** Memories owned by the signed-in user, across their user and user-agent namespaces. */
    list: { method: "GET", path: "/api/memory", response: z.array(Memory.Info) },
    remove: { method: "DELETE", path: "/api/memory/:memoryID" },
  },
  agent: {
    list: { method: "GET", path: "/api/agents", response: z.array(Agent.Summary) },
    create: { method: "POST", path: "/api/agents", body: AgentSpec.Input, response: AgentSpec.Info },
    get: {
      method: "GET",
      path: "/api/agents/:agentID",
      response: AgentSpec.Detail.extend({ effective: Agent.Effective.optional() }),
    },
    update: { method: "PUT", path: "/api/agents/:agentID", body: AgentSpec.Input, response: AgentSpec.Info },
    remove: { method: "DELETE", path: "/api/agents/:agentID" },
    /** Every stored definition, those that cannot run included. `list` answers with the runnable ones only. */
    specs: { method: "GET", path: "/api/agent-specs", response: z.array(AgentSpec.Detail) },
  },
  trigger: {
    list: { method: "GET", path: "/api/agents/:agentID/triggers", response: z.array(Trigger.Info) },
    create: {
      method: "POST",
      path: "/api/agents/:agentID/triggers",
      body: Trigger.CreateInput,
      response: Trigger.Result,
    },
    update: {
      method: "PUT",
      path: "/api/agents/:agentID/triggers/:triggerID",
      body: Trigger.UpdateInput,
      response: Trigger.Result,
    },
    remove: { method: "DELETE", path: "/api/agents/:agentID/triggers/:triggerID" },
    rotate: { method: "POST", path: "/api/agents/:agentID/triggers/:triggerID/rotate", response: Trigger.Result },
    /**
     * Public route: the trigger's secret in `Trigger.WEBHOOK_SECRET_HEADER` authenticates the call, and the JSON
     * object body is rendered into the trigger's task template.
     */
    webhook: {
      method: "POST",
      path: "/api/triggers/webhook/:triggerID",
      body: Trigger.WebhookBody,
      response: Run.Info,
    },
  },
  agentKey: {
    list: { method: "GET", path: "/api/agents/:agentID/keys", response: z.array(Trigger.Key) },
    create: {
      method: "POST",
      path: "/api/agents/:agentID/keys",
      body: Trigger.KeyCreateInput,
      response: Trigger.KeyResult,
    },
    revoke: { method: "POST", path: "/api/agents/:agentID/keys/:keyID/revoke", response: Trigger.Key },
  },
  provider: {
    list: { method: "GET", path: "/api/providers", response: z.array(Provider.Info) },
    create: { method: "POST", path: "/api/providers", body: Provider.CreateInput, response: Provider.Info },
    get: { method: "GET", path: "/api/providers/:providerID", response: Provider.Info },
    update: {
      method: "PUT",
      path: "/api/providers/:providerID",
      body: Provider.UpdateInput,
      response: Provider.Info,
    },
    remove: { method: "DELETE", path: "/api/providers/:providerID" },
  },
  catalog: {
    tools: {
      method: "GET",
      path: "/api/catalog/tools",
      query: Catalog.Query,
      response: z.array(Catalog.Tool),
    },
    categories: { method: "GET", path: "/api/catalog/categories", response: z.array(Catalog.CategoryCount) },
  },
  toolbox: {
    list: { method: "GET", path: "/api/toolboxes", response: z.array(Toolbox.Summary) },
    create: { method: "POST", path: "/api/toolboxes", body: Toolbox.Input, response: Toolbox.Detail },
    get: { method: "GET", path: "/api/toolboxes/:toolboxID", response: Toolbox.Detail },
    update: {
      method: "PUT",
      path: "/api/toolboxes/:toolboxID",
      body: Toolbox.UpdateInput,
      response: Toolbox.Detail,
    },
    remove: { method: "DELETE", path: "/api/toolboxes/:toolboxID" },
    validate: {
      method: "POST",
      path: "/api/toolboxes/:toolboxID/validate",
      response: Toolbox.Validation,
    },
    test: {
      method: "POST",
      path: "/api/toolboxes/:toolboxID/test",
      body: Toolbox.TestInput,
      response: Toolbox.TestResult,
    },
    publish: {
      method: "POST",
      path: "/api/toolboxes/:toolboxID/publish",
      body: Toolbox.PublishInput,
      response: Toolbox.Detail,
    },
    versions: {
      method: "GET",
      path: "/api/toolboxes/:toolboxID/versions",
      response: z.array(Toolbox.VersionSummary),
    },
    version: {
      method: "GET",
      path: "/api/toolboxes/:toolboxID/versions/:version",
      response: Toolbox.VersionDetail,
    },
    rollback: {
      method: "POST",
      path: "/api/toolboxes/:toolboxID/rollback",
      body: Toolbox.RollbackInput,
      response: Toolbox.Detail,
    },
    import: {
      method: "POST",
      path: "/api/toolboxes/:toolboxID/import",
      body: OpenApi.Input,
      response: OpenApi.Result,
    },
    submit: {
      method: "POST",
      path: "/api/toolboxes/:toolboxID/submit",
      body: ToolboxReview.SubmitInput,
      response: ToolboxReview.Record,
    },
    reviews: {
      method: "GET",
      path: "/api/toolboxes/:toolboxID/reviews",
      response: z.array(ToolboxReview.Record),
    },
    approve: {
      method: "POST",
      path: "/api/toolboxes/:toolboxID/reviews/:reviewID/approve",
      body: ToolboxReview.DecideInput,
      response: Toolbox.Detail,
    },
    reject: {
      method: "POST",
      path: "/api/toolboxes/:toolboxID/reviews/:reviewID/reject",
      body: ToolboxReview.DecideInput,
      response: ToolboxReview.Record,
    },
  },
  review: {
    queue: {
      method: "GET",
      path: "/api/toolbox-reviews",
      query: ToolboxReview.ListQuery,
      response: z.array(ToolboxReview.Record),
    },
  },
  audit: {
    toolboxCalls: {
      method: "GET",
      path: "/api/audit/toolbox-calls",
      query: Audit.Query,
      response: Audit.Export,
    },
  },
  registry: {
    list: {
      method: "GET",
      path: "/api/registry",
      query: Registry.ListQuery,
      response: z.array(Registry.Summary),
    },
    create: { method: "POST", path: "/api/registry", body: Registry.Input, response: Registry.Item },
    get: { method: "GET", path: "/api/registry/:itemID", response: Registry.Item },
    /** Refused when `kind` or an MCP server's `prefix` changes. */
    update: { method: "PUT", path: "/api/registry/:itemID", body: Registry.Input, response: Registry.Item },
    /** Refused while an agent uses the item or it is the ceiling. */
    remove: { method: "DELETE", path: "/api/registry/:itemID" },
    usage: { method: "GET", path: "/api/registry/:itemID/usage", response: Registry.Usage },
    /** MCP servers only: connect with the stored settings and list the tools, without changing anything. */
    test: { method: "POST", path: "/api/registry/:itemID/test", response: Registry.McpTest },
    /** MCP servers only: discovered tool definitions with their approved baseline and review state. */
    reviews: {
      method: "GET",
      path: "/api/registry/:itemID/reviews",
      response: z.array(McpReview.Record),
    },
    /** Operator accepts the current discovered definition as the new baseline for selection. */
    acceptReview: {
      method: "POST",
      path: "/api/registry/:itemID/reviews/:toolName/accept",
      body: McpReview.AcceptInput,
      response: McpReview.Record,
    },
    categories: { method: "GET", path: "/api/categories", response: z.array(Registry.CategoryCount) },
    /**
     * Skills only. The body is the file itself (not JSON), sent with its own Content-Type, at most
     * `Registry.MAX_FILE_BYTES`. Its name goes URI-encoded in the `FILE_NAME_HEADER` header, which also keeps other
     * sites from posting files (a custom header needs a preflight). Its text is extracted before anything is stored.
     */
    upload: { method: "POST", path: "/api/registry/:itemID/files", response: Registry.SkillFile },
    /** Answers with the original bytes. */
    download: { method: "GET", path: "/api/registry/:itemID/files/:fileID" },
    fileText: { method: "GET", path: "/api/registry/:itemID/files/:fileID/text", response: Registry.FileText },
    removeFile: { method: "DELETE", path: "/api/registry/:itemID/files/:fileID" },
  },
  usage: {
    get: { method: "GET", path: "/api/usage", query: Usage.Query, response: Usage.Report },
  },
  settings: {
    get: { method: "GET", path: "/api/settings", response: Settings.Info },
    update: { method: "PUT", path: "/api/settings", body: Settings.Info, response: Settings.Info },
    ceiling: { method: "GET", path: "/api/settings/ceiling", response: Registry.Ceiling },
    /** Recompiles every agent; runs already going keep their rules. */
    setCeiling: { method: "PUT", path: "/api/settings/ceiling", body: Registry.Ceiling, response: Registry.Ceiling },
    preferences: { method: "GET", path: "/api/settings/preferences", response: Preferences.Info },
    updatePreferences: {
      method: "PATCH",
      path: "/api/settings/preferences",
      body: Preferences.UpdateInput,
      response: Preferences.Info,
    },
  },
  artifact: {
    list: {
      method: "GET",
      path: "/api/artifacts",
      query: Artifact.ListQuery,
      response: Artifact.Page,
    },
  },
  run: {
    list: { method: "GET", path: "/api/runs", response: z.array(Run.Info) },
    create: { method: "POST", path: "/api/runs", body: Run.CreateInput, response: Run.Info },
    get: { method: "GET", path: "/api/runs/:runID", response: Run.Info },
    artifacts: { method: "GET", path: "/api/runs/:runID/artifacts", response: z.array(Artifact.Info) },
    download: { method: "GET", path: "/api/runs/:runID/artifacts/:artifactID/download" },
    /**
     * Replays stored events after `?after=<seq>` (or Last-Event-ID), then follows live ones until the run finishes.
     * A missing cursor starts at 0; an invalid one answers `400 bad_request`.
     */
    events: { method: "GET", path: "/api/runs/:runID/events", stream: Event.Streamed },
    cancel: { method: "POST", path: "/api/runs/:runID/cancel" },
    /** Answers a pending `ask_user` question, or queues a message for the next step of a running run. */
    input: { method: "POST", path: "/api/runs/:runID/input", body: Permission.Input },
  },
  search: {
    query: { method: "GET", path: "/api/search", query: Search.Query, response: Search.Result },
  },
  session: {
    list: { method: "GET", path: "/api/sessions", query: Session.ListQuery, response: Session.Page },
    create: { method: "POST", path: "/api/sessions", body: Session.CreateInput, response: Session.Info },
    get: {
      method: "GET",
      path: "/api/sessions/:sessionID",
      response: z.object({ session: Session.Info, runs: z.array(Run.Info) }),
    },
    update: { method: "PATCH", path: "/api/sessions/:sessionID", body: Session.UpdateInput, response: Session.Info },
    remove: { method: "DELETE", path: "/api/sessions/:sessionID" },
    /**
     * Uploads a file into the session workspace (raw body, `X-File-Name` header, at most
     * `Artifact.MAX_UPLOAD_BYTES`). Run attachments refer to the returned artifact ID.
     */
    upload: { method: "POST", path: "/api/sessions/:sessionID/files", response: Artifact.Info },
  },
  permission: {
    list: { method: "GET", path: "/api/permissions", response: z.array(Permission.Request) },
    reply: { method: "POST", path: "/api/permissions/:requestID/reply", body: Permission.ReplyInput },
    rules: { method: "GET", path: "/api/permissions/rules", response: z.array(Permission.SavedRule) },
    forget: { method: "DELETE", path: "/api/permissions/rules/:ruleID" },
  },
} as const

/** Carries an uploaded file's name, URI-encoded. */
export const FILE_NAME_HEADER = "X-File-Name"

/** The SSE event name every stream route uses. */
export const STREAM_EVENT = "event"

/** Fills `:param` segments of a route path. */
export function path(template: string, params: Record<string, string> = {}) {
  return template.replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(params[name] ?? ""))
}
