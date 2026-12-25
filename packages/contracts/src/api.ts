export * as Api from "./api"

import { z } from "zod"

import { Artifact } from "./artifact"

import { Agent } from "./agent"
import { AgentPreview } from "./agent-preview"
import { AgentRelease } from "./agent-release"
import { AgentSpec } from "./agent-spec"
import { AgentSuggestion } from "./agent-suggestion"
import { AgentTest } from "./agent-test"
import { Audit } from "./audit"
import { Auth } from "./auth"
import { Catalog } from "./catalog"
import { Channel } from "./channel"
import { Connection } from "./connection"
import { Event } from "./event"
import { Guardrail } from "./guardrail"
import { Evaluation } from "./evaluation"
import { Health } from "./health"
import { Integration } from "./integration"
import { Knowledge } from "./knowledge"
import { Manifest } from "./manifest"
import { Marketplace } from "./marketplace"
import { McpEndpoint } from "./mcp-endpoint"
import { Memory } from "./memory"
import { OpenApi } from "./openapi"
import { Permission } from "./permission"
import { Preferences } from "./preferences"
import { Provider } from "./provider"
import { Registry } from "./registry"
import { Run } from "./run"
import { RunAudit } from "./run-audit"
import { Score } from "./score"
import { Search } from "./search"
import { Secret } from "./secret"
import { Session } from "./session"
import { Settings } from "./settings"
import { Toolbox } from "./toolbox"
import { ToolboxManifest } from "./toolbox-manifest"
import { ToolboxReview } from "./toolbox-review"
import { Trigger } from "./trigger"
import { Usage } from "./usage"
import { Wait } from "./wait"

/** Re-reads a new OpenAPI document into an openapi source, keeping its overlay. */
export const SyncInput = z.object({
  document: z.unknown(),
  expectedDraftVersion: z.number().int().positive().optional(),
})
export type SyncInput = z.infer<typeof SyncInput>

/** One operation added, removed or changed by the sync. Unchanged operations are omitted. */
export const SyncChange = z.object({
  name: z.string(),
  before: Toolbox.HttpOperation.nullable(),
  after: Toolbox.HttpOperation.nullable(),
})
export type SyncChange = z.infer<typeof SyncChange>

export const SyncResult = z.object({
  detail: Toolbox.Detail,
  diff: z.array(SyncChange),
})
export type SyncResult = z.infer<typeof SyncResult>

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
  },
  token: {
    list: { method: "GET", path: "/api/tokens", response: z.array(Auth.Token) },
    create: { method: "POST", path: "/api/tokens", body: Auth.CreateTokenInput, response: Auth.CreatedToken },
    revoke: { method: "DELETE", path: "/api/tokens/:tokenID" },
  },
  user: {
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
  },
  runAs: {
    /** Grants the caller gave or received. */
    list: { method: "GET", path: "/api/run-as-grants", response: z.array(Auth.RunAsGrant) },
    /** The caller explicitly allows `granteeID` to run as them. */
    grant: { method: "POST", path: "/api/run-as-grants", body: Auth.RunAsGrantInput, response: Auth.RunAsGrant },
    revoke: { method: "DELETE", path: "/api/run-as-grants/:granteeID" },
  },
  secret: {
    list: { method: "GET", path: "/api/secrets", response: z.array(Secret.Metadata) },
    put: { method: "PUT", path: "/api/secrets/:name", body: Secret.PutInput, response: Secret.Metadata },
    remove: { method: "DELETE", path: "/api/secrets/:name" },
  },
  connection: {
    list: { method: "GET", path: "/api/connections", response: z.array(Connection.Metadata) },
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
  },
  memory: {
    /**
     * Memories owned by the signed-in user, across their user and user-agent namespaces. With `runID`, every entry
     * and revision that run produced, newest first, for cleanup after a bad run.
     */
    list: { method: "GET", path: "/api/memory", query: Memory.ListQuery, response: z.array(Memory.Info) },
    /** Promotes a pending memory written after untrusted output to active. */
    approve: {
      method: "POST",
      path: "/api/memory/:memoryID/approve",
      query: Memory.ApproveQuery,
      response: Memory.Info,
    },
    /** Deletes a pending memory without approving it. */
    discard: { method: "POST", path: "/api/memory/:memoryID/discard" },
    /** Per-user memory preference: opting out stops recall and memory tools for this account. */
    preferences: { method: "GET", path: "/api/memory/preferences", response: Memory.Preferences },
    /** Static paths come before `:memoryID` so matching picks them first. */
    updatePreferences: {
      method: "PATCH",
      path: "/api/memory/preferences",
      body: Memory.PreferencesInput,
      response: Memory.Preferences,
    },
    /** Every owned memory and its stored revisions as a JSON download. */
    export: {
      method: "GET",
      path: "/api/memory/export",
      response: Memory.Export,
    },
    /** Edits one owned memory's text or kind, or pins it for always-inject recall. */
    update: {
      method: "PATCH",
      path: "/api/memory/:memoryID",
      body: Memory.OwnUpdateInput,
      response: Memory.Info,
    },
    /** Permanently deletes every memory the signed-in user owns, with all revisions. Opting out stays as it was. */
    purge: { method: "DELETE", path: "/api/memory" },
    /** Every stored revision of one owned memory, oldest first. */
    versions: {
      method: "GET",
      path: "/api/memory/:memoryID/versions",
      response: z.array(Memory.Info),
    },
    /** Forgets one memory; with `purge=true`, permanently deletes it and its version history. */
    remove: { method: "DELETE", path: "/api/memory/:memoryID", query: Memory.RemoveQuery },
  },
  /**
   * An agent's shared memory at `agent:<id>`, maintained by its maintainers. GET lists every active and pending
   * entry. POST seeds text or promotes a personal entry by `memoryID`; PATCH edits or approves one; DELETE purges it.
   */
  agentMemory: {
    list: { method: "GET", path: "/api/agents/:agentID/memory", response: z.array(Memory.Info) },
    create: {
      method: "POST",
      path: "/api/agents/:agentID/memory",
      body: Memory.SharedCreateInput,
      response: Memory.Info,
    },
    update: {
      method: "PATCH",
      path: "/api/agents/:agentID/memory/:memoryID",
      body: Memory.SharedUpdateInput,
      response: Memory.Info,
    },
    remove: { method: "DELETE", path: "/api/agents/:agentID/memory/:memoryID" },
    /** Aggregate shared and personal memory counts for this agent without private memory text. */
    stats: { method: "GET", path: "/api/agents/:agentID/memory/stats", response: Memory.Stats },
  },
  knowledge: {
    /** Knowledge bases the signed-in user can read: their own, org-visible ones and, for admins, all. */
    list: { method: "GET", path: "/api/knowledge", response: z.array(Knowledge.Info) },
    create: { method: "POST", path: "/api/knowledge", body: Knowledge.Input, response: Knowledge.Info },
    /** Hybrid (keyword plus vector) search over readable knowledge bases, optionally one base. Declared before `get` because the paths overlap. */
    search: {
      method: "GET",
      path: "/api/knowledge/search",
      query: Knowledge.SearchQuery,
      response: z.array(Knowledge.Hit),
    },
    /** Owner or admin: embeds chunks missing vectors for the configured embedding model in one base. */
    reindex: {
      method: "POST",
      path: "/api/knowledge/:knowledgeBaseID/reindex",
      response: Knowledge.ReindexResult,
    },
    /** Search exactly as a run of the caller would. Declared before `get` because the paths overlap. */
    preview: {
      method: "GET",
      path: "/api/knowledge/preview",
      query: Knowledge.PreviewQuery,
      response: Knowledge.Preview,
    },
    /** What search can currently rank in a base the caller can read. */
    index: { method: "GET", path: "/api/knowledge/:knowledgeBaseID/index", response: Knowledge.IndexStatus },
    get: { method: "GET", path: "/api/knowledge/:knowledgeBaseID", response: Knowledge.Info },
    update: {
      method: "PUT",
      path: "/api/knowledge/:knowledgeBaseID",
      body: Knowledge.Input,
      response: Knowledge.Info,
    },
    remove: { method: "DELETE", path: "/api/knowledge/:knowledgeBaseID" },
    documents: {
      method: "GET",
      path: "/api/knowledge/:knowledgeBaseID/documents",
      response: z.array(Knowledge.Document),
    },
    /**
     * Uploads a document (raw body, `X-File-Name` header, at most `Knowledge.MAX_DOCUMENT_BYTES`); its text is extracted
     * and searchable by keyword on return. Vectors follow in the background: see `Knowledge.Document.indexing`.
     */
    upload: { method: "POST", path: "/api/knowledge/:knowledgeBaseID/documents", response: Knowledge.Document },
    /** Copies one ready artifact the caller can read into a knowledge base as a new indexed document. */
    promote: {
      method: "POST",
      path: "/api/knowledge/:knowledgeBaseID/documents/from-artifact",
      body: Knowledge.PromoteInput,
      response: Knowledge.Document,
    },
    /** Answers with the original uploaded bytes. */
    download: { method: "GET", path: "/api/knowledge/:knowledgeBaseID/documents/:documentID/download" },
    /** The extracted text stored for one document. */
    documentText: {
      method: "GET",
      path: "/api/knowledge/:knowledgeBaseID/documents/:documentID/text",
      response: Knowledge.DocumentText,
    },
    removeDocument: { method: "DELETE", path: "/api/knowledge/:knowledgeBaseID/documents/:documentID" },
    /** Owner or admin: makes the vectors of one document again in the background, after that failed or never ran. */
    retryIndexing: {
      method: "POST",
      path: "/api/knowledge/:knowledgeBaseID/documents/:documentID/retry",
      response: Knowledge.Document,
    },
  },
  agent: {
    list: { method: "GET", path: "/api/agents", response: z.array(Agent.Summary) },
    create: { method: "POST", path: "/api/agents", body: AgentSpec.Input, response: AgentSpec.Info },
    get: {
      method: "GET",
      path: "/api/agents/:agentID",
      response: AgentSpec.Detail.extend({ effective: Agent.Effective.optional() }),
    },
    update: { method: "PUT", path: "/api/agents/:agentID", body: AgentSpec.UpdateInput, response: AgentSpec.Info },
    /** Proposes a spec, tools and test cases from a description, limited to what the caller can use. Saves nothing. */
    suggest: {
      method: "POST",
      path: "/api/agents/suggest",
      body: AgentSuggestion.Input,
      response: AgentSuggestion.Info,
    },
    /** Creates an agent that has no published version, using only resources the caller can use. */
    createDraft: { method: "POST", path: "/api/agents/drafts", body: AgentSpec.Input, response: AgentSpec.Info },
    draft: { method: "GET", path: "/api/agents/:agentID/draft", response: AgentSpec.Draft },
    preview: {
      method: "GET",
      path: "/api/agents/:agentID/preview",
      query: AgentPreview.Query,
      response: AgentPreview.Info,
    },
    saveDraft: {
      method: "PUT",
      path: "/api/agents/:agentID/draft",
      body: AgentSpec.SaveDraftInput,
      response: AgentSpec.Draft,
    },
    publish: {
      method: "POST",
      path: "/api/agents/:agentID/versions",
      body: AgentSpec.PublishInput,
      response: AgentSpec.Version,
    },
    promote: {
      method: "PUT",
      path: "/api/agents/:agentID/labels/:label",
      body: AgentSpec.PromoteInput,
      response: AgentSpec.LabelTarget,
    },
    releasePolicy: { method: "GET", path: "/api/agents/:agentID/release-policy", response: AgentRelease.PolicyInfo },
    setReleasePolicy: {
      method: "PUT",
      path: "/api/agents/:agentID/release-policy",
      body: AgentRelease.Policy,
      response: AgentRelease.PolicyInfo,
    },
    removeReleasePolicy: { method: "DELETE", path: "/api/agents/:agentID/release-policy" },
    /** Runs every saved case against the label's current version and the candidate, and stores the comparison. */
    compareReleases: {
      method: "POST",
      path: "/api/agents/:agentID/release-reports",
      body: AgentRelease.CompareInput,
      response: AgentRelease.Report,
    },
    releaseReports: {
      method: "GET",
      path: "/api/agents/:agentID/release-reports",
      response: z.array(AgentRelease.Report),
    },
    releaseHistory: {
      method: "GET",
      path: "/api/agents/:agentID/release-history",
      response: z.array(AgentRelease.Movement),
    },
    versions: {
      method: "GET",
      path: "/api/agents/:agentID/versions",
      response: z.array(AgentSpec.VersionSummary),
    },
    version: {
      method: "GET",
      path: "/api/agents/:agentID/versions/:version",
      response: AgentSpec.Version,
    },
    diff: {
      method: "GET",
      path: "/api/agents/:agentID/versions/:from/diff/:to",
      response: Registry.Diff,
    },
    deprecate: {
      method: "POST",
      path: "/api/agents/:agentID/versions/:version/deprecate",
      response: AgentSpec.Version,
    },
    maintainers: {
      method: "PUT",
      path: "/api/agents/:agentID/maintainers",
      body: AgentSpec.MaintainersInput,
      response: AgentSpec.Detail,
    },
    changes: {
      method: "GET",
      path: "/api/agents/:agentID/changes",
      query: AgentSpec.ChangeListQuery,
      response: z.array(AgentSpec.ChangeRequest),
    },
    openChange: {
      method: "POST",
      path: "/api/agents/:agentID/changes",
      body: AgentSpec.OpenChangeInput,
      response: AgentSpec.ChangeRequest,
    },
    change: {
      method: "GET",
      path: "/api/agents/:agentID/changes/:changeID",
      response: AgentSpec.ChangeRequest,
    },
    updateChange: {
      method: "PUT",
      path: "/api/agents/:agentID/changes/:changeID",
      body: AgentSpec.UpdateChangeInput,
      response: AgentSpec.ChangeRequest,
    },
    submitChange: {
      method: "POST",
      path: "/api/agents/:agentID/changes/:changeID/submit",
      body: AgentSpec.ChangeSubmitInput,
      response: AgentSpec.ChangeRequest,
    },
    approveChange: {
      method: "POST",
      path: "/api/agents/:agentID/changes/:changeID/approve",
      body: AgentSpec.ChangeDecideInput,
      response: AgentSpec.ChangeRequest,
    },
    rejectChange: {
      method: "POST",
      path: "/api/agents/:agentID/changes/:changeID/reject",
      body: AgentSpec.ChangeDecideInput,
      response: AgentSpec.ChangeRequest,
    },
    rebaseChange: {
      method: "POST",
      path: "/api/agents/:agentID/changes/:changeID/rebase",
      body: AgentSpec.ChangeRebaseInput,
      response: AgentSpec.ChangeRequest,
    },
    remove: { method: "DELETE", path: "/api/agents/:agentID" },
    /** Every stored definition, those that cannot run included. `list` answers with the runnable ones only. */
    specs: { method: "GET", path: "/api/agent-specs", response: z.array(AgentSpec.Detail) },
    /** Scores recorded for this agent's runs, oldest first. Non-admins see runs they may manage. */
    scores: { method: "GET", path: "/api/agents/:agentID/scores", response: z.array(Score.Info) },
    /** Run a configured scorer over chosen past runs, within a cost limit. Maintainers and admins. */
    scoreRuns: {
      method: "POST",
      path: "/api/agents/:agentID/scores/runs",
      body: Score.RunsInput,
      response: Score.RunsResult,
    },
    /** Human labels on this agent's scores. Non-admins see labels on runs they may manage. */
    scoreLabels: { method: "GET", path: "/api/agents/:agentID/score-labels", response: z.array(Score.Label) },
    evaluations: { method: "GET", path: "/api/agents/:agentID/evaluations", response: z.array(Evaluation.Report) },
    /** Export an agent manifest; `version` omitted exports the current draft, and `lock=true` includes resolved pins. */
    export: {
      method: "GET",
      path: "/api/agents/:agentID/export",
      query: Manifest.AgentExportQuery,
      response: Manifest.AgentInfo,
    },
    /** Import an agent manifest as a draft; never publishes or moves a label. */
    import: {
      method: "POST",
      path: "/api/agents/import",
      body: Manifest.AgentImportInput,
      response: AgentSpec.Info,
    },
  },
  agentTest: {
    /** Draft cases from the agent's prompt and knowledge. Nothing is saved. */
    generate: {
      method: "POST",
      path: "/api/agents/:agentID/tests/generate",
      body: AgentTest.GenerateInput,
      response: AgentTest.Drafts,
    },
    list: { method: "GET", path: "/api/agents/:agentID/tests", response: z.array(AgentTest.Case) },
    create: {
      method: "POST",
      path: "/api/agents/:agentID/tests",
      body: AgentTest.CaseInput,
      response: AgentTest.Case,
    },
    get: {
      method: "GET",
      path: "/api/agents/:agentID/tests/:testID",
      response: AgentTest.Case,
    },
    update: {
      method: "PUT",
      path: "/api/agents/:agentID/tests/:testID",
      body: AgentTest.CaseInput,
      response: AgentTest.Case,
    },
    remove: { method: "DELETE", path: "/api/agents/:agentID/tests/:testID" },
    /** Run a saved case against a candidate resolution without publishing or moving labels. */
    run: {
      method: "POST",
      path: "/api/agents/:agentID/tests/run",
      body: AgentTest.RunInput,
      response: AgentTest.Run,
    },
    runs: {
      method: "GET",
      path: "/api/agents/:agentID/tests/:testID/runs",
      response: z.array(AgentTest.Run),
    },
    getRun: {
      method: "GET",
      path: "/api/agents/:agentID/test-runs/:runID",
      response: AgentTest.Run,
    },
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
     * object body is rendered into the trigger's task template. Unknown triggers and bad secrets both answer 404.
     * Bodies are capped at `Trigger.WEBHOOK_MAX_BODY_BYTES`; signed triggers also require the timestamp and HMAC
     * signature headers, and each trigger enforces its rate and concurrency limits.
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
  /** Bindings that let an external caller start one published version and read its own runs. */
  integration: {
    list: { method: "GET", path: "/api/agents/:agentID/bindings", response: z.array(Integration.Binding) },
    create: {
      method: "POST",
      path: "/api/agents/:agentID/bindings",
      body: Integration.BindingInput,
      response: Integration.Binding,
    },
    revoke: {
      method: "POST",
      path: "/api/agents/:agentID/bindings/:bindingID/revoke",
      response: Integration.Binding,
    },
    /** A bound agent key reads the run one of its own requests started. */
    status: { method: "GET", path: "/api/integration/requests/:requestID", response: Integration.Status },
  },
  /** Messaging channels: admin-made bindings and sender mappings, and the signed route a channel posts events to. */
  channel: {
    list: { method: "GET", path: "/api/channels", response: z.array(Channel.Binding) },
    create: { method: "POST", path: "/api/channels", body: Channel.BindingInput, response: Channel.Binding },
    disable: { method: "POST", path: "/api/channels/:channelID/disable", response: Channel.Binding },
    enable: { method: "POST", path: "/api/channels/:channelID/enable", response: Channel.Binding },
    senders: { method: "GET", path: "/api/channels/:channelID/senders", response: z.array(Channel.Sender) },
    addSender: {
      method: "POST",
      path: "/api/channels/:channelID/senders",
      body: Channel.SenderInput,
      response: Channel.Sender,
    },
    removeSender: { method: "DELETE", path: "/api/channels/:channelID/senders/:senderID" },
    events: { method: "POST", path: "/api/channels/:channelID/events", body: Channel.Event, response: Channel.Ack },
  },
  provider: {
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
  marketplace: {
    list: { method: "GET", path: "/api/marketplace", response: z.array(Marketplace.Entry) },
    get: { method: "GET", path: "/api/marketplace/:entryID", response: Marketplace.Entry },
    /** Copies the curated entry into a toolbox draft. Returns the existing toolbox when this install already has it. */
    add: { method: "POST", path: "/api/marketplace/:entryID/add", response: Marketplace.Added },
    /** Creates an HTTP or MCP toolbox draft from a guided form. Never publishes. */
    custom: {
      method: "POST",
      path: "/api/marketplace/custom",
      body: Marketplace.CustomInput,
      response: Marketplace.Added,
    },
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
    /** Opens a fresh MCP connection to the saved source and lists its tools, without changing anything. */
    testSource: {
      method: "POST",
      path: "/api/toolboxes/:toolboxID/sources/test",
      body: Toolbox.SourceTestInput,
      response: Toolbox.SourceTestResult,
    },
    /** Re-reads an MCP source into a new draft and returns the tool-definition diff against the published version. */
    syncMcp: {
      method: "POST",
      path: "/api/toolboxes/:toolboxID/sync",
      body: Toolbox.SyncInput,
      response: Toolbox.SyncResult,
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
    diff: {
      method: "GET",
      path: "/api/toolboxes/:toolboxID/versions/:from/diff/:to",
      response: Toolbox.Diff,
    },
    deprecate: {
      method: "POST",
      path: "/api/toolboxes/:toolboxID/versions/:version/deprecate",
      response: Toolbox.VersionDetail,
    },
    yank: {
      method: "POST",
      path: "/api/toolboxes/:toolboxID/versions/:version/yank",
      response: Toolbox.VersionDetail,
    },
    undeprecate: {
      method: "POST",
      path: "/api/toolboxes/:toolboxID/versions/:version/undeprecate",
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
    /** Re-reads an OpenAPI document into the named source, re-applies its overlay and returns the new draft and diff. */
    sync: {
      method: "POST",
      path: "/api/toolboxes/:toolboxID/sources/:sourceID/sync",
      body: SyncInput,
      response: SyncResult,
    },
    /** Create a toolbox or update the target toolbox's draft from a portable manifest. Never publishes. */
    importManifest: {
      method: "POST",
      path: "/api/toolboxes/import",
      body: ToolboxManifest.ImportInput,
      response: Toolbox.Detail,
    },
    /** Export a toolbox manifest, optionally for one stored version instead of the latest draft. */
    export: {
      method: "GET",
      path: "/api/toolboxes/:toolboxID/export",
      query: ToolboxManifest.ExportQuery,
      response: ToolboxManifest.Info,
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
    changes: {
      method: "GET",
      path: "/api/toolboxes/:toolboxID/changes",
      query: ToolboxReview.ChangeListQuery,
      response: z.array(Toolbox.ChangeRequest),
    },
    openChange: {
      method: "POST",
      path: "/api/toolboxes/:toolboxID/changes",
      body: Toolbox.OpenChangeInput,
      response: Toolbox.ChangeRequest,
    },
    change: {
      method: "GET",
      path: "/api/toolboxes/:toolboxID/changes/:changeID",
      response: Toolbox.ChangeRequest,
    },
    updateChange: {
      method: "PUT",
      path: "/api/toolboxes/:toolboxID/changes/:changeID",
      body: Toolbox.UpdateChangeInput,
      response: Toolbox.ChangeRequest,
    },
    runChecks: {
      method: "POST",
      path: "/api/toolboxes/:toolboxID/changes/:changeID/checks",
      body: Toolbox.CheckInput,
      response: z.array(Toolbox.Check),
    },
    submitChange: {
      method: "POST",
      path: "/api/toolboxes/:toolboxID/changes/:changeID/submit",
      body: ToolboxReview.ChangeSubmitInput,
      response: Toolbox.ChangeRequest,
    },
    approveChange: {
      method: "POST",
      path: "/api/toolboxes/:toolboxID/changes/:changeID/approve",
      body: ToolboxReview.ChangeDecideInput,
      response: Toolbox.ChangeRequest,
    },
    rejectChange: {
      method: "POST",
      path: "/api/toolboxes/:toolboxID/changes/:changeID/reject",
      body: ToolboxReview.ChangeDecideInput,
      response: Toolbox.ChangeRequest,
    },
    rebaseChange: {
      method: "POST",
      path: "/api/toolboxes/:toolboxID/changes/:changeID/rebase",
      body: ToolboxReview.ChangeRebaseInput,
      response: Toolbox.ChangeRequest,
    },
    maintainers: {
      method: "PUT",
      path: "/api/toolboxes/:toolboxID/maintainers",
      body: Toolbox.MaintainersInput,
      response: Toolbox.Detail,
    },
    fork: {
      method: "POST",
      path: "/api/toolboxes/:toolboxID/fork",
      body: Toolbox.ForkInput,
      response: Toolbox.Detail,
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
  },
  registry: {
    list: {
      method: "GET",
      path: "/api/registry",
      query: Registry.ListQuery,
      response: z.array(Registry.Summary),
    },
    /** Every item with its spec and labels in one response. Outside `/api/registry/` so it is never read as an ID. */
    items: { method: "GET", path: "/api/registry-items", response: z.array(Registry.Item) },
    create: { method: "POST", path: "/api/registry", body: Registry.Input, response: Registry.Item },
    get: { method: "GET", path: "/api/registry/:itemID", response: Registry.Item },
    /** Refused when `kind` or an MCP server's `prefix` changes. */
    update: { method: "PUT", path: "/api/registry/:itemID", body: Registry.UpdateInput, response: Registry.Item },
    versions: {
      method: "GET",
      path: "/api/registry/:itemID/versions",
      response: z.array(Registry.VersionSummary),
    },
    version: {
      method: "GET",
      path: "/api/registry/:itemID/versions/:version",
      response: Registry.Version,
    },
    /** Publish the saved draft as the next immutable version; `latest` moves to it. */
    publish: {
      method: "POST",
      path: "/api/registry/:itemID/versions",
      body: Registry.PublishInput,
      response: Registry.Version,
    },
    /** Mark a published version deprecated; it stays readable but warns when referenced. */
    deprecate: {
      method: "POST",
      path: "/api/registry/:itemID/versions/:version/deprecate",
      body: Registry.DeprecateInput,
      response: Registry.Version,
    },
    /** Release audit for one item, oldest first. */
    releases: {
      method: "GET",
      path: "/api/registry/:itemID/releases",
      response: z.array(Audit.RegistryRelease),
    },
    diff: {
      method: "GET",
      path: "/api/registry/:itemID/versions/:from/diff/:to",
      response: Registry.Diff,
    },
    /** Static checks for the current draft (or a version when the server accepts one). */
    checks: {
      method: "POST",
      path: "/api/registry/:itemID/checks",
      response: z.array(Registry.Check),
    },
    /** Move a label to a published version; `latest` is reserved. Gated labels need passing tests or an override. */
    promote: {
      method: "PUT",
      path: "/api/registry/:itemID/labels/:label",
      body: Registry.PromoteInput,
      response: Registry.Item,
    },
    /** Read the promotion gate for one label. */
    getLabelGate: {
      method: "GET",
      path: "/api/registry/:itemID/labels/:label/gate",
      response: Registry.LabelGate,
    },
    /** Set whether promote requires agent test cases of followers to pass. */
    labelGate: {
      method: "PUT",
      path: "/api/registry/:itemID/labels/:label/gate",
      body: Registry.LabelGate,
      response: Registry.LabelGate,
    },
    /** Replace a registry item's maintainers. */
    maintainers: {
      method: "PUT",
      path: "/api/registry/:itemID/maintainers",
      body: Registry.MaintainersInput,
      response: Registry.Item,
    },
    changes: {
      method: "GET",
      path: "/api/registry/:itemID/changes",
      query: Registry.ChangeListQuery,
      response: z.array(Registry.ChangeRequest),
    },
    openChange: {
      method: "POST",
      path: "/api/registry/:itemID/changes",
      body: Registry.OpenChangeInput,
      response: Registry.ChangeRequest,
    },
    change: {
      method: "GET",
      path: "/api/registry/:itemID/changes/:changeID",
      response: Registry.ChangeRequest,
    },
    updateChange: {
      method: "PUT",
      path: "/api/registry/:itemID/changes/:changeID",
      body: Registry.UpdateChangeInput,
      response: Registry.ChangeRequest,
    },
    submitChange: {
      method: "POST",
      path: "/api/registry/:itemID/changes/:changeID/submit",
      body: Registry.ChangeSubmitInput,
      response: Registry.ChangeRequest,
    },
    approveChange: {
      method: "POST",
      path: "/api/registry/:itemID/changes/:changeID/approve",
      body: Registry.ChangeDecideInput,
      response: Registry.ChangeRequest,
    },
    rejectChange: {
      method: "POST",
      path: "/api/registry/:itemID/changes/:changeID/reject",
      body: Registry.ChangeDecideInput,
      response: Registry.ChangeRequest,
    },
    rebaseChange: {
      method: "POST",
      path: "/api/registry/:itemID/changes/:changeID/rebase",
      body: Registry.ChangeRebaseInput,
      response: Registry.ChangeRequest,
    },
    /** Refused while an agent uses the item or it is the ceiling. */
    remove: { method: "DELETE", path: "/api/registry/:itemID" },
    usage: { method: "GET", path: "/api/registry/:itemID/usage", response: Registry.Usage },
    /** Guardrails only: evaluate the saved guardrail against sample content without changing anything. */
    testGuardrail: {
      method: "POST",
      path: "/api/registry/:itemID/guardrail/test",
      body: Guardrail.TestInput,
      response: Guardrail.TestResult,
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
    /** Export a skill, prompt or policy manifest; omitted `version` exports the current draft. */
    export: {
      method: "GET",
      path: "/api/registry/:itemID/export",
      query: Manifest.RegistryExportQuery,
      response: Manifest.RegistryManifest,
    },
    /** Import a skill, prompt or policy manifest as a draft; never publishes or moves a label. */
    import: {
      method: "POST",
      path: "/api/registry/import",
      body: Manifest.RegistryImportInput,
      response: Registry.Item,
    },
  },
  usage: {
    get: { method: "GET", path: "/api/usage", query: Usage.Query, response: Usage.Report },
  },
  settings: {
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
    preferences: { method: "GET", path: "/api/settings/preferences", response: Preferences.Detail },
    updatePreferences: {
      method: "PATCH",
      path: "/api/settings/preferences",
      body: Preferences.UpdateInput,
      response: Preferences.Detail,
    },
  },
  artifact: {
    list: {
      method: "GET",
      path: "/api/artifacts",
      query: Artifact.ListQuery,
      response: Artifact.Page,
    },
    /** Creates a signed, expiring download link for one artifact the caller may see. */
    link: {
      method: "POST",
      path: "/api/artifacts/:artifactID/links",
      body: Artifact.LinkInput,
      response: Artifact.Link,
    },
    /** Public: redeems a signed link token; no session or Origin is required. */
    download: {
      method: "GET",
      path: "/api/artifacts/:artifactID/download",
      query: Artifact.DownloadQuery,
    },
  },
  run: {
    list: { method: "GET", path: "/api/runs", query: Run.ListQuery, response: Run.Page },
    create: { method: "POST", path: "/api/runs", body: Run.CreateInput, response: Run.Info },
    get: { method: "GET", path: "/api/runs/:runID", response: Run.Info },
    artifacts: { method: "GET", path: "/api/runs/:runID/artifacts", response: z.array(Artifact.Info) },
    download: {
      method: "GET",
      path: "/api/runs/:runID/artifacts/:artifactID/download",
      query: Artifact.VersionQuery,
    },
    /**
     * Replays stored events after `?after=<seq>` (or Last-Event-ID), then follows live ones until the run finishes.
     * A missing cursor starts at 0; an invalid one answers `400 bad_request`.
     */
    events: { method: "GET", path: "/api/runs/:runID/events", stream: Event.Streamed },
    cancel: { method: "POST", path: "/api/runs/:runID/cancel" },
    /**
     * The run and what it delegated, explained without inputs or payloads. Only the run's user or an admin; anyone else
     * gets `404`.
     */
    audit: { method: "GET", path: "/api/runs/:runID/audit", response: RunAudit.Info },
    /** The same as a JSON attachment. Access is decided again here, whatever was read before. */
    auditExport: { method: "GET", path: "/api/runs/:runID/audit/export", response: RunAudit.Info },
    /** The records of the run's writes, oldest first. */
    writes: { method: "GET", path: "/api/runs/:runID/writes", response: z.array(Run.Write) },
    /**
     * A person's finding about a write whose outcome is unknown, recorded once beside the original outcome. Answers
     * `409 conflict` when that write is not waiting for one.
     */
    review: {
      method: "POST",
      path: "/api/runs/:runID/writes/:writeID/review",
      body: Run.ReviewInput,
      response: Run.Write,
    },
    /** Answers a pending `ask_user` question, or queues a message for the next step of a running run. */
    input: { method: "POST", path: "/api/runs/:runID/input", body: Permission.Input },
    /** Scores recorded for this run, oldest first. */
    scores: { method: "GET", path: "/api/runs/:runID/scores", response: z.array(Score.Info) },
    /** The caller labels a scorer's score of this run. Feedback scores are already a person's judgment. */
    labelScore: {
      method: "PUT",
      path: "/api/runs/:runID/scores/:scoreID/label",
      body: Score.LabelInput,
      response: Score.Label,
    },
    evaluations: { method: "GET", path: "/api/runs/:runID/evaluations", response: z.array(Evaluation.Info) },
    /** The run's owner records thumbs-up or thumbs-down feedback as a user score. */
    feedback: {
      method: "POST",
      path: "/api/runs/:runID/feedback",
      body: Score.FeedbackInput,
      response: Score.Info,
    },
  },
  /**
   * The streamable HTTP MCP endpoint: JSON-RPC over POST, the server's SSE stream over GET and the session end
   * over DELETE. Bearer tokens only; the bodies are MCP messages, not the API's JSON shapes. `?session=true`
   * maps the MCP session to one Yellow Duck session for follow-up calls.
   */
  mcp: {
    post: { method: "POST", path: "/api/mcp", query: McpEndpoint.Query },
    stream: { method: "GET", path: "/api/mcp" },
    remove: { method: "DELETE", path: "/api/mcp" },
  },
  /** The signed-in user's own consent to sampled evaluation of their runs. */
  evaluationConsent: {
    get: { method: "GET", path: "/api/evaluation-consent", response: Evaluation.Consent },
    put: { method: "PUT", path: "/api/evaluation-consent", body: Evaluation.Consent, response: Evaluation.Consent },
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
     * Regenerates an answer or sends an edited message: a new session holding the turns before `runID` starts a run.
     * The source session is kept. Writes made by the replaced turns need approval before the branch repeats them.
     */
    branch: {
      method: "POST",
      path: "/api/sessions/:sessionID/branches",
      body: Session.BranchInput,
      response: z.object({ session: Session.Info, run: Run.Info }),
    },
    /**
     * Uploads a file into the session workspace (raw body, `X-File-Name` header, at most
     * `Artifact.MAX_UPLOAD_BYTES`). Run attachments refer to the returned artifact ID.
     */
    upload: { method: "POST", path: "/api/sessions/:sessionID/files", response: Artifact.Info },
  },
  wait: {
    /** Pending requests the caller may answer now. */
    list: { method: "GET", path: "/api/waits", query: Wait.Query, response: z.array(Wait.Info) },
    get: { method: "GET", path: "/api/waits/:waitID", response: Wait.Info },
    reply: { method: "POST", path: "/api/waits/:waitID/reply", body: Wait.Reply, response: Wait.Info },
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
