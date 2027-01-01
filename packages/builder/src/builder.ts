export * as Builder from "./builder"

import { AsyncLocalStorage } from "node:async_hooks"

/** Default max characters for a registry prompt body when settings do not set `registry.promptMaxChars`. */
export const DEFAULT_PROMPT_MAX_CHARS = 100_000

import type { Agent } from "@xone/agent/agent"
import { AgentSpec } from "@xone/agent/agent-spec"
import type { Config } from "@xone/agent/config"
import { Engine } from "@xone/agent/engine"
import { Guard } from "@xone/agent/guard"
import { Guardrail } from "@xone/agent/guardrail"
import { Host } from "@xone/agent/host"
import { Model } from "@xone/agent/model"
import { Store } from "@xone/agent/store"
import type { McpApp } from "@xone/contracts/mcp-app"
import type { Agent as AgentContract } from "@xone/contracts/agent"
import type { AgentPreview } from "@xone/contracts/agent-preview"
import { AgentSuggestion as AgentSuggestionContract } from "@xone/contracts/agent-suggestion"
import type { AgentDirectory } from "@xone/contracts/agent-directory"
import type { AgentGrant } from "@xone/contracts/agent-grant"
import type { AgentRegistry } from "@xone/contracts/agent-registry"
import type { EvidencePack } from "@xone/contracts/evidence-pack"
import type { AgentRecord } from "@xone/contracts/agent-record"
import type { ReleaseApproval as ReleaseApprovalContract } from "@xone/contracts/release-approval"
import { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import { AgentRelease } from "@xone/contracts/agent-release"
import { AgentTest } from "@xone/contracts/agent-test"
import { Api } from "@xone/contracts/api"
import { Id } from "@xone/contracts/id"
import type { Audit } from "@xone/contracts/audit"
import type { Auth } from "@xone/contracts/auth"
import { Approval } from "@xone/contracts/approval"
import type { Catalog as CatalogContract } from "@xone/contracts/catalog"
import type { Connection } from "@xone/contracts/connection"
import { Knowledge } from "@xone/contracts/knowledge"
import { Manifest } from "@xone/contracts/manifest"
import type { AgentTemplate } from "@xone/contracts/agent-template"
import { Marketplace } from "@xone/contracts/marketplace"
import { Memory } from "@xone/contracts/memory"
import type { OpenApi as OpenApiContract } from "@xone/contracts/openapi"
import type { Preferences } from "@xone/contracts/preferences"
import { Provider } from "@xone/contracts/provider"
import { Registry } from "@xone/contracts/registry"
import { Release as ReleaseContract } from "@xone/contracts/release"
import type { RunAudit as RunAuditContract } from "@xone/contracts/run-audit"
import type { Run } from "@xone/contracts/run"
import type { SharedExample } from "@xone/contracts/shared-example"
import { Score } from "@xone/contracts/score"
import { Secret } from "@xone/contracts/secret"
import { Settings } from "@xone/contracts/settings"
import { Toolbox } from "@xone/contracts/toolbox"
import { ToolboxReview } from "@xone/contracts/toolbox-review"
import { Trigger } from "@xone/contracts/trigger"
import { Spend } from "@xone/contracts/spend"
import { Usage } from "@xone/contracts/usage"
import type { Inbox as InboxContract } from "@xone/contracts/inbox"
import { Integration } from "@xone/contracts/integration"
import { Native } from "@xone/tools/native"

import { Access } from "./access"
import { Admissions } from "./admission"
import { McpApps } from "./mcp-apps"
import { AgentAccess } from "./agent-access"
import { AgentCompiler } from "./agent-compiler"
import { AgentFreeze } from "./agent-freeze"
import { AgentGuardrails } from "./agent-guardrails"
import { AgentParts } from "./agent-parts"
import { AgentRecovery } from "./agent-recovery"
import { CompiledAgents } from "./compiled-agents"
import { ReleaseWebhooks } from "./release-webhooks"
import { RunHost } from "./run-host"
import { AgentTestStore } from "./agent-test-store"
import { AgentTests } from "./agent-tests"
import { AgentDefinitions } from "./agent-definitions"
import { RunRedaction } from "./run-redaction"
import { RunFacts } from "./run-facts"
import { RetentionService } from "./retention"
import { RetentionStore } from "./retention-store"
import { RunFactStore } from "./run-fact-store"
import { AgentChanges } from "./agent-changes"
import { Approvals } from "./approvals"
import { AgentRequestStore } from "./agent-request-store"
import { Sharing } from "./sharing"
import { AgentReleases } from "./agent-releases"
import { Autonomy } from "./autonomy"
import { Projects } from "./projects"
import { ProjectStore } from "./project-store"
import { AutonomyStore } from "./autonomy-store"
import { Portfolio } from "./portfolio"
import { TestSpendStore } from "./test-spend-store"
import { AgentSuggestions } from "./agent-suggestion"
import { AgentTemplates } from "./agent-templates"
import { ChangeStore } from "./change-store"
import { Definitions } from "./domains/definitions"
import { AgentStore } from "./agent-store"
import { AgentRecordStore } from "./agent-record-store"
import { ExternalAgentStore } from "./external-agent-store"
import { ExternalAgents } from "./external-agents"
import { AgentRecords } from "./agent-records"
import { AgentRegistryView } from "./agent-registry"
import { AgentGrantStore } from "./agent-grant-store"
import { AgentGrants } from "./agent-grants"
import { InboxStore } from "./inbox-store"
import { Inbox } from "./inbox"
import { TeamView } from "./team-view"
import { AssistantRouting } from "./assistant-routing"
import { AccessRequestStore } from "./access-request-store"
import { AccessRequests } from "./access-requests"
import { AgentDirectory as AgentDirectoryView } from "./agent-directory"
import type { AccessRequest } from "@xone/contracts/access-request"

import { Governance } from "./governance"
import { ReleaseApproval } from "./release-approval"
import { ReleaseRule } from "./release-rule"
import { AgentPreviews } from "./agent-preview"
import type { Artifacts } from "./artifacts"
import { AuditReport } from "./audit"
import { ConnectionStore } from "./connection-store"
import { AuditStore } from "./audit-store"
import type { DirectoryStore } from "./directory-store"
import { AuditStreamStore } from "./audit-stream-store"
import { AuditStreamView } from "./audit-stream"
import { EvidencePackView } from "./evidence-pack"
import type { IdentityStore } from "./identity-store"
import { Extract } from "./extract"
import { FileStore } from "./file-store"
import { KnowledgeBases } from "./knowledge-bases"
import { MemorySemantic } from "./memory-semantic"
import { KnowledgeStore } from "./knowledge-store"
import { ManifestExport } from "./manifest-export"
import type { PluginExport } from "./plugin-export"
import type { PluginImport } from "./plugin-import"
import { Plugins } from "./plugins"
import { Catalog } from "./catalog"
import { PersonalAgents } from "./personal-agents"
import { PersonalStudio } from "./personal-studio"
import { PolicyCeiling } from "./policy-ceiling"
import { Reports } from "./reports"
import { SpendReport } from "./spend"
import { MarketplaceCatalog } from "./marketplace"
import { Connections } from "./connections"
import { Toolboxes } from "./toolboxes"
import { Triggers } from "./triggers"
import { ChatPreferences } from "./chat-preferences"
import { UserSecrets } from "./user-secrets"
import { inUse, turnStart, zodErrors } from "./domains/shared"
import { McpServers } from "./mcp-servers"
import { MemoryApi } from "./memory-api"
import { MemoryPolicy } from "./memory-policy"
import { MemoryStore } from "./memory-store"
import { RegistryStore } from "./registry-store"
import { ProviderStore } from "./provider-store"
import { PlatformSettings } from "./platform-settings"
import { Processing } from "./processing"
import { Providers } from "./providers"
import { RegistryItems } from "./registry-items"
import { RateLimit } from "./rate-limit"
import { Sampling } from "./sampling"
import { Scores } from "./scores"
import { ScoreStore } from "./score-store"
import { SecretBox } from "./secret-box"
import { SecretStore } from "./secret-store"
import { Secrets } from "./secrets"
import { SensitiveData } from "./sensitive-data"
import { ToolboxStore } from "./toolbox-store"
import type { Integrations } from "./integrations"
import { TriggerStore } from "./trigger-store"
import { WorkspaceStore } from "./workspace-store"
import { Workspaces } from "./workspaces"

export type CompiledInfo = Extract<AgentSpec.Compiled, { agent: Agent.Info }> & {
  ceilingSource: AgentContract.Effective["ceiling"]
}

export interface Options {
  /** Runs, their events and sessions. The caller opens every store and closes it. */
  runs: Store.Store
  agents: AgentStore.Store
  /** MCP apps: host names of this platform, which no toolbox may approve as a host its apps reach. */
  apps?: { forbiddenHosts: string[] }
  /** Governance records stored beside agents. Defaults to memory. */
  agentRecords?: AgentRecordStore.Store
  /** Agents an admin recorded that run in other tools. Kept in memory when unset. */
  externalAgents?: ExternalAgentStore.Store
  /** Probations, earned grants and reversals. Defaults to memory. */
  autonomy?: AutonomyStore.Store
  /** What saved agent tests cost. Defaults to memory. */
  testSpend?: TestSpendStore.Store
  projects?: ProjectStore.Store
  /** Who may run each agent. Defaults to memory. */
  agentGrants?: AgentGrantStore.Store
  /** Per-person inbox pointers. Defaults to memory. */
  inbox?: InboxStore.Store
  /** Access requests and the extra readers an approval grants. Defaults to memory. */
  accessRequests?: AccessRequestStore.Store
  /** Promotions and requests for new agents. Defaults to memory. */
  agentRequests?: AgentRequestStore.Store
  registry: RegistryStore.Store
  /** Files attached to skills and their extracted text. */
  files: FileStore.Store
  /** Core native toolbox tools: workspace, artifacts and live internal-host approvals. */
  native: Native.Options
  /**
   * Fills `${env:NAME}` in MCP server header values, for the names in settings `registry.allowEnv`. The app passes
   * `process.env`; this package never reads it.
   */
  env?: Record<string, string | undefined>
  /** Versioned toolbox storage. Defaults to memory (tests and when nothing should be kept). */
  toolboxes?: ToolboxStore.Store
  /** Studio-managed model providers. Defaults to memory. */
  providers?: ProviderStore.Store
  /** Cron and webhook triggers plus agent-scoped API keys. Defaults to memory. */
  triggers?: TriggerStore.Store
  /** Scores for finished runs. Defaults to memory. */
  scores?: ScoreStore.Store
  /** Per-trigger webhook request limiting. Defaults to memory; apps pass their persistent store. */
  rateLimit?: RateLimit.Store
  /** Saved agent test cases and their run records. Defaults to memory. */
  agentTests?: AgentTestStore.Store
  /** Where definition changes are recorded, so processes sharing the stores see each other's. Defaults to memory. */
  changes?: ChangeStore.Store
  /** Secret reference resolver. Defaults to the names in `env`, the app's environment. */
  secrets?: Secrets.Resolver
  /** Server-level secret references (admin-owned sealed secrets), such as guardrail HTTP credentials. */
  resolveSecret?: (name: string) => Promise<string | undefined> | string | undefined
  /** Encrypted per-user secret storage. Defaults to memory. */
  secretStore?: SecretStore.Store
  /** Shared org and per-user auth connections. Defaults to memory. */
  connections?: ConnectionStore.Store
  /** Alias for `connections`. */
  connectionStore?: ConnectionStore.Store
  /** Scoped long-term memory. Defaults to memory. */
  memoryStore?: MemoryStore.Store
  /** In place of the configured memory embedding model, for tests. */
  memoryEmbedder?: Model.Embedder
  /** Knowledge bases, their documents and searchable chunks. Defaults to memory. */
  knowledgeStore?: KnowledgeStore.Store
  /** Ready artifacts that can be promoted into a knowledge base. */
  artifacts?: Artifacts.Service
  /** Keyring for per-user secrets. Without it, writes are refused; env-backed secrets keep working. */
  secretKeyring?: SecretBox.Keyring
  /** Display name lookup for a toolbox owner; `null` for legacy ownerless toolboxes. */
  userName?: (userID: string | null) => string | null
  /** Whether a user currently holds admin rights for environment secret fallback. Defaults to true. */
  isAdminOwner?: (userID: string) => boolean
  /**
   * Why `actorID` may not use `runAs` for a trigger or agent key, or undefined when allowed (self, an explicit
   * run-as grant, or a service account). Defaults to self only.
   */
  authorizeRunAs?: (actorID: string, runAs: string) => Promise<string | undefined>
  /**
   * The current role and region of a user who may still act, or undefined when disabled or gone. With it, a run
   * makes no more tool calls once its user, or the person who approved a call, lost that access, and routing rules
   * read `user.role` and `user.region` from it.
   */
  activeUser?: (userID: string) => Promise<{ role: Auth.Role; region?: string } | undefined>
  /** How long a redacted test preview token stays valid. Defaults to five minutes. */
  confirmationTtlMs?: number
  /** How long a pending OAuth authorization attempt stays valid. Defaults to ten minutes. */
  oauthPendingTtlMs?: number
  /** Refresh an OAuth token when it expires within this window. Defaults to sixty seconds. */
  oauthRefreshSkewMs?: number
  /** Append-only auth audit store. Defaults to memory. */
  audit?: AuditStore.Store
  /** What each finished run did, kept after its chat is deleted. Defaults to memory. */
  runFacts?: RunFactStore.Store
  /** The numbered audit stream. Defaults to memory. */
  auditStream?: AuditStreamStore.Store
  /** The retention policy, legal holds and what they kept. Defaults to memory. */
  retention?: RetentionStore.Store
  /** The clock ages are counted against. Only tests set it. */
  retentionNow?: () => number
  /** The account log, whose MCP sign-in events the auth audit export includes. */
  identityEvents?: (after?: number) => Promise<IdentityStore.StoredAuthEvent[]>
  /** Workspace, team, and membership storage. Defaults to memory. */
  workspaceStore?: WorkspaceStore.Store
  /** The company directory's users and groups. Their team memberships apply on the next request. */
  directoryStore?: DirectoryStore.Store
  /** Accounts used to backfill the default workspace. */
  listAccounts?: () => Promise<
    {
      id: string
      name: string
      email: string
      role: Auth.Role
      disabled: boolean
      service?: boolean
      agentID?: string
    }[]
  >
  /** Creates the non-signing principal of one shared agent. */
  createAgentPrincipal?: (agentID: string, name: string) => Promise<string>
  /** In place of the model the config names, for tests. */
  model?: Model.Info
  /** In place of the configured embedding model, for tests. */
  embedder?: Model.Embedder
  /** Reads workspace attachments referenced by runs and model content parts. */
  attachments?: Model.AttachmentSource
  /** Receives lifecycle audit entries for deprecate, yank and undeprecate operations. */
  lifecycleAudit?: AuditReport.LifecycleSink
  /**
   * `governance.mode` a new install starts with, which an admin can change in platform settings afterwards. Defaults to
   * enforce; an install with saved settings or agents keeps what it has.
   */
  newInstallMode?: "observe" | "enforce"
  /** Draws label routing splits for new sessions; defaults to Math.random. */
  random?: () => number
  /** Timeout in milliseconds for each outbound webhook delivery. Defaults to five seconds. */
  webhookTimeoutMs?: number
}

type FieldError = AgentSpecContract.FieldError
/** What a preview routes with: the inputs and origin of the run it describes, and a region or role to try instead. */
/** Wraps each store of definitions held in memory so that writing through it is recorded. */
function trackWrites(options: Options, changed: () => Promise<void>) {
  return {
    ...options,
    agents: ChangeStore.tracked(
      options.agents,
      [
        "create",
        "share",
        "update",
        "saveDraft",
        "remove",
        "publish",
        "promote",
        "saveMaintainers",
        "saveChangeRequest",
        "recordEditor",
        "decideVersion",
      ],
      changed,
    ),
    agentRecords: ChangeStore.tracked(
      options.agentRecords ?? AgentRecordStore.memory(),
      ["insertIfAbsent", "save", "remove"],
      changed,
    ),
    autonomy: ChangeStore.tracked(
      options.autonomy ?? AutonomyStore.memory(),
      ["startProbation", "passProbation", "saveGrant", "addReversal", "removeAgent"],
      changed,
    ),
    agentGrants: ChangeStore.tracked(
      options.agentGrants ?? AgentGrantStore.memory(),
      ["insert", "remove", "removeByAgent", "markBackfilled"],
      changed,
    ),
    agentRequests: ChangeStore.tracked(
      options.agentRequests ?? AgentRequestStore.memory(),
      ["insert", "save"],
      changed,
    ),
    accessRequests: ChangeStore.tracked(
      options.accessRequests ?? AccessRequestStore.memory(),
      ["insert", "save", "addReader"],
      changed,
    ),
    registry: ChangeStore.tracked(
      options.registry,
      [
        "create",
        "update",
        "remove",
        "publish",
        "promote",
        "deprecate",
        "saveMaintainers",
        "saveChangeRequest",
        "saveLabelGate",
        "setCeiling",
        "setPreferences",
        "setSettings",
      ],
      changed,
    ),
    toolboxes: ChangeStore.tracked(
      options.toolboxes ?? ToolboxStore.memory(),
      [
        "create",
        "save",
        "publish",
        "updateVersion",
        "remove",
        "saveMaintainers",
        "saveChangeRequest",
        "saveApps",
        "saveAppResource",
        "addTest",
        "saveReview",
      ],
      changed,
    ),
    providers: ChangeStore.tracked(
      options.providers ?? ProviderStore.memory(),
      ["create", "update", "remove"],
      changed,
    ),
    secretStore: ChangeStore.tracked(
      options.secretStore ?? SecretStore.memory(),
      ["create", "update", "remove"],
      changed,
    ),
    knowledgeStore: ChangeStore.tracked(
      options.knowledgeStore ?? KnowledgeStore.memory(),
      ["createBase", "updateBase", "removeBase"],
      changed,
    ),
  }
}

export interface RoutingPreview {
  inputs?: Record<string, unknown>
  origin?: Run.Origin
  region?: string
  role?: Auth.Role
}

/** A typed conflict: the field errors to show and the latest stored state to reconcile against. */
export interface Conflict<T> {
  fields: FieldError[]
  current: T | undefined
}
export type Saved =
  { spec: AgentSpecContract.Info } | { errors: FieldError[] } | { conflict: Conflict<AgentSpecContract.Info> }
export type SavedDraft =
  { draft: AgentSpecContract.Draft } | { errors: FieldError[] } | { conflict: Conflict<AgentSpecContract.Draft> }
export type PublishedAgent =
  { version: AgentSpecContract.Version } | { errors: FieldError[] } | { conflict: Conflict<AgentSpecContract.Draft> }
export type PromotedAgent =
  AgentSpecContract.LabelTarget | { errors: FieldError[] } | { conflict: Conflict<AgentSpecContract.LabelTarget> }
export type SavedItem = { item: Registry.Item } | { errors: FieldError[] } | { conflict: Conflict<Registry.Item> }
export type ExportedRegistry = ManifestExport.ExportedRegistry
export type ExportedAgent = ManifestExport.ExportedAgent
/**
 * One registry label move recorded by the builder. `override` is true when an admin bypassed a failed requireTests
 * gate; the override reason is stored in `reason`.
 */
export interface ReleaseAuditEntry {
  time: string
  actor: string
  itemID: string
  action: "promoted" | "rolled_back"
  label: string
  from?: number
  to: number
  reason?: string
  override?: boolean
}
export type SavedToolbox =
  { detail: Toolbox.Detail } | { errors: Toolbox.FieldError[] } | { conflict: Toolbox.Conflict }
export type SavedMarketplace =
  { created: boolean; detail: Toolbox.Detail } | { errors: Toolbox.FieldError[] } | { conflict: Toolbox.Conflict }
/** One tool snapshot added, removed or changed between two discoveries, identified by definition hash. */
export interface ToolDefinitionChange {
  toolName: string
  before: string | null
  after: string | null
}
export interface ToolboxSyncInput {
  /** The MCP source to re-read; optional when the toolbox has one MCP source. */
  sourceID?: string
  expectedDraftVersion?: number
  expectedPublishedVersion?: number | null
}
export interface ToolboxSyncDiff {
  tools: ToolDefinitionChange[]
}
export type SyncedToolbox =
  | { detail: Toolbox.Detail; diff: ToolboxSyncDiff; appFailures?: { toolName: string; reason: string }[] }
  | { errors: Toolbox.FieldError[] }
  | { conflict: Toolbox.Conflict }
export type SavedImport =
  { result: OpenApiContract.Result } | { errors: Toolbox.FieldError[] } | { conflict: Toolbox.Conflict }
export type SavedSync = { result: Api.SyncResult } | { errors: Toolbox.FieldError[] } | { conflict: Toolbox.Conflict }
export type SavedReview =
  { review: ToolboxReview.Record } | { errors: Toolbox.FieldError[] } | { conflict: Toolbox.Conflict }
export type SavedConnection =
  { connection: Connection.Metadata } | { errors: Toolbox.FieldError[] } | { conflict: Conflict<Connection.Metadata> }
export type OAuthStartResult = { authorizationUrl: string } | { errors: Toolbox.FieldError[] }
export type SavedChange =
  | { change: Toolbox.ChangeRequest }
  | { errors: Toolbox.FieldError[] }
  | { conflict: { fields: Toolbox.FieldError[]; current: Toolbox.ChangeRequest } }
export type SavedRegistryChange =
  | { change: Registry.ChangeRequest }
  | { errors: FieldError[] }
  | { conflict: { fields: FieldError[]; current: Registry.ChangeRequest } }
export type SavedAgentChange =
  | { change: AgentSpecContract.ChangeRequest }
  | { errors: FieldError[] }
  | { conflict: { fields: FieldError[]; current: AgentSpecContract.ChangeRequest } }
export type SavedAgentDetail = { detail: AgentSpecContract.Detail } | { errors: FieldError[] }
export type SavedTrigger =
  { trigger: Trigger.Info; secret?: string } | { errors: Trigger.FieldError[] } | { conflict: Conflict<Trigger.Info> }
/** Optional signed-mode proof from the HTTP request: timestamp header, signature header and exact raw JSON body. */
export interface WebhookProof {
  timestamp?: string
  signature?: string
  rawBody?: string
  /** The caller's request identity, required when the trigger is bound. */
  requestID?: string
}

/** Result of an inbound webhook call: the started run, or a typed refusal for the handler to map to HTTP. */
export type WebhookOutcome =
  | { run: Run.Info; replayed?: boolean }
  | {
      error: "not_found" | "bad_request" | "conflict" | "rate_limited"
      message: string
      retryAfterSeconds?: number
    }
export type SavedVersion = { version: Toolbox.VersionDetail } | { errors: Toolbox.FieldError[] }
export type SavedRegistryVersion =
  { version: Registry.Version } | { errors: FieldError[] } | { conflict: Conflict<Registry.Item> }
export type SavedKnowledge = { base: Knowledge.Info } | { errors: FieldError[] }
export type SavedKnowledgeDocument = { document: Knowledge.Document } | { errors: FieldError[] }
/** False when there is no such item; errors when it is in use. */
export type Removed = { errors: FieldError[] } | boolean

/**
 * Who is asking for a run, as the transport authenticated it. The run's origin and user come from here, never from the
 * request.
 */
export type RunCaller =
  | {
      transport: "chat" | "api" | "mcp" | "a2a"
      actor: Auth.Actor
      agentKey?: { id: string; agentID: string }
      /** The app a person signed in to, when it makes the call for them. */
      grant?: { id: string; clientID: string }
      /** Over MCP and A2A, whether this caller can be asked to approve or answer. Stored with the run. */
      canAnswer?: boolean
      /** Over A2A, whether approvals and account connections wait for a person. Stored with the run. */
      asksWait?: boolean
    }
  | { transport: "cron" | "webhook"; triggerID: string; runAs: string }

/** What a caller may choose about a run. */
export type RunRequest = Pick<
  Engine.StartInput,
  "task" | "inputs" | "agentID" | "label" | "version" | "draft" | "expectedDraftRevision" | "sessionID" | "attachments"
> & {
  /** A run for an MCP app's one tool call: it has no task of the agent's to check. Never set from a request body. */
  app?: true
  /** The caller's own identity for this request. Required of, and only read for, a bound integration caller. */
  requestID?: string
  /** What the caller sent, when the task and inputs were rendered from it. */
  payload?: unknown
}

/** An accepted run request: what to hand to `engine.start`, and the agent it was checked against. */
export interface Admission {
  start: Engine.StartInput
  /** Undefined when there is no such agent; the engine then refuses the start. */
  agent?: Agent.Info
}

/** A file as uploaded: its name keeps the extension, which decides how its text is read. */
export interface Upload {
  name: string
  contentType: string
  bytes: Uint8Array<ArrayBuffer>
}

/** The engine wired to agents that are managed here: stored, compiled, and served from a live registry. */
export interface Info extends Host.Info {
  /**
   * The one decision every entry point outside the engine takes before `engine.start`: whether this caller may run
   * this request, checked for rights before anything about the agent is revealed. It only reads, so it also answers
   * "would this run?". A person continues a session they may manage; a trigger only one that its `runAs` user owns.
   * Throws `Access.ForbiddenError`, `Access.SessionNotFoundError`, `Access.NotPublishedError`,
   * `Access.SelectorConflictError`, or the engine's `ConflictError`, `InputError` and `StaleDraftError`.
   */
  admitRun(caller: RunCaller, request: RunRequest): Promise<Admission>
  /** What MCP apps of finished calls may see and do. */
  mcpApps: ReturnType<typeof McpApps.create>
  agents: {
    /**
     * The spec a run that names no version would execute for this actor, under the agent's current name. Undefined
     * when such a run would be refused or cannot compile. Without an actor, unpublished agents are never included.
     */
    runnable(id: string, actor?: Auth.Actor): AgentSpecContract.Info | undefined
    /**
     * What a run of the saved draft would use for this person, chosen by the same rights and selection as `admitRun`.
     * Read only: it starts nothing, asks no model or outside service and returns no secret. Its input is not checked.
     * Throws `Access.ForbiddenError` unless the person maintains the agent, and the engine's `StaleDraftError`.
     */
    preview(
      id: string,
      actor: Auth.Actor,
      expectedDraftRevision?: number,
      routing?: RoutingPreview,
    ): Promise<AgentPreview.Info | undefined>
    get(
      id: string,
      actor?: Auth.Actor,
    ): (AgentSpecContract.Detail & { effective?: AgentContract.Effective; warnings?: FieldError[] }) | undefined
    /** Every stored agent, broken ones included, by name. */
    list(actor?: Auth.Actor, workspaceID?: string): (AgentSpecContract.Detail & { warnings?: FieldError[] })[]
    /** Summaries of the agents the actor maintains that cannot run now: broken, or published and not promoted. */
    unlisted(actor: Auth.Actor): AgentContract.Summary[]
    create(input: AgentSpecContract.Input & AgentRecord.CreateFields, actor?: Auth.Actor): Promise<Saved>
    /** Proposes a spec, tools and test cases from a description, limited to what the actor can use. Saves nothing. */
    suggest(
      input: AgentSuggestionContract.Input,
      actor?: Auth.Actor,
    ): Promise<AgentSuggestionContract.Info | { errors: FieldError[] }>
    /** Saves an agent with no published version. Refuses toolboxes and knowledge bases the actor cannot use. */
    createDraft(input: AgentSpecContract.Input & AgentRecord.CreateFields, actor?: Auth.Actor): Promise<Saved>
    /**
     * Saves a personal agent of the actor, with no published version. Refused unless an admin has switched personal
     * agents on for one of their teams.
     */
    createPersonal(
      input: AgentSpecContract.Input & AgentRecord.CreateFields,
      actor: Auth.Actor,
      /** Saved only to be tried: hidden from lists and not counted against the limit. */
      options?: { trial?: boolean },
    ): Promise<Saved>
    /** The definition of someone's personal agent, for an admin. Recorded in the configuration audit. */
    personalDefinition(
      id: string,
      actor: Auth.Actor,
    ): Promise<{ spec: AgentSpecContract.Info; ownerID: Auth.User["id"] } | undefined>
    /** Undefined when there is no such agent. */
    update(
      id: string,
      input: AgentSpecContract.Input & { revision?: number },
      actor?: Auth.Actor,
    ): Promise<Saved | undefined>
    /**
     * The editable draft with its labels and compile errors. Undefined when there is no such agent. With an actor,
     * only the agent's maintainers and admins may read it.
     */
    draft(id: string, actor?: Auth.Actor): Promise<AgentSpecContract.Draft | undefined>
    /** Saves the draft without publishing a version. Undefined when there is no such agent. */
    saveDraft(id: string, input: AgentSpecContract.SaveDraftInput, actor?: Auth.Actor): Promise<SavedDraft | undefined>
    /**
     * Publishes the draft as an immutable version, snapshotting references as written. Moves `production` when
     * `registry.autoPromote` is on. Undefined when there is no such agent.
     */
    publish(id: string, input: AgentSpecContract.PublishInput, actor?: Auth.Actor): Promise<PublishedAgent | undefined>
    /** Moves a label pointer when every dependent agent version still compiles. Undefined when there is no agent. */
    promote(
      id: string,
      label: string,
      input: AgentSpecContract.PromoteInput,
      actor?: Auth.Actor,
    ): Promise<PromotedAgent | undefined>
    /**
     * Rewrites one registry part ref in an agent to a newer exact version and saves the agent like `update`. Undefined
     * when there is no such agent.
     */
    updatePin(agentID: string, itemID: string, version: number, actor?: Auth.Actor): Promise<Saved | undefined>
    remove(id: string, actor?: Auth.Actor): Promise<Removed>
    /** Published versions of an agent, oldest first. Undefined when there is no such agent. */
    versions(id: string, actor?: Auth.Actor): Promise<AgentSpecContract.VersionSummary[] | undefined>
    /** One published version. Undefined when the agent or version does not exist. */
    version(id: string, version: number, actor?: Auth.Actor): Promise<AgentSpecContract.Version | undefined>
    /**
     * The frozen manifest of a published version. Undefined when there is no such version, or it was published before
     * releases existed.
     */
    release(id: string, version: number): ReleaseContract.Info | undefined
    /** Differences between two published versions. Undefined when the agent or either version does not exist. */
    diff(id: string, from: number, to: number, actor?: Auth.Actor): Promise<Registry.Diff | undefined>
    /**
     * Agent manifest and YAML file for the draft or one published version, with resolved lock pins when requested.
     * Undefined when the agent or version does not exist; errors when a reference cannot be expressed or resolved.
     */
    export(id: string, query?: Manifest.AgentExportQuery, actor?: Auth.Actor): Promise<ExportedAgent>
    /**
     * Create a draft from an agent manifest or update the target draft by name or explicit ID; never publishes.
     * Undefined when an explicit target ID does not exist.
     */
    import(input: unknown, actor?: Auth.Actor): Promise<Saved | undefined>
    /** Static checks for the current agent (refs resolve). Undefined when there is no such agent. Errors block
     * publish; warnings are informational.
     */
    checks(id: string): Registry.Check[] | undefined
    /** Replace an agent's maintainers. Undefined when there is no such agent. */
    maintainers(
      id: string,
      input: AgentSpecContract.MaintainersInput,
      actor: Auth.Actor,
    ): Promise<SavedAgentDetail | undefined>
    /** Change requests against published agent versions. Undefined when there is no such agent. */
    changes(
      id: string,
      query?: AgentSpecContract.ChangeListQuery,
      actor?: Auth.Actor,
    ): Promise<AgentSpecContract.ChangeRequest[] | undefined>
    change(id: string, changeID: string, actor?: Auth.Actor): Promise<AgentSpecContract.ChangeRequest | undefined>
    openChange(
      id: string,
      input: AgentSpecContract.OpenChangeInput,
      actor: Auth.Actor,
    ): Promise<SavedAgentChange | undefined>
    updateChange(
      id: string,
      changeID: string,
      input: AgentSpecContract.UpdateChangeInput,
      actor: Auth.Actor,
    ): Promise<SavedAgentChange | undefined>
    submitChange(
      id: string,
      changeID: string,
      input: AgentSpecContract.ChangeSubmitInput,
      actor: Auth.Actor,
    ): Promise<SavedAgentChange | undefined>
    approveChange(
      id: string,
      changeID: string,
      input: AgentSpecContract.ChangeDecideInput,
      actor: Auth.Actor,
    ): Promise<SavedAgentChange | undefined>
    rejectChange(
      id: string,
      changeID: string,
      input: AgentSpecContract.ChangeDecideInput,
      actor: Auth.Actor,
    ): Promise<SavedAgentChange | undefined>
    rebaseChange(
      id: string,
      changeID: string,
      input: AgentSpecContract.ChangeRebaseInput,
      actor: Auth.Actor,
    ): Promise<SavedAgentChange | undefined>
  }
  /** Studio-managed model providers: endpoints and write-only API keys. */
  /** Processing locations: apps ask before a call of theirs carries company data. */
  processing: Processing.Service
  /** The platform sensitive data policy, for files an app takes in. */
  sensitiveData: Pick<SensitiveData.Service, "file">
  providers: {
    list(): Provider.Detail[]
    get(id: string): Provider.Detail | undefined
    create(
      input: Provider.CreateInput,
      actor?: Auth.Actor,
    ): Promise<
      { provider: Provider.Detail } | { errors: Provider.FieldError[] } | { conflict: Conflict<Provider.Detail> }
    >
    /** Undefined when there is no such provider. */
    update(
      id: string,
      input: Provider.Input & { apiKey?: string; revision?: number },
      actor?: Auth.Actor,
    ): Promise<
      | { provider: Provider.Detail }
      | { errors: Provider.FieldError[] }
      | { conflict: Conflict<Provider.Detail> }
      | undefined
    >
    /** False when there is no such provider; errors when an agent uses it. */
    remove(id: string, actor?: Auth.Actor): Promise<boolean | { errors: Provider.FieldError[] }>
  }
  /** A person's own agents, as they make and schedule them without Studio. */
  myAgents: PersonalStudio.Service
  /** The trigger operations of a personal agent's owner, who needs no automation rights. */
  personalTriggers: Pick<Info["triggers"], "list" | "create" | "update" | "remove" | "rotateSecret">
  /** Cron and webhook triggers that start runs for an agent. */
  triggers: {
    list(agentID: string, actor?: Auth.Actor): Promise<Trigger.Info[]>
    create(agentID: string, input: Trigger.CreateInput, actor: Auth.Actor): Promise<SavedTrigger>
    /** Undefined when there is no such trigger on that agent. */
    update(
      agentID: string,
      triggerID: string,
      input: Trigger.UpdateInput,
      actor: Auth.Actor,
    ): Promise<SavedTrigger | undefined>
    /** False when there is no such trigger on that agent. */
    remove(agentID: string, triggerID: string, actor: Auth.Actor): Promise<boolean>
    /** Issues a fresh webhook secret, returned once. Undefined when there is no such webhook trigger. */
    rotateSecret(agentID: string, triggerID: string, actor: Auth.Actor): Promise<SavedTrigger | undefined>
    /** Claims every due cron trigger by compare-and-swap and starts its run, using `now` as the clock. */
    runDue(now?: Date | string): Promise<{ started: string[]; failed: { triggerID: string; message: string }[] }>
    /** Verifies secret (and signature when required), limits the trigger, renders the body and starts the run. */
    webhook(triggerID: string, secret: string, body: unknown, proof?: WebhookProof): Promise<WebhookOutcome>
  }
  /** Agent-scoped API keys: hashed at rest, revocable, and only able to start and read runs of their agent. */
  /** Bindings that limit an agent key or trigger to one published version and its own runs. None by default. */
  integrations: {
    list(agentID: string, actor?: Auth.Actor): Promise<Integration.Binding[]>
    create(
      agentID: string,
      input: Integration.BindingInput,
      actor: Auth.Actor,
    ): Promise<{ binding: Integration.Binding } | { errors: FieldError[] }>
    revoke(agentID: string, bindingID: string, actor: Auth.Actor): Promise<Integration.Binding | undefined>
    /**
     * The binding that governs a caller, after checking it is live and allows the operation. Undefined for a caller
     * that was never bound; otherwise throws `Access.ForbiddenError`.
     */
    authorize(caller: Integration.Caller, operation: Integration.Operation): Promise<Integration.Binding | undefined>
    /**
     * Admits and starts a run. A bound caller's request ID is stored with its run, so the same request answers with
     * the same run. Throws what `admitRun` does, and `Integrations.RequestConflictError`.
     */
    start(caller: RunCaller, request: RunRequest, traceLink?: Run.TraceLink): Promise<Integrations.Started>
    project(run: Run.Info, binding: Integration.Binding): Promise<Run.Info>
    /** Undefined when this caller has no run under that request ID. */
    status(caller: Integration.Caller, requestID: string): Promise<Integration.Status | undefined>
  }
  agentKeys: {
    list(agentID: string, actor?: Auth.Actor): Promise<Trigger.Key[]>
    create(
      agentID: string,
      input: Trigger.KeyCreateInput,
      actor: Auth.Actor,
    ): Promise<{ key: string; info: Trigger.Key } | { errors: Trigger.FieldError[] }>
    /** Undefined when there is no such key on that agent. */
    revoke(agentID: string, keyID: string, actor: Auth.Actor): Promise<Trigger.Key | undefined>
    /** Resolves a live, unexpired key's plaintext token to its agent and run-as user. */
    authenticate(token: string): Promise<{ keyID: string; agentID: string; userID: string } | undefined>
    /** The run-as user of an agent's key while it would still authenticate, for work done on its behalf later. */
    runAs(agentID: string, keyID: string): Promise<string | undefined>
  }
  /**
   * Release gates: the optional per-agent policy, stored comparisons of a candidate with what a label points to, and
   * the history of label movements. `agents.promote` is where the policy is enforced. Undefined when no such agent.
   */
  agentReleases: {
    policy(agentID: string, actor?: Auth.Actor): Promise<AgentRelease.PolicyInfo | undefined>
    /** Admins only. Undefined `policy` removes it. */
    setPolicy(
      agentID: string,
      policy: AgentRelease.Policy | undefined,
      actor?: Auth.Actor,
    ): Promise<AgentRelease.PolicyInfo | { errors: FieldError[] } | undefined>
    /** Runs every saved case on the baseline and the candidate and stores the report. Moves nothing. */
    compare(
      agentID: string,
      input: AgentRelease.CompareInput,
      actor?: Auth.Actor,
    ): Promise<AgentRelease.Report | { errors: FieldError[] } | undefined>
    /** Newest first. */
    reports(agentID: string, actor?: Auth.Actor): Promise<AgentRelease.Report[] | undefined>
    /** Oldest first. */
    history(agentID: string, actor?: Auth.Actor): Promise<AgentRelease.Movement[] | undefined>
  }
  /**
   * Saved agent test cases: compile a draft or versioned candidate with part overrides, run the case, evaluate
   * assertions over events. Never publishes or moves labels. Results redact known secret values.
   */
  /** Internal templates, listed by department, that new drafts are copied from. */
  agentTemplates: {
    /** For whoever may create an agent. Names no toolbox. */
    list(actor?: Auth.Actor): Promise<AgentTemplate.Info[]>
    /** Saves an agent's draft as a template. Admins only. Undefined when there is no such agent. */
    create(
      input: AgentTemplate.CreateInput,
      actor?: Auth.Actor,
    ): Promise<{ template: AgentTemplate.Info } | { errors: AgentSpecContract.FieldError[] } | undefined>
    remove(id: string, actor?: Auth.Actor): Promise<boolean>
    /** A new draft agent from the template. Undefined when there is no such template. */
    draft(id: string, input: AgentTemplate.DraftInput, actor?: Auth.Actor): Promise<Saved | undefined>
  }
  agentTests: {
    /** A run's question and answer as they could be shared, cleaned. The caller checks the run is the person's own. */
    previewExample(agentID: string, input: SharedExample.Preview): Promise<SharedExample.Preview | undefined>
    /** Stores the text a person agreed to share, cleaned again. It holds no run, session or user. */
    shareExample(
      agentID: string,
      input: SharedExample.ShareInput,
      rating: SharedExample.Preview["rating"],
    ): Promise<SharedExample.Info | undefined>
    /** Shared examples with their draft cases, for whoever may change the agent. */
    examples(agentID: string, actor?: Auth.Actor): Promise<SharedExample.Draft[] | undefined>
    removeExample(agentID: string, exampleID: string, actor?: Auth.Actor): Promise<boolean>
    /** Undefined when there is no such agent. */
    /** Draft cases from the agent's prompt and the knowledge the actor's runs could read. Saves nothing. */
    generate(
      agentID: string,
      input: AgentTest.GenerateInput,
      actor?: Auth.Actor,
    ): Promise<AgentTest.Drafts | { errors: FieldError[] } | undefined>
    list(agentID: string, actor?: Auth.Actor): Promise<AgentTest.Case[] | undefined>
    get(agentID: string, caseID: string, actor?: Auth.Actor): Promise<AgentTest.Case | undefined>
    create(
      agentID: string,
      input: AgentTest.CaseInput,
      actor?: Auth.Actor,
    ): Promise<AgentTest.Case | { errors: FieldError[] } | undefined>
    /** Undefined when there is no such case on that agent. */
    update(
      agentID: string,
      caseID: string,
      input: AgentTest.CaseInput,
      actor?: Auth.Actor,
    ): Promise<AgentTest.Case | { errors: FieldError[] } | undefined>
    /** False when there is no such case on that agent. */
    remove(agentID: string, caseID: string, actor?: Auth.Actor): Promise<boolean>
    /**
     * Runs one saved case against a candidate resolution. Undefined when the agent or case is missing. Cases run
     * one at a time on this builder. `overrides` and `model` default when omitted (scripted model, no part pins).
     */
    run(
      agentID: string,
      input: {
        caseID: string
        candidate: {
          agent: { version: number } | { draft: true }
          overrides?: AgentTest.PartOverride[]
        }
        model?: AgentTest.Model
      },
      actor?: Auth.Actor,
    ): Promise<AgentTest.Run | { errors: FieldError[] } | undefined>
    /** Newest first. Undefined when there is no such agent or case. */
    runs(agentID: string, caseID: string, actor?: Auth.Actor): Promise<AgentTest.Run[] | undefined>
    getRun(agentID: string, runID: string, actor?: Auth.Actor): Promise<AgentTest.Run | undefined>
  }
  /** Agent Plugins packages imported as skill and MCP server drafts, and exported from published ones. */
  plugins: PluginImport.Info & PluginExport.Info
  /** Parts agents reuse: policies, guardrails, skills and prompt blocks. */
  registry: {
    list(query?: Registry.ListQuery, actor?: Auth.Actor): Registry.Summary[]
    get(id: string, actor?: Auth.Actor): Registry.Item | undefined
    create(input: Registry.Input, actor?: Auth.Actor): Promise<SavedItem>
    /** Undefined when there is no such item. */
    update(
      id: string,
      input: Registry.Input & { revision?: number },
      actor?: Auth.Actor,
    ): Promise<SavedItem | undefined>
    /** Published versions, oldest first. Undefined when there is no such item. */
    versions(id: string): Promise<Registry.VersionSummary[] | undefined>
    /** One published version. Undefined when the item or version does not exist. */
    version(id: string, version: number): Promise<Registry.Version | undefined>
    /** Differences between two published versions. Undefined when the item or either version does not exist. */
    diff(id: string, from: number, to: number): Promise<Registry.Diff | undefined>
    /**
     * Publishes the current draft as the next immutable version and moves `latest`. With `registry.autoPromote` on,
     * `production` moves to it too. Undefined when there is no such item.
     */
    publish(id: string, input?: Registry.PublishInput, actor?: Auth.Actor): Promise<SavedRegistryVersion | undefined>
    /** Marks a published version deprecated; it stays readable. Undefined when the item or version does not exist. */
    deprecate(
      id: string,
      version: number,
      input?: Registry.DeprecateInput,
      actor?: Auth.Actor,
    ): Promise<SavedRegistryVersion | undefined>
    /**
     * Manifest and encoded file for the current draft or one published version of a skill, prompt or policy.
     * Undefined when the item or version does not exist; errors for invalid content.
     */
    export(id: string, query?: Manifest.RegistryExportQuery): Promise<ExportedRegistry>
    /**
     * Create a draft from a skill, prompt or policy manifest or update the target draft by name or explicit ID;
     * never publishes. Undefined when an explicit target ID does not exist.
     */
    import(input: unknown, actor?: Auth.Actor): Promise<SavedItem | undefined>
    /** Static checks for a skill, prompt, policy or guardrail. Undefined when there is no such item. Errors block
     * publish; warnings are informational. Labels pointing at a deprecated version are reported when present.
     */
    checks(id: string): Registry.Check[] | undefined
    /**
     * Move a label to a published version. When the label gate has `requireTests`, every test case of agents that
     * follow the item must pass for the candidate, unless an admin supplies `override.reason` (recorded on the release
     * audit). `latest` is reserved. Undefined when there is no such item.
     */
    promote(id: string, label: string, input: Registry.PromoteInput, actor?: Auth.Actor): Promise<SavedItem | undefined>
    /** Read the promotion gate for one label. Defaults to `{ requireTests: false }`. Undefined when no such item. */
    getLabelGate(id: string, label: string): Promise<Registry.LabelGate | undefined>
    /** Set whether promote requires follower agent test cases to pass. Undefined when no such item. */
    labelGate(
      id: string,
      label: string,
      input: Registry.LabelGate,
      actor?: Auth.Actor,
    ): Promise<Registry.LabelGate | { errors: FieldError[] } | undefined>
    /** Release audit rows for label moves on this item, oldest first. Undefined when no such item. */
    releases(id: string): Promise<Audit.RegistryRelease[] | undefined>
    remove(id: string, actor?: Auth.Actor): Promise<Removed>
    /** Undefined when there is no such item. */
    usage(id: string): Registry.Usage | undefined
    /** Evaluates a saved guardrail against sample content. Undefined when there is no such guardrail item. */
    testGuardrail(
      id: string,
      input: { content: string; stage?: Guard.Stage },
    ): Promise<{ action: Guard.Outcome["action"]; content: string; findings: Guard.Finding[] } | undefined>
    categories(actor?: Auth.Actor, workspaceID?: string): Registry.CategoryCount[]
    /** Attaches a file to a skill. Undefined when there is no such skill. */
    upload(
      id: string,
      upload: Upload,
      actor?: Auth.Actor,
    ): Promise<
      { file: Registry.SkillFile } | { errors: FieldError[] } | { conflict: Conflict<Registry.Item> } | undefined
    >
    /** The original file. Undefined when the skill or file does not exist. */
    download(id: string, fileID: string): Promise<{ file: Registry.SkillFile; blob: Blob } | undefined>
    /** The text the model reads. Undefined when the skill or file does not exist. */
    fileText(id: string, fileID: string): Promise<string | undefined>
    /** False when the skill or file does not exist. */
    removeFile(id: string, fileID: string, actor?: Auth.Actor): Promise<boolean | { conflict: Conflict<Registry.Item> }>
    /** Replace an item's maintainers. Undefined when there is no such item. */
    maintainers(id: string, input: Registry.MaintainersInput, actor: Auth.Actor): Promise<SavedItem | undefined>
    /** Change requests against published item versions. Undefined when there is no such item. */
    changes(id: string, query?: Registry.ChangeListQuery, actor?: Auth.Actor): Registry.ChangeRequest[] | undefined
    change(id: string, changeID: string, actor?: Auth.Actor): Registry.ChangeRequest | undefined
    openChange(id: string, input: Registry.OpenChangeInput, actor: Auth.Actor): Promise<SavedRegistryChange | undefined>
    updateChange(
      id: string,
      changeID: string,
      input: Registry.UpdateChangeInput,
      actor: Auth.Actor,
    ): Promise<SavedRegistryChange | undefined>
    submitChange(
      id: string,
      changeID: string,
      input: Registry.ChangeSubmitInput,
      actor: Auth.Actor,
    ): Promise<SavedRegistryChange | undefined>
    approveChange(
      id: string,
      changeID: string,
      input: Registry.ChangeDecideInput,
      actor: Auth.Actor,
    ): Promise<SavedRegistryChange | undefined>
    rejectChange(
      id: string,
      changeID: string,
      input: Registry.ChangeDecideInput,
      actor: Auth.Actor,
    ): Promise<SavedRegistryChange | undefined>
    rebaseChange(
      id: string,
      changeID: string,
      input: Registry.ChangeRebaseInput,
      actor: Auth.Actor,
    ): Promise<SavedRegistryChange | undefined>
  }
  governance: {
    /** Shared agent and toolbox versions that enforcing separation of duties would stop. Admins only. */
    releases(actor: Auth.Actor): Promise<ReleaseApprovalContract.Observation>
    observe(actor: Auth.Actor): Promise<AgentRecord.TierReport[]>
  }
  ceiling: {
    get(): Registry.CeilingDetail
    set(
      input: Registry.Ceiling & { revision?: number },
      actor?: Auth.Actor,
    ): Promise<Registry.CeilingDetail | { errors: FieldError[] } | { conflict: Conflict<Registry.CeilingDetail> }>
  }
  /** Chat preferences stored on the server, so every browser sees the same pins. */
  preferences: {
    get(actor?: Auth.Actor, workspaceID?: string): Promise<Preferences.Detail>
    update(
      input: {
        pinnedAgentIDs?: string[]
        revision?: number
      },
      actor?: Auth.Actor,
      workspaceID?: string,
    ): Promise<Preferences.Detail | { conflict: Conflict<Preferences.Detail> }>
  }
  /** Persisted platform behavior settings, managed through the admin settings API. */
  settings: {
    get(): Settings.Detail
    update(
      input: Settings.Info & { revision?: number },
      actor?: Auth.Actor,
    ): Promise<Settings.Detail | { errors: FieldError[] } | { conflict: Conflict<Settings.Detail> }>
    /** Synchronous live view for tool factories and run/tool consumers; updates apply without restart. */
    current(): Settings.Info
  }
  /** The guarded memory store, for background writers such as extraction. */
  memoryStore: MemoryStore.Store
  /** Own long-term memories across the user's user and user-agent namespaces. */
  memory: {
    listOwned(userID: string, options?: Memory.ListQuery): Promise<Memory.Info[]>
    /** One of this user's memories, whatever its status. */
    getOwned(userID: string, memoryID: string): Promise<Memory.Info | undefined>
    /** Approves one pending entry in an owned namespace; undefined when it is missing or not pending. */
    approveOwned(userID: string, memoryID: string, input?: Memory.ApproveQuery): Promise<Memory.Info | undefined>
    /** Edits one owned entry's text or kind or pins it; undefined when it is not owned. */
    updateOwned(userID: string, memoryID: string, input: Memory.OwnUpdateInput): Promise<Memory.Info | undefined>
    /** Every stored revision of one owned entry; undefined when it is not owned. */
    versionsOwned(userID: string, memoryID: string): Promise<Memory.Info[] | undefined>
    /** Soft-forgets one owned entry, keeping its history; false when missing or already invalid. */
    forgetOwned(userID: string, memoryID: string): Promise<boolean>
    /** Permanently deletes one owned entry and its revisions; false when missing. */
    purgeOwned(userID: string, memoryID: string): Promise<boolean>
    /** Hard-deletes one owned entry; kept for discarding pending memories. */
    removeOwned(userID: string, memoryID: string): Promise<boolean>
    /** Every owned entry with its stored revisions for export. */
    exportOwned(userID: string): Promise<Memory.Export>
    /** Resolves once queued memory embedding is done. */
    settled(): Promise<void>
    /** Per-user opt-out preference. */
    preferences(userID: string): Promise<Memory.Preferences>
    updatePreferences(userID: string, input: Memory.PreferencesInput): Promise<Memory.Preferences>
    /** Hard-deletes every entry and revision in namespaces owned by this user, for account deletion. */
    purgeUser(userID: string): Promise<number>
    /** Deletes every memory of a user who is staying; their opt-out is kept. */
    purgeAllOwned(userID: string): Promise<number>
    /** Shared memory at `agent:<id>`, readable and writable only by the agent's maintainers. */
    listShared(agentID: string, actor: Auth.Actor): Promise<Memory.Info[]>
    /** Shared and personal memory counts for this agent without private memory text. */
    statsShared(agentID: string, actor: Auth.Actor): Promise<Memory.Stats>
    /** Seeds shared memory or promotes a personal entry; undefined when the promoted entry is missing or not personal. */
    createShared(agentID: string, input: Memory.SharedCreateInput, actor: Auth.Actor): Promise<Memory.Info | undefined>
    /** Edits or reviews one shared entry; undefined when it is missing from this agent's shared namespace. */
    updateShared(
      agentID: string,
      memoryID: string,
      input: Memory.SharedUpdateInput,
      actor: Auth.Actor,
    ): Promise<Memory.Info | undefined>
    removeShared(agentID: string, memoryID: string, actor: Auth.Actor): Promise<boolean>
  }
  /** Knowledge bases with ingested documents, hybrid search and agent tools. */
  knowledge: {
    /** With an actor, only bases that actor may read; without one, every base. */
    list(actor?: Auth.Actor): Promise<Knowledge.Info[]>
    get(id: string, actor?: Auth.Actor): Promise<Knowledge.Info | undefined>
    create(input: Knowledge.Input, actor: Auth.Actor): Promise<SavedKnowledge>
    update(id: string, input: Knowledge.Input, actor: Auth.Actor): Promise<SavedKnowledge | undefined>
    remove(id: string, actor: Auth.Actor): Promise<Removed>
    documents(id: string, actor?: Auth.Actor): Promise<Knowledge.Document[] | undefined>
    /** Extracts, chunks and indexes an uploaded document. Undefined when the base is missing. */
    upload(id: string, upload: Upload, actor: Auth.Actor): Promise<SavedKnowledgeDocument | undefined>
    /**
     * Copies a ready artifact the actor can read into a knowledge base as a new document, extracted and indexed like an
     * upload. Undefined when the base is missing or the artifact is missing or not readable.
     */
    promote(id: string, input: Knowledge.PromoteInput, actor: Auth.Actor): Promise<SavedKnowledgeDocument | undefined>
    download(
      id: string,
      documentID: string,
      actor?: Auth.Actor,
    ): Promise<{ document: Knowledge.Document; blob: Blob } | undefined>
    documentText(id: string, documentID: string, actor?: Auth.Actor): Promise<string | undefined>
    removeDocument(id: string, documentID: string, actor: Auth.Actor): Promise<boolean>
    /** Hybrid or keyword search over the readable bases, optionally one base. */
    search(query: Knowledge.SearchQuery, actor?: Auth.Actor): Promise<Knowledge.Hit[]>
    /** What a run of this actor would retrieve from these bases. */
    preview(query: Knowledge.PreviewQuery, actor: Auth.Actor): Promise<Knowledge.Preview>
    /** What can be ranked in a base the actor can read. */
    index(id: string, actor: Auth.Actor): Promise<Knowledge.IndexStatus | undefined>
    /**
     * Owner or admin: queues the vectors of one document again after indexing failed or never ran. Undefined when the
     * base or document does not exist.
     */
    retryIndexing(id: string, documentID: string, actor: Auth.Actor): Promise<SavedKnowledgeDocument | undefined>
    /** Resolves once no background indexing is queued or running in this process. */
    settled(): Promise<void>
    /**
     * Stored citations as this actor may see them now: evidence they can no longer read, or that is gone, comes back
     * as an `unavailable` marker.
     */
    resolveCitations(citations: readonly Knowledge.Citation[], actor: Auth.Actor): Promise<Knowledge.Citation[]>
    /** Embeds chunks missing vectors for the configured embedding model; owner or admin only. */
    reindex(
      id: string,
      actor: Auth.Actor,
    ): Promise<{ result: Knowledge.ReindexResult } | { errors: FieldError[] } | undefined>
  }
  /** Per-user write-only secrets. Values are sealed before storage and never returned. */
  secrets: {
    list(ownerID: string): Promise<Secret.Metadata[]>
    put(
      ownerID: string,
      name: string,
      value: string,
      revision?: number,
      actor?: Auth.Actor,
    ): Promise<{ secret: Secret.Metadata } | { errors: Toolbox.FieldError[] } | { conflict: Conflict<Secret.Metadata> }>
    remove(ownerID: string, name: string, actor?: Auth.Actor): Promise<boolean>
    /** Reads secrets, provider keys and connections from storage again, after they were re-wrapped. */
    reload(): Promise<void>
    /** Secrets the platform itself uses by name: signing secrets of webhooks and credentials of HTTP guardrails. */
    platformRefs(): { name: string; usedBy: string }[]
    /** Shared connections and published toolboxes that read one user's stored secrets. */
    ownerUses(ownerID: string): Promise<string[]>
    /** Deletes every secret and personal connection of one user, and what this process still holds of them. */
    purgeOwner(ownerID: string, actor?: Auth.Actor): Promise<void>
  }
  /** Personal and shared auth connections, OAuth authorization-code attempts and org client registrations. */
  connections: {
    list(actor: Auth.Actor): Promise<Connection.Metadata[]>
    /** Undefined when there is no such connection or the actor may not see it. */
    get(id: string, actor: Auth.Actor): Promise<Connection.Metadata | undefined>
    create(input: Connection.CreateInput, actor: Auth.Actor): Promise<SavedConnection>
    /** Undefined when there is no such connection or the actor may not change it. */
    update(id: string, input: Connection.UpdateInput, actor: Auth.Actor): Promise<SavedConnection | undefined>
    remove(id: string, actor: Auth.Actor): Promise<boolean>
    oauthStart(input: Connection.OAuthStartInput, actor: Auth.Actor): Promise<OAuthStartResult>
    /** Consumes one pending attempt atomically; never trusts a user or connection ID from the query. */
    oauthCallback(query: Connection.OAuthCallbackQuery): Promise<{ ok: boolean; connection?: Connection.Metadata }>
    /** Disable the connections of a shut down agent's principal. A suspension needs no write. */
    disablePrincipal(principalID: string): Promise<void>
  }
  /** Curated marketplace connectors and guided custom connection drafts. Adding copies a toolbox; it never publishes. */
  marketplace: {
    list(): Marketplace.Entry[]
    get(id: string): Marketplace.Entry | undefined
    add(id: string, actor: Auth.Actor): Promise<SavedMarketplace | undefined>
    custom(input: Marketplace.CustomInput, actor: Auth.Actor): Promise<SavedMarketplace>
  }
  /** Versioned toolboxes: drafts edited here, published versions immutable, agents pin published versions. */
  toolboxes: {
    /** With an actor, hides private toolboxes they do not maintain. */
    list(actor?: Auth.Actor): Toolbox.Summary[]
    get(id: string, actor?: Auth.Actor): Toolbox.Detail | undefined
    create(input: Toolbox.Input, actor: Auth.Actor): Promise<SavedToolbox>
    update(id: string, input: Toolbox.UpdateInput, actor: Auth.Actor): Promise<SavedToolbox | undefined>
    /** Copies a visible version into a new private draft toolbox; the actor becomes its maintainer. */
    fork(id: string, input: Toolbox.ForkInput, actor: Auth.Actor): Promise<SavedToolbox | undefined>
    /** Replaces a toolbox's maintainers and visibility. */
    maintainers(id: string, input: Toolbox.MaintainersInput, actor: Auth.Actor): Promise<SavedToolbox | undefined>
    /** An admin's opt-in to MCP apps and the hosts they may reach. Takes effect at once when turned off. */
    setApps(id: string, input: McpApp.Settings, actor: Auth.Actor): Promise<SavedToolbox | undefined>
    /** What may be framed now: undefined unless apps are on for the toolbox and a version pinned this HTML. */
    app(
      id: string,
      hash: string,
    ): Promise<{ name: string; html: string; declared: McpApp.Declared; hosts: string[] } | undefined>
    /** The stored HTML, for someone who may read the toolbox to review it. */
    appResource(id: string, hash: string, actor: Auth.Actor): Promise<{ html: string } | undefined>
    remove(id: string, actor: Auth.Actor): Promise<Removed>
    validate(id: string): Toolbox.Validation | undefined
    test(
      id: string,
      input: Toolbox.TestInput,
      actor: Auth.Actor,
    ): Promise<Toolbox.TestResult | { errors: Toolbox.FieldError[] } | undefined>
    /** Connects to the saved MCP source without changing the draft and lists its discovered tools. */
    testSource(
      id: string,
      input: Toolbox.SourceTestInput,
      actor: Auth.Actor,
    ): Promise<Toolbox.SourceTestResult | { errors: Toolbox.FieldError[] } | undefined>
    publish(id: string, input: Toolbox.PublishInput, actor: Auth.Actor): Promise<SavedToolbox | undefined>
    versions(id: string, actor?: Auth.Actor): Toolbox.VersionSummary[] | undefined
    version(id: string, version: number, actor?: Auth.Actor): Toolbox.VersionDetail | undefined
    reviews(id: string, actor?: Auth.Actor): ToolboxReview.Record[] | undefined
    rollback(id: string, input: Toolbox.RollbackInput, actor: Auth.Actor): Promise<SavedToolbox | undefined>
    deprecate(id: string, version: number, actor: Auth.Actor): Promise<SavedVersion | undefined>
    yank(id: string, version: number, actor: Auth.Actor): Promise<SavedVersion | undefined>
    undeprecate(id: string, version: number, actor: Auth.Actor): Promise<SavedVersion | undefined>
    import(id: string, input: OpenApiContract.Input, actor: Auth.Actor): Promise<SavedImport | undefined>
    /** Re-reads an MCP source into a new draft and returns the tool-definition diff against the published version. */
    sync(id: string, sourceID: string, actor: Auth.Actor): Promise<SyncedToolbox | undefined>
    sync(id: string, input: ToolboxSyncInput, actor: Auth.Actor): Promise<SyncedToolbox | undefined>
    sync(id: string, sourceID: string, input: ToolboxSyncInput, actor: Auth.Actor): Promise<SyncedToolbox | undefined>
    /** Re-reads a new document into one openapi source and returns the saved draft plus the operation diff. */
    syncSource(id: string, sourceID: string, input: Api.SyncInput, actor: Auth.Actor): Promise<SavedSync | undefined>
    submit(id: string, input: ToolboxReview.SubmitInput, actor: Auth.Actor): Promise<SavedReview | undefined>
    approve(
      id: string,
      reviewID: string,
      input: ToolboxReview.DecideInput,
      actor: Auth.Actor,
    ): Promise<SavedToolbox | undefined>
    reject(
      id: string,
      reviewID: string,
      input: ToolboxReview.DecideInput,
      actor: Auth.Actor,
    ): Promise<SavedReview | undefined>
    reviewQueue(query: ToolboxReview.ListQuery, actor: Auth.Actor): Promise<ToolboxReview.Record[]>
    /** Change requests against published versions; with an actor, hidden when the toolbox is not readable. */
    changes(id: string, query?: ToolboxReview.ChangeListQuery, actor?: Auth.Actor): Toolbox.ChangeRequest[] | undefined
    change(id: string, changeID: string, actor?: Auth.Actor): Toolbox.ChangeRequest | undefined
    openChange(id: string, input: Toolbox.OpenChangeInput, actor: Auth.Actor): Promise<SavedChange | undefined>
    updateChange(
      id: string,
      changeID: string,
      input: Toolbox.UpdateChangeInput,
      actor: Auth.Actor,
    ): Promise<SavedChange | undefined>
    submitChange(
      id: string,
      changeID: string,
      input: ToolboxReview.ChangeSubmitInput,
      actor: Auth.Actor,
    ): Promise<SavedChange | undefined>
    approveChange(
      id: string,
      changeID: string,
      input: ToolboxReview.ChangeDecideInput,
      actor: Auth.Actor,
    ): Promise<SavedChange | undefined>
    rejectChange(
      id: string,
      changeID: string,
      input: ToolboxReview.ChangeDecideInput,
      actor: Auth.Actor,
    ): Promise<SavedChange | undefined>
    rebaseChange(
      id: string,
      changeID: string,
      input: ToolboxReview.ChangeRebaseInput,
      actor: Auth.Actor,
    ): Promise<SavedChange | undefined>
    /** Runs validation, lint and saved test cases for a change request revision. */
    runChecks(
      id: string,
      changeID: string,
      input: Toolbox.CheckInput,
      actor: Auth.Actor,
    ): Promise<Toolbox.Check[] | { errors: Toolbox.FieldError[] } | undefined>
  }
  approvals: {
    list(query: Approval.ListQuery, actor: Auth.Actor): Approval.Item[]
    get(id: string, actor: Auth.Actor): Approval.Item | undefined
    approve(id: string, input: Approval.DecideInput, actor: Auth.Actor): Promise<Approvals.Decided | undefined>
    reject(id: string, input: Approval.DecideInput, actor: Auth.Actor): Promise<Approvals.Decided | undefined>
  }
  workspaces: Workspaces.Service
  /** The agent a session or run without one would use. */
  defaultAgentID(): string | undefined
  /** What each finished run did, kept after its chat is deleted. */
  runFacts: Pick<ReturnType<typeof RunFacts.create>, "list" | "backfill">
  /** The retention policy, legal holds, deletion and the memory rule. */
  retention: RetentionService.Service
  /**
   * One run and what it delegated, explained without its inputs or payloads, as the actor may read it now. Undefined
   * when there is no such run or it is not theirs.
   */
  auditRun(runID: string, actor: Auth.Actor): Promise<RunAuditContract.Info | undefined>
  /** The one stream of audit records: search, pull and push. Apps call `tick` on a timer. */
  auditStream: Pick<AuditStreamView.Service, "read" | "tick" | "collect">
  /** Admin audit export of toolbox calls from stored runs. */
  auditToolboxCalls(query?: Audit.Query): Promise<Audit.Export>
  /** Scores recorded for finished runs, oldest first. */
  scores: {
    listByAgent(agentID: string): Promise<Score.Info[]>
    listByRun(runID: string): Promise<Score.Info[]>
    /**
     * Runs a configured scorer over chosen past runs. The actor must maintain the agent, and only runs the actor may
     * manage are read. Undefined when there is no such agent.
     */
    scoreRuns(
      agentID: string,
      input: Score.RunsInput,
      actor?: Auth.Actor,
    ): Promise<Score.RunsResult | { errors: FieldError[] } | undefined>
    /** Records the owner's thumbs-up/down feedback on a finished run as a user score. Undefined when missing. */
    feedback(runID: string, input: Score.FeedbackInput): Promise<Score.Info | undefined>
    labelsByAgent(agentID: string): Promise<Score.Label[]>
    /** Stores what a person says a scorer's score should have been. Undefined when the run has no such score. */
    label(runID: string, scoreID: string, userID: string, input: Score.LabelInput): Promise<Score.Label | undefined>
    /** Calls `listener` with every new score. Returns an unsubscribe function. */
    subscribe(listener: (score: Score.Info) => void): () => void
  }
  /** Sampled scoring of delivered runs, kept apart from scores. */
  evaluations: Pick<ReturnType<typeof Sampling.create>, "listByRun" | "listByAgent" | "consent" | "setConsent">
  /** Usage totals grouped by user, agent or model. Non-admins see only their own runs. */
  usage(query?: Usage.Query, actor?: Auth.Actor): Promise<Usage.Report>
  /** Spending limits against what was spent this day and month. For admins. */
  spend(actor?: Auth.Actor): Promise<Spend.Report>
  /** Lifecycle audit entries recorded by this builder, oldest first. */
  auditToolboxLifecycle(): AuditReport.LifecycleEntry[]
  /** Admin auth audit export from the append-only auth audit store. */
  auditAuth(query?: Audit.AuthQuery): Promise<Audit.AuthExport>
  /** Admin configuration audit export from the append-only audit store. */
  auditConfig(query?: Audit.ConfigQuery): Promise<Audit.ConfigExport>
  catalogTools(query?: CatalogContract.Query, actor?: Auth.Actor): CatalogContract.Tool[]
  catalogCategories(actor?: Auth.Actor, workspaceID?: string): CatalogContract.CategoryCount[]
  /** Published agents the caller may use, or listed agents they may see, described for the directory. */
  directory(query: string | undefined, actor: Auth.Actor): Promise<AgentDirectory.Card[]>
  accessRequests: {
    request(
      agentID: string,
      input: AccessRequest.CreateInput,
      actor: Auth.Actor,
    ): Promise<AccessRequest.Public | { errors: { path: (string | number)[]; message: string }[] } | undefined>
    mine(actor: Auth.Actor): Promise<AccessRequest.Public[]>
  }
  /** Governance records beside agents. */
  /** Every agent with owner, status, spend and reach, for admins. */
  agentRegistry(actor?: Auth.Actor, channels?: ReadonlySet<string>): Promise<AgentRegistry.Report>
  /**
   * The evidence behind one published version, for its maintainers, admins and approvers. Undefined when there is no
   * such version.
   */
  evidencePack(agentID: string, version: number, actor?: Auth.Actor): Promise<EvidencePack.Info | undefined>
  /** Who may run each agent. */
  /** Per-person pointers to waiting requests and finished runs. */
  inbox: {
    list(actor: Auth.Actor, query: InboxContract.Query): Promise<InboxContract.Page>
    count(actor: Auth.Actor): Promise<InboxContract.Count>
    get(itemID: string, actor: Auth.Actor): Promise<InboxContract.Info | undefined>
    read(itemID: string, actor: Auth.Actor): Promise<InboxContract.Info | undefined>
    /** Puts a spending warning in the inbox of whoever is to be told. Runs and settings changes already ask for it. */
    checkSpend(): Promise<void>
  }
  /** What a team lead sees about the agents that serve their team. */
  teamView: ReturnType<typeof TeamView.create>
  /** The admin's inventory of agents that run elsewhere. Nothing here calls them. */
  externalAgents: ReturnType<typeof ExternalAgents.create>
  grants: {
    mayUse(agentID: string, actor: Auth.Actor | undefined): boolean
    list(agentID: string, actor: Auth.Actor): AgentGrant.Info[] | undefined
    grant(
      agentID: string,
      input: AgentGrant.Input,
      actor: Auth.Actor,
    ): Promise<AgentGrant.Info | { errors: { path: (string | number)[]; message: string }[] } | undefined>
    revoke(agentID: string, grantID: string, actor: Auth.Actor): Promise<true | undefined>
  }
  /** Shared projects: who reads which conversation. */
  projects: Projects.Service
  autonomy: Autonomy.Service["api"]
  /** Forecast and real cost, and the adoption, quality and value of shared agents. */
  portfolio: ReturnType<typeof Portfolio.create>
  /** Who owns which personal agent, and who may make them. */
  personalAgents: PersonalAgents.Service
  /** Sharing a personal agent on the same record. */
  promotions: Sharing.Service["promotions"]
  /** Asking for a new agent with a job description. */
  jobRequests: Sharing.Service["hiring"]
  agentRecords: {
    get(agentID: string, actor?: Auth.Actor): AgentRecord.Info | undefined
    list(actor?: Auth.Actor): AgentRecord.Info[]
    people(actor?: Auth.Actor): Promise<AgentRecord.Person[]>
    prepareCreate(
      fields: AgentRecord.CreateFields,
      actor?: Auth.Actor,
    ): Promise<
      | { fields: { ownerID?: string; backupOwnerID: string | null; purpose: string } }
      | { errors: { path: (string | number)[]; message: string }[] }
    >
    applyCreate(
      agentID: string,
      fields: { ownerID?: string; backupOwnerID: string | null; purpose: string },
    ): Promise<unknown>
    update(
      agentID: string,
      input: AgentRecord.UpdateInput,
      actor: Auth.Actor,
    ): Promise<
      | AgentRecord.Info
      | { errors: { path: (string | number)[]; message: string }[] }
      | {
          conflict: { fields: { path: (string | number)[]; message: string }[]; current: AgentRecord.Info | undefined }
        }
      | undefined
    >
    confirm(
      agentID: string,
      input: AgentRecord.ConfirmInput,
      actor: Auth.Actor,
    ): Promise<
      | AgentRecord.Info
      | { errors: { path: (string | number)[]; message: string }[] }
      | {
          conflict: { fields: { path: (string | number)[]; message: string }[]; current: AgentRecord.Info | undefined }
        }
      | undefined
    >
    pause: AgentRecords.Service["api"]["pause"]
    resume: AgentRecords.Service["api"]["resume"]
    suspend: AgentRecords.Service["api"]["suspend"]
    lift: AgentRecords.Service["api"]["lift"]
    /**
     * Ends an agent for good. Its keys and bindings are revoked, its schedules move to the successor agent or are
     * switched off, open access requests are declined and waiting runs are cancelled. Record, versions and audit stay.
     */
    shutdown(
      agentID: string,
      input: AgentRecord.ShutdownInput,
      actor: Auth.Actor,
    ): ReturnType<AgentRecords.Service["api"]["shutdown"]>
    planHandOver: AgentRecords.Service["api"]["planHandOver"]
    /** Keeps an active owner on every agent; apps call it on a timer. */
    enforceOwners(at?: Date): Promise<void>
    handOver: AgentRecords.Service["api"]["handOver"]
    setTier: AgentRecords.Service["api"]["setTier"]
    setExposure: AgentRecords.Service["api"]["setExposure"]
    refusal: AgentRecords.Service["api"]["refusal"]
    actsAs: AgentRecords.Service["api"]["actsAs"]
  }
  /**
   * Brings memory up to date with what other processes stored; `force` reloads even when no change was recorded. True
   * when it reloaded. Apps call it on a timer.
   */
  sync(options?: { force?: boolean }): Promise<boolean>
  /** Closes live MCP connections and stores. */
  close(): Promise<void>
}

export async function create(config: Config.Resolved, input: Options): Promise<Info> {
  const auditStore = input.audit ?? AuditStore.memory()
  const recordConfig = (
    type: Audit.ConfigType,
    actor: string | null,
    target: string,
    version: number | null,
    hash: string | null,
    contributors?: string[],
    change?: { before: unknown; after: unknown },
  ) =>
    auditStore.appendConfig({
      type,
      actor,
      target,
      version,
      hash,
      ...(contributors ? { contributors } : {}),
      ...(change ? { change } : {}),
    })
  const changes = input.changes ?? ChangeStore.memory()
  /** The newest stored stamp that memory is known to cover. Read before loading, so a later write shows again. */
  let seen = await changes.stamp()
  /** Tells other processes to reload. The write is already committed, so a failure here does not fail it. */
  const changed = async () => {
    const next = await changes.mark().catch((cause: unknown) => {
      console.error("Could not record a definition change; other processes see it at their next full reload.", cause)
    })
    // Only this process wrote since it last looked, and it updates its own memory.
    if (next === seen + 1) seen = next
  }
  const options = trackWrites(input, changed)
  const workspaceRef: { current?: Workspaces.Service } = {}
  const agentMaps = await Definitions.agents(options.agents)
  const { specs, specRevisions, agentMaintainers } = agentMaps
  const known = Definitions.queries(agentMaps)
  const { versionRecordOfAgent, latestVersionOfAgent, usersOf, releaseUsersOf } = known
  const seals = new Map<string, PersonalAgents.Seal>()
  /** Agents made from an approved request, whose tier holds whatever the governance mode. */
  const hired = new Set<string>()
  let sharing: Sharing.Service | undefined
  const personal = PersonalAgents.create({
    seals,
    owners: agentMaps.personalOwners,
    settings: async () => (await options.registry.state()).settings.value,
    refreshTeams: () => workspaces.refresh(),
    inTeam: (teamID, userID) => workspaces.inTeam(teamID, userID),
    teamsOf: (userID) =>
      workspaces.allTeams().flatMap((team) =>
        team.memberIDs.includes(userID) ? [{ id: Id.Team.parse(team.id), name: team.name }] : [],
      ),
  })
  const access = AgentAccess.create({
    maintainers: agentMaintainers,
    personalOwners: agentMaps.personalOwners,
    workspaces: () => workspaces,
    toolbox: (id) => toolboxes.toolboxHeads.get(id),
    canReadToolbox: (head, actor) => toolboxes.canReadHead(head, actor),
    knowledgeBase: (id) => knowledgeRecords.get(id),
  })
  const { requireAgentMaintainer, requireAgentRead, importTarget, foreignReferences } = access
  const { mayUseToolbox, unusableReferences, draftRefusal } = access
  const processing = Processing.create({
    settings: () => state.settings,
    record: (type, target) => recordConfig(type, null, target, null, null),
  })
  const sensitiveData = SensitiveData.create({
    settings: () => state.settings,
    record: (type, target) => recordConfig(type, null, target, null, null),
  })
  const webhooks = ReleaseWebhooks.create({
    options,
    settings: () => state.settings,
    resolveEnv: (name) => envResolver.resolve(name),
    approvedInternalHosts: () => approvedInternalHosts(),
    gate: processing.gate("webhook"),
  })
  const guardrails = AgentGuardrails.create({
    options,
    settings: () => state.settings,
    providerModel: (provider, model, purpose) => providerModel(provider, model, purpose),
    gate: processing.gate("guardrail"),
    redactionValues: () => redactionValues(),
  })
  const registryItems = await RegistryItems.create({
    store: options.registry,
    files: options.files,
    userName: options.userName,
    settings: () => state.settings,
    ceilingID: () => state.ceiling,
    ceiling: () => parts.ceiling(),
    promptMaxChars,
    workspaces: () => workspaces,
    provider: (id) => providerRecords.get(id),
    providerKeyError: (id) => providerKeyErrors.get(id),
    usersOf,
    releaseUsersOf,
    isPersonal: (agentID) => agentMaps.personalOwners.has(agentID),
    compileGuardrail: guardrails.compile,
    redactionValues: () => redactionValues(),
    listCases: (agentID) => agentTestStore.listCases(agentID),
    runCase: (agentID, input) => agentTests.runCase(agentID, input),
    emitWebhook: webhooks.emit,
    requireSecondPerson: (...args) => releaseRule.requireSecondPerson(...args),
    recordConfig,
    serialize,
    refresh: () => agents.refresh(),
    recompileLabelFollowers: (id, label) => agents.recompileLabelFollowers(id, label),
    recompileItemConsumers: (id) => agents.recompileItemConsumers(id),
    importTarget,
  })
  const { items, itemMaintainers, itemHistory, itemVersions, manifestItems } = registryItems
  const { fileOf, resolvedVersionOf } = registryItems

  const configState = await options.registry.state()
  const state: {
    ceiling: string | null
    ceilingRevision: number
    settings: Settings.Info
    settingsRevision: number
  } = {
    ceiling: configState.ceiling.value,
    ceilingRevision: configState.ceiling.revision,
    settings: configState.settings.value,
    settingsRevision: configState.settings.revision,
  }
  // Existing installs keep the schema defaults: governance observes and MCP is served. A fresh install, with no saved
  // settings and no agents, starts enforced and with MCP serving off.
  if (state.settingsRevision === 0 && specs.size === 0) {
    const saved = await options.registry.setSettings(
      {
        ...state.settings,
        governance: { mode: input.newInstallMode ?? "enforce" },
        mcpServer: { ...state.settings.mcpServer, enabled: false },
      },
      0,
    )
    state.settings = saved.value
    state.settingsRevision = saved.revision
  }
  let recompile = () => {}
  const factStore = options.runFacts ?? RunFactStore.memory()
  const testSpend = options.testSpend ?? TestSpendStore.memory()
  const autonomy = await Autonomy.create({
    store: options.autonomy!,
    facts: factStore,
    settings: () => state.settings,
    record: (agentID) => agentRecords.api.get(agentID),
    compiled: (agentID) => {
      const found = agents.ungovernedFor(agentID) ?? agents.compiledFor(agentID)
      return (
        found && {
          tools: [...found.agent.tools, ...(found.agent.deferred ?? [])],
          permission: found.agent.permission ?? {},
        }
      )
    },
    graduate: (agentID, actor) => agentRecords.graduate(agentID, actor),
    recordConfig,
    refresh: () => recompile(),
    serialize,
  })
  const agentRecords = await AgentRecords.create({
    probation: autonomy.probation,
    store: options.agentRecords!,
    agents: options.agents,
    ...(input.listAccounts ? { listAccounts: input.listAccounts } : {}),
    requireAgentRead,
    personalOwner: personal.owner,
    names: () => [...specs.values()].map((spec): [string, string] => [spec.id, spec.name]),
    serialize,
    mode: () => state.settings.governance.mode,
    recordConfig,
    refresh: () => recompile(),
    ...(input.createAgentPrincipal ? { createPrincipal: input.createAgentPrincipal } : {}),
  })
  const releaseRule = ReleaseRule.create({
    sealed: personal.sealedVersion,
    mode: () => state.settings.governance.mode,
    isolated: () => state.settings.workspaces.enforce,
    store: options.agents,
    definitions: agentMaps,
    record: (agentID) => agentRecords.api.get(agentID),
    accounts: async () => (await options.listAccounts?.()) ?? [],
    recordConfig,
  })
  const parts = AgentParts.create({
    items,
    itemHistory,
    itemVersions,
    settings: () => state.settings,
    ceilingID: () => state.ceiling,
  })
  const { ceiling } = parts
  const approvedInternalHosts = () => state.settings.egress.approvedInternalHosts
  const isAdminOwner = options.isAdminOwner ?? (() => true)
  const effectiveEnvFallback = (ownerID: string | null, envFallback: boolean) =>
    Secrets.envFallbackAllowed(ownerID, envFallback, isAdminOwner)
  const sessionScoped = new AsyncLocalStorage<{ runID: string }>()
  const runSecrets = new Map<string, string[]>()
  const secretNames = () =>
    UserSecrets.envNames({
      allowEnv: state.settings.registry.allowEnv,
      toolboxVersions,
      toolboxHeads,
      connectionRecords,
      envFallback: effectiveEnvFallback,
    })
  // Holds and the deletion list sit below every store a person or the policy deletes from.
  const retention = RetentionService.create({
    store: options.retention ?? RetentionStore.memory(),
    files: options.files,
    runs: () => recordedRuns,
    memories: () => semanticMemory.store,
    tests: () => rawTestStore,
    scores: () => rawScoreStore,
    agentIDs: async () => (await options.agents.list()).map((agent) => agent.id),
    ...(options.artifacts ? { artifacts: options.artifacts } : {}),
    isPersonal: (agentID) => agentMaps.personalOwners.has(agentID),
    ...(options.activeUser
      ? { accountActive: async (userID: string) => (await options.activeUser?.(userID)) !== undefined }
      : {}),
    legacyFileDays: () => state.settings.artifactRetentionDays,
    record: (type, actor, target) => recordConfig(type, actor, target, null, null),
    changed: () => recompile(),
    ...(options.retentionNow ? { now: options.retentionNow } : {}),
  })
  await retention.refresh()
  // Every write goes through this: the API, the agent's memory tool and background extraction.
  const semanticMemory = MemorySemantic.create({
    store: options.memoryStore ?? MemoryStore.memory(),
    embedder: options.memoryEmbedder,
    embedding: () => state.settings.memory.embedding,
    processing,
    provider: (id) => {
      const record = providerRecords.get(id)
      const apiKey = providerKeys.get(id)
      return record && apiKey !== undefined ? { baseUrl: record.info.baseUrl, apiKey } : undefined
    },
  })
  const memoryStore = MemoryPolicy.guarded(retention.wrapMemories(semanticMemory.store), {
    rule: retention.memoryRule,
    keys: () => state.settings.memory.preferenceKeys,
    guards: () => [
      sensitiveData.guard,
      ...state.settings.guardrails.flatMap((id) => {
        const item = items.get(id)
        return item?.kind === "guardrail" ? [guardrails.compile(item, itemVersions.get(id) ?? 1)] : []
      }),
      ...Guardrail.memoryDefaults(redactionValues),
    ],
  })
  const turnStartedAt = (runID: string) => turnStart(options.runs, runID)
  const extraReaders = {
    knowledge: (_baseID: string, _userID: string) => false,
    toolbox: (_toolboxID: string, _userID: string) => false,
  }
  const knowledge = await KnowledgeBases.create({
    store: options.knowledgeStore,
    files: options.files,
    runs: options.runs,
    artifacts: options.artifacts,
    embedder: options.embedder,
    embedding: () => state.settings.knowledge.embedding,
    context: () => state.settings.knowledge.context,
    reranker: () => state.settings.knowledge.reranker,
    ocr: () => state.settings.knowledge.ocr,
    approvedInternalHosts,
    processing,
    sensitiveData,
    resolveSecret: guardrails.resolveSecret,
    provider: (id) => {
      const record = providerRecords.get(id)
      const apiKey = providerKeys.get(id)
      return record && apiKey !== undefined ? { baseUrl: record.info.baseUrl, apiKey } : undefined
    },
    currentProvider: (id) => currentProvider(id),
    removalBlocked: (id) => {
      const users = [
        ...new Set([
          ...[...specs.values()].filter((spec) => (spec.knowledgeBases ?? []).includes(id)).map(known.masked),
          ...releaseUsersOf(id),
        ]),
      ]
      return users.length ? inUse(["id"], "Used by", users) : undefined
    },
    serialize,
    refresh: () => agents.refresh(),
    zodErrors,
    hidden: (baseID, actor) => workspaceRef.current?.hides("knowledge", baseID, actor) ?? false,
    grantedRead: (baseID, userID) => extraReaders.knowledge(baseID, userID),
    reach: (actor, workspaceID) => workspaceRef.current?.reach("knowledge", actor, workspaceID) ?? (() => true),
    mayPromote: (run, baseID, actor) => {
      const service = workspaceRef.current
      if (!service?.enforced()) return true
      return (
        service.mayReadRun(run, actor) &&
        service.workspaceOf("run", run.id) === service.workspaceOf("knowledge", baseID)
      )
    },
    authorizeCreate: (actor) => void workspaceRef.current?.creationWorkspace(actor),
    authorizeWrite: (baseID, actor) => workspaceRef.current?.requireBuilder("knowledge", baseID, actor),
    placed: async (baseID, actor) => {
      const workspaceID = workspaceRef.current?.targetWorkspace(actor)
      await workspaceRef.current?.place("knowledge", baseID, workspaceID)
    },
  })
  const knowledgeRecords = knowledge.records
  const knowledgeCanRead = knowledge.canRead
  const secretBox = options.secretKeyring ? await SecretBox.create(options.secretKeyring) : undefined
  const rawTestStore = options.agentTests ?? AgentTestStore.memory()
  const agentTestStore = retention.wrapTests(rawTestStore)
  const providers = await Providers.create({
    store: options.providers,
    secretBox,
    maxTokens: () => state.settings.maxTokens,
    retry: () => state.settings.retry,
    profiles: () => state.settings.modelProfiles,
    compactionModel: () => state.settings.compaction.model,
    processing: processing.check,
    specs: () => [...specs.values()].map(known.masked),
    releaseUsersOf,
    guardrails: () => [...items.values()].filter((item): item is Registry.Of<"guardrail"> => item.kind === "guardrail"),
    listCases: (agentID) => agentTestStore.listCases(agentID),
    serialize,
    refresh: () => agents.refresh(),
    resume: () => semanticMemory.resume(),
    recordConfig,
  })
  const {
    records: providerRecords,
    keys: providerKeys,
    keyErrors: providerKeyErrors,
    current: currentProvider,
    refresh: refreshProviders,
    model: providerModel,
    capabilities: resolvedCapabilities,
  } = providers
  const userSecrets = await UserSecrets.create({
    store: options.secretStore,
    secretBox,
    settings: () => state.settings,
    items: () => items.values(),
    sharedConnections: () => connectionStore.list({ scope: "shared" }),
    toolboxHeads: () => toolboxHeads.values(),
    versionsOf: (id) => versionsOf(id),
    usable: (ownerID, name) => secrets.has(ownerID, name, false),
    forgetAttempts: (ownerID) => connections.forgetAttempts(ownerID),
    purgeConnections: async (ownerID, actor) => {
      for (const record of await connectionStore.list({ scope: "personal", ownerID }))
        await connections.deleteConnection(record, actor?.id ?? null)
      await refreshConnections()
    },
    reloaded: async () => {
      await refreshConnections()
      await refreshProviders()
      agents.refresh()
    },
    serialize,
    recordConfig,
  })
  const syncSecret = userSecrets.sync
  const envResolver = options.secrets ?? Secrets.fromEnv(options.env ?? {}, secretNames)
  const secrets = Secrets.scoped(envResolver, userSecrets.values, {
    get(workspaceID, name) {
      return workspaceRef.current?.secretValue(workspaceID, name)
    },
  })
  const redactionValues = () =>
    [
      ...new Set([
        ...secrets.values(),
        ...providerKeys.values(),
        ...guardrails.secrets.values(),
        ...webhooks.secrets.values(),
        ...(workspaceRef.current?.secretValues() ?? []),
      ]),
    ]
      .filter((value) => value.length > 0)
      .toSorted((a, b) => b.length - a.length)
  const connectionStore = options.connections ?? options.connectionStore ?? ConnectionStore.memory()
  const connections = await Connections.create({
    options: { ...options, connections: connectionStore },
    secretBox,
    secrets,
    syncSecret,
    recordConfig,
    effectiveEnvFallback,
    sessionScoped,
    runSecrets,
    approvedInternalHosts,
    activeHead: (id) => toolboxes.activeHead(id),
    publishedOf: (head) => toolboxes.publishedOf(head),
    draftOf: (head) => toolboxes.draftOf(head),
    versionsOf: (id) => toolboxes.versionsOf(id),
    serialize,
    changed,
    workspaceOf: (toolboxID) => workspaceRef.current?.workspaceOf("toolbox", toolboxID),
    mayManageShared: (toolboxID, actor) =>
      workspaceRef.current?.mayManageShared(toolboxID, actor) ?? Access.isAdmin(actor),
    placed: async (connectionID, toolboxID) => {
      const workspaceID = workspaceRef.current?.workspaceOf("toolbox", toolboxID)
      await workspaceRef.current?.place("connection", connectionID, workspaceID)
    },
    hidden: (toolboxID, actor) => workspaceRef.current?.hides("toolbox", toolboxID, actor) ?? false,
    agentOf: (agentID) => agentRecords.api.get(agentID),
    agentOfPrincipal: (principalID) => agentRecords.api.list().find((record) => record.principalID === principalID),
    personal: (agentID) => agentMaps.personalOwners.has(agentID),
  })
  const { connectionRecords, refreshConnections, unwatchConnections, pickConnection, connectionState } = connections
  const mcp = McpServers.pool(
    options.env ?? {},
    () => state.settings.registry.allowEnv,
    () => redactionValues(),
    approvedInternalHosts,
    options.native.artifacts && ((file, context) => options.native.artifacts!.write(file, context)),
    processing.gate("mcp"),
  )
  const toolboxes = await Toolboxes.create({
    options,
    releaseRule,
    recordConfig,
    settings: () => state.settings,
    agents: () => [...specs.values()].map(known.masked),
    isSealed: (run) => personal.sealedRun(run, undefined),
    isPersonal: (agentID) => agentMaps.personalOwners.has(agentID),
    releaseUsersOf,
    ceiling,
    refresh: () => agents.refresh(),
    serialize,
    mcp,
    secrets,
    syncSecret,
    effectiveEnvFallback,
    redactionValues,
    guardrailSecrets: guardrails.secrets,
    runSecrets,
    sessionScoped,
    memoryStore,
    turnStartedAt,
    knowledge,
    approvedInternalHosts,
    gate: processing.gate("tool"),
    connections,
    workspaceOf: (toolboxID) => workspaceRef.current?.workspaceOf("toolbox", toolboxID),
    hidden: (toolboxID, actor) => workspaceRef.current?.hides("toolbox", toolboxID, actor) ?? false,
    authorizeCreate: (actor) => void workspaceRef.current?.creationWorkspace(actor),
    authorizeWrite: (toolboxID, actor) => workspaceRef.current?.requireBuilder("toolbox", toolboxID, actor),
    grantedRead: (toolboxID, userID) => extraReaders.toolbox(toolboxID, userID),
    placed: async (toolboxID, actor) => {
      const workspaceID = actor ? workspaceRef.current?.targetWorkspace(actor) : workspaceRef.current?.defaultID()
      await workspaceRef.current?.place("toolbox", toolboxID, workspaceID)
    },
  })
  const { toolboxVersions, toolboxHeads, reconnectToolboxMcp } = toolboxes
  const { secretValuesForPins, runSecretValues, semverOf, versionsOf, canReadHead } = toolboxes
  const { toolboxCatalog, toolboxVersionCatalog, recoverPins, operationNameForPin } = toolboxes
  const marketplace = MarketplaceCatalog.create({
    toolboxes,
    serialize,
    reusable: (toolboxID, actor) => {
      const service = workspaceRef.current
      if (!service?.enforced()) return true
      return service.workspaceOf("toolbox", toolboxID) === service.creationWorkspace(actor)
    },
  })
  await reconnectToolboxMcp()
  const projects = Projects.create({
    store: options.projects ?? ProjectStore.memory(),
    audit: auditStore,
    run: async (runID) => options.runs.get(runID),
  })
  await projects.refresh()
  const workspaces = await Workspaces.create({
    personalOwners: agentMaps.personalOwners,
    sealedRun: (run, userID) => personal.sealedRun(run, userID),
    projectMember: (run, userID) => projects.runStanding(run, userID)?.member,
    store: options.workspaceStore ?? WorkspaceStore.memory(),
    audit: auditStore,
    settings: () => state.settings,
    accounts: async () => (await options.listAccounts?.()) ?? [],
    ...(options.directoryStore
      ? { directory: () => directoryGrants(options.directoryStore!, state.settings.scim.allowAdmin) }
      : {}),
    maintainers: () => [
      ...[...agentMaintainers.values()].flat(),
      ...[...itemMaintainers.values()].flat(),
      ...[...toolboxHeads.values()].flatMap((head) => [
        ...(head.ownerID ? [head.ownerID] : []),
        ...toolboxes.maintainerIDs(head.id),
      ]),
    ],
    ...(secretBox ? { secretBox } : {}),
  })
  workspaceRef.current = workspaces
  const chatPreferences = ChatPreferences.create({
    store: options.registry,
    initial: configState.preferences,
    workspaces,
    serialize,
  })
  await workspaces.backfill("agent", [...specs.keys()])
  await workspaces.backfill("registry", [...items.keys()])
  await workspaces.backfill(
    "toolbox",
    [...toolboxHeads.values()].filter((head) => !head.deletedAt).map((head) => head.id),
  )
  await workspaces.backfill(
    "knowledge",
    [...knowledgeRecords.values()].map((base) => base.id),
  )
  await workspaces.backfill("connection", [...connectionRecords.keys()])
  // Writes run one at a time, so a name check and its insert cannot interleave with another's.
  let writing: Promise<unknown> = Promise.resolve()
  let closed = false
  const compiler = AgentCompiler.create({
    memoryFor: retention.memoryFor,
    options,
    definitions: agentMaps,
    parts,
    items,
    itemVersions,
    settings: () => state.settings,
    ceilingID: () => state.ceiling,
    fileOf,
    knowledgeBase: (id) => knowledgeRecords.get(id),
    providers: providerRecords,
    providerKeys,
    providerKeyErrors,
    capabilities: resolvedCapabilities,
    toolboxCatalog,
    toolboxVersionCatalog,
    compileGuardrail: guardrails.compile,
    judgeModel: (provider, name) => host.modelFor({ provider }, name),
  })
  const { compile, dependentFailure, switchApprovals } = compiler
  const releaseCompiler = AgentFreeze.create({
    definitions: agentMaps,
    parts,
    compiler,
    items,
    itemHistory,
    itemVersions,
    settings: () => state.settings,
    ceilingID: () => state.ceiling,
    providers: providerRecords,
    processing,
    knowledgeBase: (id) => knowledgeRecords.get(id),
    canReadKnowledge: knowledgeCanRead,
    toolboxHeads,
    canReadHead,
    versionsOf,
  })
  const { resolveNode, compileNode, withPartVersions, freeze } = releaseCompiler
  const agents = CompiledAgents.create({
    options,
    definitions: agentMaps,
    parts,
    compiler,
    compileNode,
    items,
    settings: () => state.settings,
    ceilingID: () => state.ceiling,
    // A restored run is held to the tier like a new one: a restart never unlocks a write.
    recover: async (info) => {
      const restored = await recovery.restoreAgent(info)
      return "errors" in restored ? restored : agents.governedAgent(restored)
    },
    // A personal agent only reads, whatever the platform's governance mode and however its tools change later.
    govern: (agentID) =>
      agentMaps.personalOwners.has(agentID)
        ? { tier: "read-only", enforce: true }
        : {
            tier: agentRecords.api.get(agentID)?.liveTier ?? null,
            enforce: state.settings.governance.mode === "enforce" || hired.has(agentID),
            earned: autonomy.earned(agentID),
          },
    runnable: releaseRule.runnable,
  })
  recompile = agents.refresh
  const { registry } = agents
  const recovery = AgentRecovery.create({
    options,
    definitions: agentMaps,
    parts,
    compiler,
    compileNode,
    items,
    recoverPins,
    operationNameForPin,
    versionsOf,
  })
  await registryItems.migrateSkillFiles()
  agents.refresh()
  const redacted = RunRedaction.wrap({
    runs: options.runs,
    agents: options.agents,
    workspaces,
    runSecrets,
    secretValuesForPins,
    runSecretValues,
    redactionValues,
    completed: (runID) => scoring.completed(runID),
    forget: (runIDs) => scoring.forget(runIDs),
  })
  const runFacts = RunFacts.create({
    runs: options.runs,
    facts: factStore,
    agent: (agentID) => agentRecords.api.get(agentID),
    settled: (by, runID, revision) => recordConfig("config.run.write_settled", by, runID, revision, null),
  })
  const recordedRuns = runFacts.wrap(redacted)
  const runs = retention.wrapRuns(recordedRuns)
  const platformSettings = PlatformSettings.create({
    store: options.registry,
    settings: () => state.settings,
    revision: () => state.settingsRevision,
    adopt: (entry) => {
      state.settings = entry.value
      state.settingsRevision = entry.revision
    },
    item: (id) => items.get(id),
    provider: (id) => providerRecords.get(id)?.info,
    teamExists: (teamID) => workspaces.hasTeam(teamID),
    serialize,
    changed: async (before, after) => {
      if (mcpSettingsChanged(before, after)) await reconnectToolboxMcp()
    },
    refresh: agents.refresh,
    resume: () => {
      semanticMemory.resume()
      // A lower limit may already be close.
      void inbox.checkSpend().catch((cause: unknown) => console.error("Could not check spending limits.", cause))
    },
    recordConfig,
  })
  const agentGrants = await AgentGrants.create({
    store: options.agentGrants!,
    agentIDs: () => [...specs.keys()],
    personalOwner: personal.owner,
    maintains: (agentID, actor) => Access.canMaintain(agentMaintainers.get(agentID) ?? [], actor),
    teamExists: (teamID) => workspaces.hasTeam(teamID),
    inTeam: (teamID, userID) => workspaces.inTeam(teamID, userID),
    personExists: async (userID) =>
      ((await input.listAccounts?.()) ?? []).some((account) => account.id === userID && !account.disabled),
    serialize,
    recordConfig,
  })
  const accountNames = new Map<string, string>()
  async function rememberAccounts() {
    const people = (await options.listAccounts?.()) ?? []
    for (const person of people) accountNames.set(person.id, person.name)
    return people
  }
  function canGrantAccess(record: AccessRequestStore.Record, actor: Auth.Actor) {
    if (record.need === "use") return Access.isAdmin(actor)
    if (record.need === "tool")
      return Access.isAdmin(actor) || toolboxes.maintainerIDs(record.itemID).includes(actor.id)
    const base = knowledgeRecords.get(record.itemID)
    return Access.isAdmin(actor) || base?.ownerID === actor.id
  }
  const accessRequests = await AccessRequests.create({
    store: options.accessRequests!,
    spec: (agentID) => specs.get(agentID),
    listed: (agentID) => agentRecords.api.get(agentID)?.listed === true,
    published: (agentID) => latestVersionOfAgent(agentID) !== undefined,
    agentName: (agentID) => specs.get(agentID)?.name,
    mayUse: (agentID, actor) => agentGrants.mayUse(agentID, actor),
    mayUseToolbox,
    toolbox: (id) => toolboxHeads.get(id),
    knowledgeBase: (id) => knowledgeRecords.get(id),
    canGrant: canGrantAccess,
    grantors: async (record) =>
      (await rememberAccounts())
        .filter((person) => !person.disabled && !person.service && canGrantAccess(record, person))
        .map((person) => person.id),
    grantUse: (agentID, userID, actor) => agentGrants.grantPerson(agentID, userID, actor),
    accounts: rememberAccounts,
    serialize,
    recordConfig,
  })
  extraReaders.knowledge = accessRequests.grantedKnowledge
  extraReaders.toolbox = accessRequests.grantedToolbox
  const admissions = Admissions.create({
    options,
    definitions: agentMaps,
    workspaces,
    draftRefusal,
    runs,
    automation: () => automation,
    defaultAgentID: () => registry.default()?.id,
    resolveAgent: agents.resolveAgentFor,
    agentRefusal: (agentID) => agentRecords.api.refusal(agentID, "start"),
    mayUse: (agentID, userID, role) => agentGrants.mayUse(agentID, { id: userID, role }),
    maySee: (agentID, userID, role) => {
      const actor = { id: userID, role }
      return (
        agentGrants.mayUse(agentID, actor) ||
        (agentRecords.api.get(agentID)?.listed === true && latestVersionOfAgent(agentID) !== undefined)
      )
    },
    principalOf: (agentID) => {
      const record = agentRecords.api.get(agentID)
      return record?.actsAs === "agent" ? (record.principalID ?? undefined) : undefined
    },
    hasPersonal: personal.any,
    hidden: personal.hidden,
    owns: (agentID, userID) => personal.owner(agentID) === userID,
    mayContinue: async (sessionID, actor) => {
      await projects.refresh()
      const standing = projects.standing(sessionID, actor.id)
      return !standing || Access.isAdmin(actor) || (standing.member && !standing.closed)
    },
    releaseRule,
  })
  const { admitRun, requireRunRights, selectAgent } = admissions
  const mcpApps = McpApps.create({ engine: () => host.engine, admitRun, toolboxes: toolboxes.toolboxes })
  const triggerStore = options.triggers ?? TriggerStore.memory()
  const automation = Triggers.create({
    store: triggerStore,
    rateLimit: options.rateLimit ?? RateLimit.memory(),
    authorizeRunAs: options.authorizeRunAs,
    listAccounts: options.listAccounts,
    personal,
    actsAsAgent: (agentID) => agentRecords.api.get(agentID)?.actsAs === "agent",
    principalOf: (agentID) => agentRecords.api.get(agentID)?.principalID ?? undefined,
    principalActive: async (principalID) => (await options.activeUser?.(principalID)) !== undefined,
    workspaces,
    runs,
    engine: () => host.engine,
    artifacts: options.artifacts,
    hasAgent: (id) => specs.has(id),
    versionRecord: versionRecordOfAgent,
    admitRun,
    serialize,
    recordConfig,
  })
  const host = Host.create(
    config,
    registry,
    RunHost.create({
      sharedRun: (runID) => projects.shared(runID),
      options,
      runs,
      gate: (endpoint) => processing.check("model", endpoint),
      guards: [sensitiveData.guard],
      maintainers: agentMaintainers,
      workspaces,
      draftRefusal,
      runRefusal: (run) => automation.runRefusal(run),
      readableKnowledge: async (baseIDs, userID) =>
        (await knowledge.toolStore.list({ baseIDs, userID })).map((base) => base.id),
      agentRefusal: (agentID) => agentRecords.api.refusal(agentID, "continue"),
      startRefusal: async (agentID, child, target) => {
        const refusal = agentRecords.api.refusal(agentID, "start") ?? releaseRule.refusal(agentID, target)
        if (refusal !== undefined || child?.userID === undefined) return refusal
        // Delegating is starting: the person the run is for needs their own grant.
        const role = (await options.activeUser?.(child.userID))?.role ?? "contributor"
        return agentGrants.mayUse(agentID, { id: child.userID, role }) ? undefined : "You cannot use this agent"
      },
      releaseRefusal: releaseRule.refusal,
      delegates: AssistantRouting.create({
        assistant: () => state.settings.defaultAgent,
        agentIDs: () => [...specs.keys()],
        spec: (agentID) => specs.get(agentID),
        record: (agentID) => agentRecords.api.get(agentID),
        resolve: agents.resolveAgentFor,
        published: (agentID) => latestVersionOfAgent(agentID) !== undefined,
        mayUse: (agentID, person) => agentGrants.mayUse(agentID, person),
        refusal: (agentID, agent) =>
          agentRecords.api.refusal(agentID, "start") ??
          releaseRule.refusal(agentID, agent.target) ??
          releaseRule.treeRefusal(agent),
        person: async (userID) => {
          if (!options.activeUser) return { id: userID, role: "contributor" }
          const account = await options.activeUser(userID)
          return account && { id: userID, role: account.role }
        },
        workspaces,
      }),
      floor: (agent) =>
        state.settings.governance.mode === "enforce"
          ? Governance.rules(
              [...agent.tools, ...(agent.deferred ?? [])],
              agentRecords.api.get(agent.id)?.liveTier ?? null,
              autonomy.earned(agent.id),
            )
          : {},
      answersFor: (agentID) => {
        const record = agentRecords.api.get(agentID)
        return record ? { ownerID: record.ownerID, backupOwnerID: record.backupOwnerID } : undefined
      },
      currentProvider,
      providers: providerRecords,
      providerKeys,
      switchApprovals,
      memoryStore,
      settings: () => state.settings,
      secrets,
      refreshSecrets: () => userSecrets.refresh(),
      runSecrets,
      redactionValues,
    }),
  )
  const spend = SpendReport.create({
    runs,
    settings: () => state.settings,
    teams: () => workspaces.allTeams(),
    accounts: async () => (await options.listAccounts?.()) ?? [],
    agents: () => [...specs.values()].map((spec) => ({ id: spec.id, name: spec.name })),
    ownersOf: (agentID) => {
      const record = agentRecords.api.get(agentID)
      return [record?.ownerID ?? undefined, record?.backupOwnerID ?? undefined]
    },
  })
  const inboxStore = options.inbox ?? InboxStore.memory()
  const inbox = Inbox.create({
    requests: () => sharing?.states() ?? [],
    readable: async (run, actor) => {
      await projects.refresh()
      return (await projects.readable([run], actor)).length > 0
    },
    store: inboxStore,
    runs,
    engine: () => host.engine,
    answersFor: (agentID) => {
      const record = agentRecords.api.get(agentID)
      return record ? { ownerID: record.ownerID, backupOwnerID: record.backupOwnerID } : undefined
    },
    spendWarnings: spend.warnings,
    expiry: async (sourceID, warnedAt) => myAgents?.expiry(sourceID, warnedAt),
    access: {
      list: () => accessRequests.list(),
      grantors: (record) => accessRequests.grantors(record),
      view: (record, actor) => accessRequests.view(record, actor),
      agentName: (agentID) => specs.get(agentID)?.name,
    },
  })

  const externalAgentStore = options.externalAgents ?? ExternalAgentStore.memory()
  const externalAgents = ExternalAgents.create({
    store: externalAgentStore,
    record: (type, actor, target) => recordConfig(type, actor, target, null, null),
  })
  const rawScoreStore = options.scores ?? ScoreStore.memory()
  const scoreStore = retention.wrapScores(rawScoreStore)
  const teamView = TeamView.create({
    workspaces: workspaces.store,
    teams: () => workspaces.allTeams(),
    records: () => agentRecords.api.list(),
    grantedTo: agentGrants.grantedToTeam,
    agentName: (agentID) => specs.get(agentID)?.name,
    accounts: async () => (await options.listAccounts?.()) ?? [],
    facts: runFacts.list,
    runs,
    spendWarnings: spend.warnings,
    audit: auditStore,
  })

  const scoring = Scores.create({
    store: scoreStore,
    runs: options.runs,
    agents: options.agents,
    spec: (agentID) => specs.get(agentID),
    latestVersion: latestVersionOfAgent,
    modelFor: (spec, name) => host.modelFor(spec, name),
    provider: (id) => (providerKeys.has(id) ? providerRecords.get(id)?.info : undefined),
    budget: () => state.settings.scoring.budget,
    policies: () => state.settings.scoring.sampling ?? [],
    maxTokens: () => state.settings.maxTokens,
    secrets: runSecretValues,
    requireMaintainer: requireAgentMaintainer,
    ...(options.activeUser
      ? { active: async (userID: string) => (await options.activeUser?.(userID)) !== undefined }
      : {}),
  })

  const agentTests = AgentTests.create({
    testSpend,
    config,
    ...(options.model ? { model: options.model } : {}),
    store: agentTestStore,
    agents: options.agents,
    registryStore: options.registry,
    knowledge,
    registry,
    spec: (agentID) => specs.get(agentID),
    specRevision: (agentID) => specRevisions.get(agentID),
    item: (id) => items.get(id),
    itemAtVersion: parts.itemAtVersion,
    resolveNode,
    compileNode,
    withPartVersions,
    versionsOf,
    settings: () => state.settings,
    provider: (id) => providerRecords.get(id)?.info,
    providerKey: (id) => providerKeys.get(id),
    providerKeyError: (id) => providerKeyErrors.get(id),
    currentProvider,
    providerModel,
    modelFor: (spec) => host.modelFor(spec),
    toolNames: (agent) => host.engine.toolNames(agent),
    redactionValues,
    requireMaintainer: requireAgentMaintainer,
    requireReader: (agentID, actor) => {
      if (workspaces.hides("agent", agentID, actor)) throw new Access.ForbiddenError("No agent with that ID")
    },
    serialize,
    agentRefusal: (agentID) => agentRecords.api.refusal(agentID, "start"),
    authorize: async (run) => agentRecords.api.refusal(run.agentID, "continue"),
  })

  const definitions = AgentDefinitions.create({
    store: options.agents,
    registryStore: options.registry,
    definitions: agentMaps,
    workspaces,
    personal,
    personalErrors: (agent) =>
      PersonalAgents.toolErrors(
        [...agent.tools, ...(agent.deferred ?? [])],
        (id, build) => versionsOf(id).find((version) => version.version === build)?.spec,
      ),
    nameTaken: known.nameTaken,
    settings: () => state.settings,
    ...(options.model ? { model: options.model } : {}),
    ...(options.userName ? { userName: options.userName } : {}),
    engine: () => host.engine,
    items,
    itemHistory,
    resolvedVersionOf,
    manifestItems,
    providers: providerRecords,
    toolboxHeads,
    versionsOf,
    semverOf,
    mayUseToolbox,
    knowledgeBase: (id) => knowledgeRecords.get(id),
    refreshConnections,
    requireAgentMaintainer,
    requireAgentRead,
    agentRecords,
    grants: agentGrants,
    versionRecordOfAgent,
    latestVersionOfAgent,
    importTarget,
    foreignReferences,
    unusableReferences,
    compile,
    draftCompiled: agents.draftCompiled,
    draftFailure: agents.draftFailure,
    compiledFor: agents.compiledFor,
    withChildren: agents.withChildren,
    subagentCompiledErrors: agents.subagentCompiledErrors,
    switchApprovals,
    dependentFailure,
    releaseRule,
    resolvePolicyRef: (ref) => parts.resolvePartRef(ref, "policy"),
    freeze,
    publishLabels: () => releases.publishLabels(),
    autoPromote: () => releases.autoPromote(),
    publishVersionFor: (spec, meta) => releases.publishVersionFor(spec, meta),
    reloadAgentReleases: (agentID) => releases.reloadAgentReleases(agentID),
    removeTriggers: (agentID) => automation.removeForAgent(agentID),
    removeCases: (agentID) => agentTestStore.removeForAgent(agentID),
    recordConfig,
    refresh: agents.refresh,
    serialize,
  })
  const { draftConflict, draftErrors } = definitions

  /** Why this person's spending limits allow nothing more now. */
  async function spendRefusal(userID: string) {
    const quotas = state.settings.quotas
    const now = new Date()
    for (const limit of Spend.limits({ quotas, userID, agents: [], teams: workspaces.allTeams() }))
      for (const window of Spend.WINDOWS) {
        const max = Spend.maxOf(limit, window)
        if (max === undefined) continue
        const since = Spend.windowStart(window, now)
        if ((await runs.costSince({ ...limit.query, since })) >= max) return "You have reached your spending limit"
      }
    return undefined
  }

  const suggestions = AgentSuggestions.create({
    definitions: agentMaps,
    workspaces,
    toolboxes: { list: toolboxes.toolboxes.list, catalog: toolboxCatalog },
    knowledgeBases: () => knowledgeRecords.values(),
    providerKeys,
    modelFor: (spec) => host.modelFor(spec),
    redactionValues,
    refreshConnections,
    personal: {
      require: (userID) => personal.require(userID, "create"),
      usable: (id, build) => {
        const spec = versionsOf(id).find((version) => version.version === build)?.spec
        return !!spec && !PersonalAgents.sharedCredential(spec)
      },
      spendRefusal,
      charge: (userID, cost) => runs.charge({ userID, cost, at: new Date().toISOString() }),
    },
  })

  const previewAgent = AgentPreviews.create({
    definitions: agentMaps,
    settings: () => state.settings,
    ...(options.model ? { model: options.model } : {}),
    engine: () => host.engine,
    items,
    providers: providerRecords,
    providerKeys,
    secrets,
    envFallback: effectiveEnvFallback,
    toolboxHeads,
    versionsOf,
    canReadHead,
    draftRefusal,
    pickConnection,
    connectionState,
    refreshConnections,
    knowledgeBase: (id) => knowledgeRecords.get(id),
    canReadKnowledge: knowledgeCanRead,
    versionRecordOfAgent,
    draftErrors,
    authModesOf: compiler.authModesOf,
    requireRunRights,
    selectAgent,
    routingTables: compiler.routingTables,
    factsOf: compiler.factsOf,
    approvedModel: compiler.approvedModel,
  })

  const releases = AgentReleases.create({
    sealed: personal.sealedVersion,
    releaseRule,
    store: options.agents,
    definitions: agentMaps,
    settings: () => state.settings,
    workspaces,
    requireAgentMaintainer,
    requireAgentRead,
    agentRecords,
    versionRecordOfAgent,
    latestVersionOfAgent,
    refreshConnections,
    foreignReferences,
    compile,
    freeze,
    dependentFailure,
    draftConflict,
    listCases: (agentID) => agentTestStore.listCases(agentID),
    runQueued: (agentID, input) => agentTests.run(agentID, input),
    emitWebhook: webhooks.emit,
    refresh: agents.refresh,
    serialize,
    recordConfig,
  })
  const { autoPromote, publishLabels, publishVersionFor } = releases

  const changeRequests = AgentChanges.create({
    releaseRule,
    store: options.agents,
    definitions: agentMaps,
    workspaces,
    nameTaken: known.nameTaken,
    requireAgentMaintainer,
    requireAgentRead,
    versionRecordOfAgent,
    latestVersionOfAgent,
    foreignReferences,
    unusableReferences,
    compile,
    switchApprovals,
    dependentFailure,
    freeze,
    draftConflict,
    publishLabels,
    autoPromote,
    publishVersionFor,
    refresh: agents.refresh,
    serialize,
    recordConfig,
  })

  sharing = await Sharing.create({
    store: options.agentRequests!,
    agents: options.agents,
    definitions: agentMaps,
    seals,
    hired,
    personal,
    accounts: rememberAccounts,
    workspaces,
    engine: () => host.engine,
    toolbox: (id) => toolboxHeads.get(id),
    canReadToolbox: toolboxes.canReadHead,
    knowledgeBase: (id) => knowledgeRecords.get(id),
    secrets: (userID) => [...redactionValues(), ...secrets.valuesFor(userID)],
    compile,
    freeze,
    tests: agentTestStore,
    runCandidate: agentTests.runCandidate,
    records: agentRecords,
    grants: agentGrants,
    memory: memoryStore,
    removeTriggers: (agentID) => automation.removeForAgent(agentID),
    publishVersion: publishVersionFor,
    reloadReleases: releases.reloadAgentReleases,
    hire: definitions.hire,
    registry: options.registry,
    settings: () => ({ value: state.settings, revision: state.settingsRevision }),
    adoptSettings: (entry) => {
      state.settings = entry.value
      state.settingsRevision = entry.revision
    },
    refresh: agents.refresh,
    notify: (record) => inbox.offerRequest(record),
    serialize,
    recordConfig,
  })

  const approvals = Approvals.create({
    requestItems: () => sharing!.items((userID) => accountNames.get(userID) ?? userID),
    decideRequest: (...args) => sharing!.decide(...args),
    // A personal agent's changes are nobody else's to review, and its name must not reach a queue.
    agentChanges: () => changeRequests.records().filter((change) => !agentMaps.personalOwners.has(change.agentID)),
    agentName: (agentID) => specs.get(agentID)?.name,
    registryChanges: () => registryItems.changeRecords(),
    registryName: (itemID) => items.get(itemID)?.name,
    toolboxReviews: () => toolboxes.reviewRecords(),
    toolboxName: (toolboxID) => toolboxes.activeHead(toolboxID)?.name,
    agents: changeRequests.api,
    registry: registryItems.registry,
    toolboxes: toolboxes.toolboxes,
    refusesContributor: (actor) => releaseRule.enforced() || releaseRule.builder(actor),
    contributorsOfChange: releaseRule.contributorsOfChange,
    toolboxContributors: toolboxes.reviewContributors,
    versionItems: () => versionItems(),
    decideVersion: (item, action, note, actor) =>
      item.kind === "agent"
        ? releases.decideVersion(item.subjectID, item.version, action, note, actor)
        : toolboxes.decideVersion(item.subjectID, item.version, action, note, actor),
    accessRequests: () => accessRequests.list(),
    canGrantAccess,
    approveAccess: async (id, note, actor) => {
      await rememberAccounts()
      const saved = await accessRequests.approve(id, note, actor)
      const record = accessRequests.get(id)
      if (record) await inbox.offerAccess(record)
      return saved
    },
    declineAccess: async (id, note, actor) => {
      await rememberAccounts()
      const saved = await accessRequests.decline(id, note, actor)
      const record = accessRequests.get(id)
      if (record) await inbox.offerAccess(record)
      return saved
    },
    personName: (userID) => accountNames.get(userID) ?? userID,
  })

  /**
   * Published versions the queue decides on their own: direct publishes nobody else has approved, and live versions
   * from before approvals existed. Only the latest and labelled agent versions and the live toolbox version wait;
   * older ones stay in the observe report.
   */
  function versionItems(): Approval.Item[] {
    const item = (input: {
      kind: "agent" | "toolbox"
      subjectID: string
      name: string
      version: number
      hash: string
      author: string
      contributors: string[]
      governance: ReleaseApproval.Governance | undefined
      createdAt: string
    }) => {
      const decision = input.governance?.approval ?? input.governance?.rejection
      // A change request or toolbox review already lists its own decision.
      if (decision && decision.source !== "queue") return []
      const submitter = input.author === "system" ? input.contributors[0] : input.author
      if (!submitter) return []
      return [
        Approval.Item.parse({
          id: `${input.subjectID}.${input.version}`,
          kind: input.kind,
          subjectID: input.subjectID,
          subjectName: input.name,
          version: input.version,
          hash: input.hash,
          submitterID: submitter,
          submitterName: accountNames.get(submitter) ?? submitter,
          state: input.governance?.approval ? "approved" : input.governance?.rejection ? "rejected" : "pending",
          note: null,
          decisionNote: decision?.note ?? null,
          reviewerID: decision?.by ?? null,
          reviewerName: decision?.byName ?? null,
          publishedVersion: input.version,
          createdAt: input.createdAt,
          decidedAt: decision?.at ?? null,
          contributors: input.contributors,
          ...(input.governance ? {} : { beforeGovernance: true }),
        }),
      ]
    }
    return [
      ...[...specs.values()].flatMap((spec) => {
        if (!releaseRule.shared(spec.id)) return []
        const live = new Set(Object.values(agentMaps.agentLabels.get(spec.id) ?? {}))
        return (agentMaps.agentVersionRecords.get(spec.id) ?? []).flatMap((record) =>
          record.release && (record.governance?.approval?.source === "queue" || live.has(record.version))
            ? item({
                kind: "agent",
                subjectID: spec.id,
                name: spec.name,
                version: record.version,
                hash: record.hash,
                author: record.author,
                contributors: releaseRule.contributorsOf(record),
                governance: record.governance,
                createdAt: record.createdAt,
              })
            : [],
        )
      }),
      ...toolboxes.publishedVersions().flatMap(({ record, name, live, contributors }) =>
        record.governance?.approval?.source === "queue" || live
          ? item({
              kind: "toolbox",
              subjectID: record.id,
              name,
              version: record.version,
              hash: record.hash,
              author: record.ownerID ?? "system",
              contributors,
              governance: record.governance,
              createdAt: record.publishedAt ?? record.createdAt,
            })
          : [],
      ),
    ]
  }

  /** Every shared agent and toolbox version that enforcing separation of duties would stop. */
  async function stoppedReleases(): Promise<ReleaseApprovalContract.Observation> {
    const approvers = await releaseRule.approvers()
    const admins = new Set(
      ((await options.listAccounts?.()) ?? []).filter((account) => account.role === "admin").map((a) => a.id),
    )
    const stopped = (input: {
      kind: "agent" | "toolbox"
      id: string
      name: string
      version: number
      labels: string[]
      reason: ReleaseApprovalContract.Reason
      contributors: string[]
    }) => ({
      ...input,
      eligibleApprovers: approvers.filter(
        (id) => !input.contributors.includes(id) && (input.reason !== "before-governance" || admins.has(id)),
      ).length,
    })
    return {
      mode: state.settings.governance.mode,
      approvers: approvers.length,
      items: [
        ...[...specs.values()].flatMap((spec) => {
          if (!releaseRule.shared(spec.id)) return []
          const labels = Object.entries(agentMaps.agentLabels.get(spec.id) ?? {})
          return (agentMaps.agentVersionRecords.get(spec.id) ?? [])
            .filter((record) => !record.release || !ReleaseApproval.approved(record.governance))
            .filter((record) => !personal.sealedVersion(spec.id, record.version))
            .map((record) =>
              stopped({
                kind: "agent",
                id: spec.id,
                name: spec.name,
                version: record.version,
                labels: labels.flatMap(([label, version]) => (version === record.version ? [label] : [])),
                reason: !record.release ? "republish" : record.governance ? "unapproved" : "before-governance",
                contributors: releaseRule.contributorsOf(record),
              }),
            )
        }),
        ...toolboxes
          .publishedVersions()
          .filter(({ record }) => !ReleaseApproval.approved(record.governance))
          .map(({ record, name, live, contributors }) =>
            stopped({
              kind: "toolbox",
              id: record.id,
              name,
              version: record.version,
              labels: live ? ["published"] : [],
              reason: record.governance ? "unapproved" : "before-governance",
              contributors,
            }),
          ),
      ],
    }
  }

  const ceilingApi = PolicyCeiling.create({
    store: options.registry,
    current: () => ({ policyID: state.ceiling, revision: state.ceilingRevision }),
    adopt: (entry) => {
      state.ceiling = entry.value
      state.ceilingRevision = entry.revision
    },
    item: (id) => items.get(id),
    serialize,
    refresh: agents.refresh,
    recordConfig,
  })

  const plugins = Plugins.create({
    links: options.registry,
    skills: registryItems.pluginSkills(),
    exportSkill: registryItems.pluginExportSkill,
    toolboxes,
    workspaces,
    hasItem: (id) => items.has(id),
    hasAgent: (id) => specs.has(id),
    secretValues: (userID) => [...redactionValues(), ...secrets.valuesFor(userID)],
    serialize,
  })

  const catalog = Catalog.create({ toolboxes, workspaces })

  const reports = Reports.create({
    runs,
    workspaces,
    auditStore,
    settings: () => state.settings,
    ...(options.identityEvents ? { identityEvents: options.identityEvents } : {}),
    spec: (agentID) => specs.get(agentID),
    versionRecordOfAgent,
    scoring,
    toolboxName: (toolboxID) => toolboxHeads.get(toolboxID)?.name,
    runSecretValues,
  })

  const portfolio = Portfolio.create({
    facts: factStore,
    scores: scoreStore,
    testSpend,
    records: () => agentRecords.api.list(),
    name: (agentID) => specs.get(agentID)?.name,
    versions: async (agentID) =>
      (await options.agents.versions(agentID)).map((record) => ({
        version: record.version,
        digest: record.release?.digest ?? null,
      })),
    reversals: autonomy.reversals,
    requireReader: requireAgentMaintainer,
  })

  /** What a shut down agent loses. Its record, versions and audit are kept. */
  async function revokeAgentAccess(record: AgentRecord.Info, successorID: string | undefined, actorID: string | null) {
    await serialize(() => automation.offboard(record.agentID, successorID, actorID))
    await accessRequests.closeFor(record.agentID, actorID)
    if (record.principalID) await connections.connections.disablePrincipal(record.principalID)
    for (const wait of await runs.waits({ status: "pending" }))
      if ((await runs.get(wait.runID))?.agentID === record.agentID) await host.engine.cancelAnywhere(wait.runID)
  }

  await knowledge.resume()
  semanticMemory.resume()

  agents.routeSessions(host.engine, (sessionID, label) => options.agents.recordSessionLabel(sessionID, label))

  const agentsApi: Info["agents"] = {
    ...releases.agents,
    ...changeRequests.api,
    preview: (id, actor, expectedDraftRevision, routing) => previewAgent(id, actor, expectedDraftRevision, routing),
    suggest: (input, actor) => suggestions.suggestAgent(input, actor),
    ...definitions.api,
  }
  const myAgents = PersonalStudio.create({
    personal,
    definitions: agentMaps,
    agents: () => agentsApi,
    suggestions,
    triggers: automation.api.personalTriggers,
    records: agentRecords,
    compiled: (agentID) => agents.draftCompiled(agentID)?.agent,
    runs,
    warn: (ownerID, agentID, sourceID, at) => inbox.warnExpiry(ownerID, agentID, sourceID, at),
    knowledgeBase: (id) => knowledgeRecords.get(id),
    settings: () => state.settings,
    serialize,
  })

  return {
    ...host,
    mcpApps,
    workspaces,
    defaultAgentID: () => registry.default()?.id,
    scores: scoring.scores,
    agentReleases: releases.releases,
    evaluations: scoring.evaluations,
    agentTests: agentTests.agentTests,
    memoryStore,
    memory: MemoryApi.create({
      store: memoryStore,
      settled: semanticMemory.settled,
      secretValues: (userID) => [...redactionValues(), ...secrets.valuesFor(userID)],
      spec: (agentID) => specs.get(agentID),
      workspaces,
    }),
    knowledge: knowledge.api,
    admitRun,
    agentTemplates: AgentTemplates.create({
      store: options.agents,
      workspaces,
      exportAgent: definitions.api.export,
      toolboxesUsable: definitions.toolboxesUsable,
      draftFromManifest: definitions.draftFromManifest,
      redactionValues,
    }),
    agents: agentsApi,
    myAgents,
    providers: providers.api,
    processing,
    sensitiveData,
    ...automation.api,
    registry: registryItems.registry,
    ceiling: ceilingApi.api,
    preferences: chatPreferences.api,
    settings: platformSettings.api,
    secrets: userSecrets.api,
    connections: connections.connections,
    marketplace: marketplace.marketplace,
    toolboxes: toolboxes.toolboxes,
    approvals,
    plugins: plugins.api,
    ...catalog.api,
    personalAgents: personal,
    agentRecords: {
      ...agentRecords.api,
      shutdown: async (agentID, input, actor) => {
        const successor = input.successorAgentID
        const successorRecord = successor === undefined ? undefined : agentRecords.api.get(successor)
        if (
          successor !== undefined &&
          (successor === agentID ||
            !successorRecord ||
            successorRecord.scope === "personal" ||
            agentRecords.api.refusal(successor, "start") !== undefined ||
            workspaces.workspaceOf("agent", successor) !== workspaces.workspaceOf("agent", agentID))
        )
          return {
            errors: [{ path: ["successorAgentID"], message: "Choose another working shared agent of this workspace" }],
          }
        const saved = await agentRecords.api.shutdown(agentID, input, actor)
        if (saved && "agentID" in saved) await revokeAgentAccess(saved, successor, actor.id)
        return saved
      },
      enforceOwners: async (at = new Date()) => {
        const { expired } = await agentRecords.api.enforceOwners(state.settings.governance.ownerDeadlineDays ?? 14, at)
        for (const record of expired) await revokeAgentAccess(record, undefined, null)
      },
    },
    autonomy: autonomy.api,
    projects,
    portfolio,
    evidencePack: EvidencePackView.create({
      store: options.agents,
      tests: agentTestStore,
      record: async (agentID) => agentRecords.api.get(agentID),
      accounts: async () => (await options.listAccounts?.()) ?? [],
      providerName: (id) => providerRecords.get(id)?.info.name,
      toolboxName: (id) => toolboxHeads.get(id)?.name,
      sealed: personal.sealedVersion,
      knowledgeBaseName: (id) => knowledgeRecords.get(id)?.name,
      requireRead: (agentID, actor) => {
        const hidden = personal.hidden(agentID, actor.id) || workspaces.hides("agent", agentID, actor)
        if (hidden) throw new Access.ForbiddenError("No agent with that ID")
        // An approver reads what they are asked to approve; everyone else needs to maintain the agent.
        if (!Access.canDecide(actor)) requireAgentRead(agentID, actor)
      },
      secrets: (userIDs) => [...redactionValues(), ...userIDs.flatMap((id) => secrets.valuesFor(id))],
    }),
    agentRegistry: AgentRegistryView.create({
      agents: () => options.agents.list(),
      record: (agentID) => agentRecords.api.get(agentID),
      usage: (query, actor) => reports.api.usage(query, actor),
      accounts: async () => (await options.listAccounts?.()) ?? [],
      lastUsed: () => factStore.lastUsed(),
      published: (agentID) => latestVersionOfAgent(agentID) !== undefined,
      reachable: (now) => triggerStore.reachable(now),
      endpoints: () => ({ mcp: state.settings.mcpServer.enabled, a2a: state.settings.a2aServer.enabled }),
    }),
    grants: agentGrants,
    inbox,
    teamView,
    externalAgents,
    spend: spend.report,
    promotions: sharing.promotions,
    jobRequests: sharing.hiring,
    accessRequests: {
      request: async (agentID, input, actor) => {
        const saved = await accessRequests.request(agentID, input, actor)
        if (saved && !("errors" in saved)) {
          const record = accessRequests.get(saved.id)
          if (record) await inbox.offerAccess(record)
        }
        return saved
      },
      mine: (actor) => accessRequests.mine(actor),
    },
    directory: (query, actor) =>
      AgentDirectoryView.list({
        agents: [...specs.keys()].flatMap((agentID) => {
          const found = agents.compiledFor(agentID)
          return found ? [found.agent] : []
        }),
        spec: (agentID) => specs.get(agentID),
        published: (agentID) => latestVersionOfAgent(agentID) !== undefined,
        record: (agentID) => agentRecords.api.get(agentID),
        mayUse: (agentID, person) => agentGrants.mayUse(agentID, person),
        maySee: (agentID, person) => accessRequests.maySee(agentID, person),
        openRequestID: (agentID, person) => accessRequests.openFor(person.id, agentID)?.id,
        canRequest: (agentID, person) => accessRequests.missing(agentID, person) !== undefined,
        mayUseToolbox: (toolboxID, person) => mayUseToolbox(toolboxID, person),
        accounts: async () => (await options.listAccounts?.()) ?? [],
        featured: state.settings.directoryFeatured,
        query,
        actor,
      }),
    governance: {
      releases: async (actor) => {
        Access.requireAdmin(actor)
        return stoppedReleases()
      },
      observe: async (actor) => {
        Access.requireAdmin(actor)
        const saved = await options.runs.savedRules()
        return agentRecords.api.list(actor).flatMap((record) => {
          // The report names tools, which is a personal agent's content.
          if (personal.owner(record.agentID) !== undefined) return []
          const compiled = agents.ungovernedFor(record.agentID) ?? agents.compiledFor(record.agentID)
          if (!compiled) return []
          const tools = [...compiled.agent.tools, ...(compiled.agent.deferred ?? [])]
          return [
            {
              agentID: record.agentID,
              name: compiled.agent.name,
              riskTier: record.riskTier,
              liveTier: record.liveTier,
              proposed: Governance.proposed(tools),
              pendingRelease: record.riskTier !== record.liveTier,
              changes: Governance.changes(compiled.agent, record.liveTier ?? record.riskTier, saved),
            },
          ]
        })
      },
    },
    ...reports.api,
    auditStream: AuditStreamView.create({
      store: options.auditStream ?? AuditStreamStore.memory(),
      audit: auditStore,
      facts: factStore,
      ...(options.identityEvents ? { accountEvents: options.identityEvents } : {}),
      secrets: (actor) => [...redactionValues(), ...(actor ? secrets.valuesFor(actor) : [])],
      settings: () => state.settings,
      ...(options.resolveSecret ? { resolveSecret: async (name: string) => options.resolveSecret!(name) } : {}),
      approvedInternalHosts: () => state.settings.egress.approvedInternalHosts,
      report: (message) => console.error(message),
    }),
    runFacts: { list: runFacts.list, backfill: runFacts.backfill },
    retention,
    auditToolboxCalls: toolboxes.auditToolboxCalls,
    auditToolboxLifecycle: toolboxes.auditToolboxLifecycle,
    sync: (options = {}) => {
      const next = writing.then(async () => {
        // Another server may have changed the policy, which changes what agents may remember.
        if (await retention.refresh()) agents.refresh()
        return catchUp(options.force)
      })
      writing = next.catch(() => undefined)
      return next
    },
    close: async () => {
      closed = true
      // A reload in progress finishes first, so it cannot reconnect what is closed below.
      await writing
      unwatchConnections()
      knowledge.stop()
      semanticMemory.stop()
      // Waiting calls stop here and stay stored, for the next process to continue.
      inbox.stop()
      await host.engine.close()
      await mcp.closeAll()
      await agentTestStore.close()
      await inboxStore.close()
      await accessRequests.close()
      await workspaces.store.close()
    },
  }

  /** Prompt size limit from settings when present, otherwise the builder default. */
  function promptMaxChars(): number {
    const configured = (state.settings.registry as { promptMaxChars?: number }).promptMaxChars
    return typeof configured === "number" && configured > 0 ? configured : DEFAULT_PROMPT_MAX_CHARS
  }

  /** Reads every definition again, then swaps them all in at once. */
  async function reload() {
    const [nextAgents, applyRegistryItems, nextConfig, applyProviders, applySecrets] = await Promise.all([
      Definitions.agents(options.agents),
      registryItems.prepareReload(),
      options.registry.state(),
      providers.prepareReload(),
      userSecrets.prepareReload(),
    ])
    await refreshConnections()
    const applyKnowledge = await knowledge.prepareReload()
    const applyToolboxes = await toolboxes.prepareReload()

    const previous = state.settings
    Definitions.adopt(agentMaps, nextAgents)
    await autonomy.reload()
    await agentRecords.reload()
    await agentGrants.reload()
    await accessRequests.reload()
    await sharing!.reload()
    await rememberAccounts()
    applyRegistryItems()
    state.ceiling = nextConfig.ceiling.value
    state.ceilingRevision = nextConfig.ceiling.revision
    state.settings = nextConfig.settings.value
    state.settingsRevision = nextConfig.settings.revision
    chatPreferences.adopt(nextConfig.preferences)
    applyProviders()
    applySecrets()
    applyKnowledge()
    applyToolboxes()
    if (mcpSettingsChanged(previous, state.settings)) await reconnectToolboxMcp()
    agents.refresh()
    semanticMemory.resume()
  }

  /** Reloads when another process changed a definition, or regardless with `force`. Runs between writes. */
  async function catchUp(force = false): Promise<boolean> {
    if (closed) return false
    const stamp = await changes.stamp()
    if (!force && stamp === seen) return false
    await reload()
    await workspaces.refresh()
    seen = stamp
    return true
  }

  function mcpSettingsChanged(before: Settings.Info, after: Settings.Info) {
    return (
      !sameList(before.registry.allowEnv, after.registry.allowEnv) ||
      !sameList(before.egress.approvedInternalHosts, after.egress.approvedInternalHosts) ||
      // A server refused at connect time is tried again once it is approved.
      JSON.stringify(before.processing) !== JSON.stringify(after.processing)
    )
  }

  /** Every write starts from what is stored now, so its name, use and revision checks see other processes' changes. */
  function serialize<T>(task: () => Promise<T>): Promise<T> {
    const next = writing.then(async () => {
      await catchUp()
      return task()
    })
    writing = next.catch(() => undefined)
    return next
  }
}

function sameList(a: readonly string[], b: readonly string[]) {
  const left = new Set(a)
  const right = new Set(b)
  return left.size === right.size && [...left].every((name) => right.has(name))
}

/** The team roles directory groups give. Without the admin's leave, a group gives at most operator. */
async function directoryGrants(store: DirectoryStore.Store, allowAdmin: boolean) {
  const groups = new Map((await store.groups()).map((group) => [group.id, group]))
  return (await store.members()).flatMap(({ groupID, userID }) => {
    const group = groups.get(groupID)
    if (!group?.teamID || !group.role) return []
    return [{ teamID: group.teamID, userID, role: group.role === "admin" && !allowAdmin ? "operator" : group.role }]
  })
}
