export * as Builder from "./builder"

import { AsyncLocalStorage } from "node:async_hooks"

/** Default max characters for a registry prompt body when settings do not set `registry.promptMaxChars`. */
export const DEFAULT_PROMPT_MAX_CHARS = 100_000

import type { Agent } from "@xone/agent/agent"
import { Redact } from "@xone/agent/redact"
import { AgentSpec } from "@xone/agent/agent-spec"
import type { Config } from "@xone/agent/config"
import { Engine } from "@xone/agent/engine"
import { Guard } from "@xone/agent/guard"
import { Guardrail } from "@xone/agent/guardrail"
import { Host } from "@xone/agent/host"
import { AnthropicModel } from "@xone/agent/model/anthropic"
import { Compaction } from "@xone/agent/compaction"
import { ModelCapabilities } from "@xone/agent/model/capabilities"
import { Input } from "@xone/agent/input"
import { Model } from "@xone/agent/model"
import { OpenAIModel } from "@xone/agent/model/openai"
import { RetryModel } from "@xone/agent/model/retry"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { PermissionPolicy } from "@xone/agent/permission/policy"
import { Prompts } from "@xone/agent/prompts"
import { Queue } from "@xone/agent/queue"
import { Store } from "@xone/agent/store"
import { Tool } from "@xone/agent/tool"
import type { Agent as AgentContract } from "@xone/contracts/agent"
import type { AgentPreview } from "@xone/contracts/agent-preview"
import { AgentSuggestion as AgentSuggestionContract } from "@xone/contracts/agent-suggestion"
import { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import { AgentRelease } from "@xone/contracts/agent-release"
import { AgentTest } from "@xone/contracts/agent-test"
import { Api } from "@xone/contracts/api"
import { Change } from "@xone/contracts/change"
import type { Completion as CompletionContract } from "@xone/contracts/completion"
import type { Audit } from "@xone/contracts/audit"
import type { Auth } from "@xone/contracts/auth"
import type { Catalog } from "@xone/contracts/catalog"
import type { Connection } from "@xone/contracts/connection"
import type { Event } from "@xone/contracts/event"
import { Id } from "@xone/contracts/id"
import { Inputs } from "@xone/contracts/inputs"
import { Knowledge } from "@xone/contracts/knowledge"
import { Manifest } from "@xone/contracts/manifest"
import { Marketplace } from "@xone/contracts/marketplace"
import type { ModelChoice } from "@xone/contracts/model-choice"
import { Memory } from "@xone/contracts/memory"
import type { OpenApi as OpenApiContract } from "@xone/contracts/openapi"
import type { Permission } from "@xone/contracts/permission"
import type { Preferences } from "@xone/contracts/preferences"
import { Provider } from "@xone/contracts/provider"
import type { ProviderSwitch as ProviderSwitchContract } from "@xone/contracts/provider-switch"
import { Registry } from "@xone/contracts/registry"
import { Release as ReleaseContract } from "@xone/contracts/release"
import type { RunAudit as RunAuditContract } from "@xone/contracts/run-audit"
import type { Run } from "@xone/contracts/run"
import { Score } from "@xone/contracts/score"
import { Secret } from "@xone/contracts/secret"
import type { Session } from "@xone/contracts/session"
import { Settings } from "@xone/contracts/settings"
import { TokenUsage } from "@xone/contracts/token-usage"
import { Toolbox } from "@xone/contracts/toolbox"
import { ToolboxReview } from "@xone/contracts/toolbox-review"
import { Trigger } from "@xone/contracts/trigger"
import { Usage } from "@xone/contracts/usage"
import { Webhook } from "@xone/contracts/webhook"
import { Integration } from "@xone/contracts/integration"
import { HttpRequest } from "@xone/tools/http-request"
import { Native } from "@xone/tools/native"

import { Access } from "./access"
import { AgentTestAssertions } from "./agent-test-assertions"
import { AgentTestConversation } from "./agent-test-conversation"
import { AgentTestIsolation } from "./agent-test-isolation"
import { AgentTestStore } from "./agent-test-store"
import { AgentTestTrials } from "./agent-test-trials"
import { AgentSuggestions } from "./agent-suggestion"
import { CaseDrafts } from "./case-drafts"
import { ChangeStore } from "./change-store"
import { Definitions } from "./domains/definitions"
import { AgentStore } from "./agent-store"
import { AgentPreviewEstimate } from "./agent-preview"
import type { Artifacts } from "./artifacts"
import { AuditReport } from "./audit"
import { ConnectionStore } from "./connection-store"
import { AuditStore } from "./audit-store"
import type { IdentityStore } from "./identity-store"
import { Extract } from "./extract"
import { FileStore } from "./file-store"
import { SkillFiles } from "./file-store/skill-files"
import { Hash } from "./hash"
import { Latest } from "./latest"
import { KnowledgeBases } from "./knowledge-bases"
import { MemorySemantic } from "./memory-semantic"
import { KnowledgeStore } from "./knowledge-store"
import { ManifestExport } from "./manifest-export"
import { ManifestImport } from "./manifest-import"
import { PluginExport } from "./plugin-export"
import { PluginImport } from "./plugin-import"
import { MarketplaceCatalog } from "./marketplace"
import { Connections } from "./connections"
import { Toolboxes } from "./toolboxes"
import { conflictFields, inUse, isActor, message, redactText, zodErrors } from "./domains/shared"
import { McpServers } from "./mcp-servers"
import { OpenUI } from "./openui"
import { MemoryPolicy } from "./memory-policy"
import { MemoryStore } from "./memory-store"
import { RegistryStore } from "./registry-store"
import { ProviderStore } from "./provider-store"
import { RateLimit } from "./rate-limit"
import { Release } from "./release"
import { Routing } from "./routing"
import { ProviderSwitch } from "./provider-switch"
import { ReleaseGate } from "./release-gate"
import { RunAudit } from "./run-audit"
import { Completion } from "./completion"
import { PastScoring } from "./past-scoring"
import { Sampling } from "./sampling"
import { Revision } from "./revision"
import { ScoreStore } from "./score-store"
import { Scoring } from "./scoring"
import { SecretBox } from "./secret-box"
import { SecretStore } from "./secret-store"
import { Secrets } from "./secrets"
import { ToolboxChanges } from "./toolbox-changes"
import { ToolboxStore } from "./toolbox-store"
import { TriggerSignature } from "./trigger-signature"
import { Webhooks } from "./webhooks"
import { Integrations } from "./integrations"
import { TriggerStore } from "./trigger-store"
import { Tokens } from "./trigger-store/tokens"
import { WorkspaceStore } from "./workspace-store"
import { Workspaces } from "./workspaces"

type CompiledInfo = Extract<AgentSpec.Compiled, { agent: Agent.Info }> & {
  ceilingSource: AgentContract.Effective["ceiling"]
}

/** What a release froze that the engine reads when a run starts, carried on its compiled agent. */
type ReleasedAgent = Agent.Info & {
  release?: Pick<ReleaseContract.Platform, "maxTokens" | "compaction" | "toolOutputMaxChars" | "repeatLimit">
}

type AgentSelector =
  | number
  | "draft"
  | {
      label?: string
      version?: number
      draft?: boolean
      /** Policy versions to keep while prompts, skills and other parts follow their live labels. */
      policyPins?: Run.PartPin[]
    }

export interface Options {
  /** Runs, their events and sessions. The caller opens every store and closes it. */
  runs: Store.Store
  agents: AgentStore.Store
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
  /** The account log, whose MCP sign-in events the auth audit export includes. */
  identityEvents?: () => Promise<IdentityStore.StoredAuthEvent[]>
  /** Workspace, team, and membership storage. Defaults to memory. */
  workspaceStore?: WorkspaceStore.Store
  /** Accounts used to backfill the default workspace. */
  listAccounts?: () => Promise<
    { id: string; name: string; email: string; role: Auth.Role; disabled: boolean; service?: boolean }[]
  >
  /** In place of the model the config names, for tests. */
  model?: Model.Info
  /** In place of the configured embedding model, for tests. */
  embedder?: Model.Embedder
  /** Reads workspace attachments referenced by runs and model content parts. */
  attachments?: Model.AttachmentSource
  /** Receives lifecycle audit entries for deprecate, yank and undeprecate operations. */
  lifecycleAudit?: AuditReport.LifecycleSink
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
      ["create", "update", "saveDraft", "remove", "publish", "promote", "saveMaintainers", "saveChangeRequest"],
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
  { detail: Toolbox.Detail; diff: ToolboxSyncDiff } | { errors: Toolbox.FieldError[] } | { conflict: Toolbox.Conflict }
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

type PersonCaller = Extract<RunCaller, { actor: Auth.Actor }>

/** What a caller may choose about a run. */
export type RunRequest = Pick<
  Engine.StartInput,
  "task" | "inputs" | "agentID" | "label" | "version" | "draft" | "expectedDraftRevision" | "sessionID" | "attachments"
> & {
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
   * "would this run?". Throws `Access.ForbiddenError`, `Access.SessionNotFoundError`, `Access.NotPublishedError`,
   * `Access.SelectorConflictError`, or the engine's `ConflictError`, `InputError` and `StaleDraftError`.
   */
  admitRun(caller: RunCaller, request: RunRequest): Promise<Admission>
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
    create(input: AgentSpecContract.Input, actor?: Auth.Actor): Promise<Saved>
    /** Proposes a spec, tools and test cases from a description, limited to what the actor can use. Saves nothing. */
    suggest(
      input: AgentSuggestionContract.Input,
      actor?: Auth.Actor,
    ): Promise<AgentSuggestionContract.Info | { errors: FieldError[] }>
    /** Saves an agent with no published version. Refuses toolboxes and knowledge bases the actor cannot use. */
    createDraft(input: AgentSpecContract.Input, actor?: Auth.Actor): Promise<Saved>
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
    ): AgentSpecContract.ChangeRequest[] | undefined
    change(id: string, changeID: string, actor?: Auth.Actor): AgentSpecContract.ChangeRequest | undefined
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
  agentTests: {
    /** Undefined when there is no such agent. */
    /** Draft cases from the agent's prompt and the knowledge the actor's runs could read. Saves nothing. */
    generate(
      agentID: string,
      input: AgentTest.GenerateInput,
      actor?: Auth.Actor,
    ): Promise<AgentTest.Drafts | { errors: FieldError[] } | undefined>
    list(agentID: string): Promise<AgentTest.Case[] | undefined>
    get(agentID: string, caseID: string): Promise<AgentTest.Case | undefined>
    create(agentID: string, input: AgentTest.CaseInput): Promise<AgentTest.Case | { errors: FieldError[] } | undefined>
    /** Undefined when there is no such case on that agent. */
    update(
      agentID: string,
      caseID: string,
      input: AgentTest.CaseInput,
    ): Promise<AgentTest.Case | { errors: FieldError[] } | undefined>
    /** False when there is no such case on that agent. */
    remove(agentID: string, caseID: string): Promise<boolean>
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
    ): Promise<AgentTest.Run | { errors: FieldError[] } | undefined>
    /** Newest first. Undefined when there is no such agent or case. */
    runs(agentID: string, caseID: string): Promise<AgentTest.Run[] | undefined>
    getRun(agentID: string, runID: string): Promise<AgentTest.Run | undefined>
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
  workspaces: Workspaces.Service
  /** The agent a session or run without one would use. */
  defaultAgentID(): string | undefined
  /**
   * One run and what it delegated, explained without its inputs or payloads, as the actor may read it now. Undefined
   * when there is no such run or it is not theirs.
   */
  auditRun(runID: string, actor: Auth.Actor): Promise<RunAuditContract.Info | undefined>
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
  /** Lifecycle audit entries recorded by this builder, oldest first. */
  auditToolboxLifecycle(): AuditReport.LifecycleEntry[]
  /** Admin auth audit export from the append-only auth audit store. */
  auditAuth(query?: Audit.AuthQuery): Promise<Audit.AuthExport>
  /** Admin configuration audit export from the append-only audit store. */
  auditConfig(query?: Audit.ConfigQuery): Promise<Audit.ConfigExport>
  catalogTools(query?: Catalog.Query, actor?: Auth.Actor): Catalog.Tool[]
  catalogCategories(actor?: Auth.Actor, workspaceID?: string): Catalog.CategoryCount[]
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
  ) => auditStore.appendConfig({ type, actor, target, version, hash })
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
  const { specs, specRevisions, agentMaintainers, agentVersionRecords, agentLabels, agentRouting, agentChanges } =
    agentMaps
  const registryMaps = await Definitions.registry(options.registry)
  const { items, itemRevisions, itemMaintainers, itemHistory, itemVersions, deprecatedVersions } = registryMaps
  const { registryChanges, labelGates } = registryMaps
  const routingRandom = options.random ?? Math.random
  const withItemRevision = (item: Registry.Item, revision: number): Registry.Item =>
    ({ ...item, revision }) as Registry.Item

  const configState = await options.registry.state()
  const state: {
    ceiling: string | null
    ceilingRevision: number
    settings: Settings.Info
    settingsRevision: number
    preferences: Preferences.Info
    preferencesRevision: number
  } = {
    ceiling: configState.ceiling.value,
    ceilingRevision: configState.ceiling.revision,
    settings: configState.settings.value,
    settingsRevision: configState.settings.revision,
    preferences: configState.preferences.value,
    preferencesRevision: configState.preferences.revision,
  }
  const approvedInternalHosts = () => state.settings.egress.approvedInternalHosts
  const isAdminOwner = options.isAdminOwner ?? (() => true)
  const effectiveEnvFallback = (ownerID: string | null, envFallback: boolean) =>
    Secrets.envFallbackAllowed(ownerID, envFallback, isAdminOwner)
  const authorizeRunAs =
    options.authorizeRunAs ??
    (async (actorID: string, runAs: string) =>
      actorID === runAs ? undefined : "runAs must be yourself, a user who granted you run-as, or a service account")
  /** Not revoked, not expired, and its creator may still run as its user. */
  const liveKey = async (key: Trigger.Key) =>
    key.revokedAt === null &&
    (key.expiresAt === null || Date.parse(key.expiresAt) > Date.now()) &&
    !(await authorizeRunAs(key.createdBy, key.runAs))
  const triggerRunAsError = async (trigger: Trigger.Info) => {
    if (trigger.runAsBy === undefined) return "Trigger has no recorded run-as authority; save it again"
    return (await authorizeRunAs(trigger.runAsBy, trigger.runAs)) ?? runAsWorkspaceError(trigger.agentID, trigger.runAs)
  }
  const sessionScoped = new AsyncLocalStorage<{ runID: string }>()
  const runSecrets = new Map<string, string[]>()
  const secretNames = () => [
    ...state.settings.registry.allowEnv,
    ...[...toolboxVersions.values()]
      .flat()
      .filter((version) => effectiveEnvFallback(version.ownerID, version.envFallback))
      .flatMap((version) => version.spec.sources)
      .flatMap((source) =>
        source.type === "api" || source.type === "openapi"
          ? source.credentials.map((credential) => credential.secret)
          : [],
      ),
    ...[...connectionRecords.values()].flatMap((record) => {
      if (!record.secret || !record.envFallback) return []
      const head = toolboxHeads.get(record.toolboxID)
      return head && effectiveEnvFallback(head.ownerID, head.envFallback) ? [record.secret] : []
    }),
  ]
  const secretStore = options.secretStore
  // Every write goes through this: the API, the agent's memory tool and background extraction.
  const semanticMemory = MemorySemantic.create({
    store: options.memoryStore ?? MemoryStore.memory(),
    embedder: options.memoryEmbedder,
    embedding: () => state.settings.memory.embedding,
    provider: (id) => {
      const record = providerRecords.get(id)
      const apiKey = providerKeys.get(id)
      return record && apiKey !== undefined ? { baseUrl: record.info.baseUrl, apiKey } : undefined
    },
  })
  const memoryStore = MemoryPolicy.guarded(semanticMemory.store, {
    keys: () => state.settings.memory.preferenceKeys,
    guards: () => [
      ...state.settings.guardrails.flatMap((id) => {
        const item = items.get(id)
        return item?.kind === "guardrail" ? [compileGuardrail(item, itemVersions.get(id) ?? 1)] : []
      }),
      ...Guardrail.memoryDefaults(redactionValues),
    ],
  })
  /** When the conversation turn behind a run began; a sub-agent's run belongs to its parent's turn. */
  const turnStartedAt = async (runID: string): Promise<string | undefined> => {
    const run = await options.runs.get(runID)
    return run?.parentRunID ? turnStartedAt(run.parentRunID) : run?.createdAt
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
    resolveSecret: resolveGuardrailSecret,
    provider: (id) => {
      const record = providerRecords.get(id)
      const apiKey = providerKeys.get(id)
      return record && apiKey !== undefined ? { baseUrl: record.info.baseUrl, apiKey } : undefined
    },
    currentProvider: (id) => currentProvider(id),
    removalBlocked: (id) => {
      const users = [
        ...new Set([
          ...[...specs.values()].filter((spec) => (spec.knowledgeBases ?? []).includes(id)),
          ...releaseUsersOf(id),
        ]),
      ]
      return users.length ? inUse(["id"], "Used by", users) : undefined
    },
    serialize,
    refresh,
    zodErrors,
    hidden: (baseID, actor) => workspaceRef.current?.hides("knowledge", baseID, actor) ?? false,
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
  const readableKnowledge = Access.canRetrieveKnowledge
  const secretBox = options.secretKeyring ? await SecretBox.create(options.secretKeyring) : undefined
  const providerStore = options.providers
  const triggerStore = options.triggers ?? TriggerStore.memory()
  const integrations = Integrations.create({
    store: triggerStore,
    engine: () => host.engine,
    artifacts: options.artifacts,
    outputSchema: (agentID, version) => versionRecordOfAgent(agentID, version)?.spec.io?.output?.schema,
  })
  const scoreStore = options.scores ?? ScoreStore.memory()
  const rateLimit = options.rateLimit ?? RateLimit.memory()
  const agentTestStore = options.agentTests ?? AgentTestStore.memory()
  /** Agent test runs execute one at a time so concurrent callers never interleave scripted model replies. */
  let agentTestQueue: Promise<unknown> = Promise.resolve()
  const scoreListeners = new Set<(score: Score.Info) => void>()
  const scoringQueue = Queue.create()
  const scoringScheduled = new Set<string>()
  const providerRecords = new Map<string, ProviderStore.Record>()
  const providerRevisions = new Map<string, number>()
  const providerKeys = new Map<string, string>()
  const providerKeyErrors = new Map<string, string>()
  const classifierModels = new Map<string, Model.Info>()
  /** Values resolved for HTTP guardrail credentials, kept for redacting records, events and test results. */
  const guardrailSecrets = new Map<string, string>()
  const webhookSecrets = new Map<string, string>()
  /** The provider's key, or why it has none. Nothing is stored, so callers can apply it together with its record. */
  const openProvider = async (record: ProviderStore.Record): Promise<{ key: string } | { error: string }> => {
    const { name, id } = record.info
    if (!secretBox)
      return { error: `The API key for model provider '${name}' cannot be decrypted: no secret keyring is configured` }
    return secretBox.open(id, "API_KEY", record.sealed, "provider-key").then(
      (key) => ({ key }),
      (cause: unknown) => ({
        error: `The API key for model provider '${name}' could not be decrypted: ${message(cause)}`,
      }),
    )
  }
  /** Moves on every provider write this process applies to the maps below. */
  let providerWrites = 0
  const setProvider = (entry: Revision.Entry<ProviderStore.Record>, opened: { key: string } | { error: string }) => {
    const { id } = entry.value.info
    providerRecords.set(id, entry.value)
    providerRevisions.set(id, entry.revision)
    providerKeys.delete(id)
    providerKeyErrors.delete(id)
    if ("key" in opened) providerKeys.set(id, opened.key)
    else providerKeyErrors.set(id, opened.error)
  }
  const forgetProvider = (id: string) => {
    providerRecords.delete(id)
    providerRevisions.delete(id)
    providerKeys.delete(id)
    providerKeyErrors.delete(id)
  }
  /** Loads what other processes changed; true when something did. */
  const refreshProviders = Latest.loader({
    writes: () => providerWrites,
    load: async () => {
      const entries = await providerStore.entries()
      const changed = entries.filter((entry) => providerRevisions.get(entry.value.info.id) !== entry.revision)
      return {
        entries,
        opened: await Promise.all(changed.map(async (entry) => ({ entry, key: await openProvider(entry.value) }))),
      }
    },
    apply: ({ entries, opened }) => {
      const stored = new Set(entries.map((entry) => entry.value.info.id))
      const removed = [...providerRecords.keys()].filter((id) => !stored.has(id))
      removed.forEach(forgetProvider)
      opened.forEach((item) => setProvider(item.entry, item.key))
      return removed.length > 0 || opened.length > 0
    },
  })
  await refreshProviders()
  /** The provider as stored now. Every model call asks, so a key replaced or removed anywhere is not used again. */
  const currentProvider = async (id: string) => {
    const name = providerRecords.get(id)?.info.name ?? id
    if (await refreshProviders()) refresh()
    const record = providerRecords.get(id)
    if (!record) throw new Model.Error("auth", `Model provider '${name}' was removed.`)
    const apiKey = providerKeys.get(id)
    if (apiKey === undefined)
      throw new Model.Error(
        "auth",
        providerKeyErrors.get(id) ?? `The API key for model provider '${name}' is unavailable.`,
      )
    const { kind, baseUrl } = record.info
    return { kind, apiKey, ...(baseUrl === undefined ? {} : { baseURL: baseUrl }) }
  }
  const secretPlaintexts = new Map<string, string>()
  const secretErrors = new Map<string, string>()
  const secretMetadata = new Map<string, { ownerID: string; name: string; updatedAt: string }>()
  const secretRevisions = new Map<string, number>()
  const secretCreated = new Map<string, string>()
  const secretKey = (ownerID: string, name: string) => `${ownerID}:${name}`
  const secretCiphertexts = new Map<string, string>()
  const sealedID = (sealed: SecretBox.Sealed) => `${sealed.keyID}:${sealed.nonce}:${sealed.ciphertext}`
  const openSecret = async (record: SecretStore.Record): Promise<{ value: string } | { error: string }> => {
    if (!secretBox) return { error: `Secret '${record.name}' cannot be decrypted: no secret keyring is configured` }
    return secretBox.open(record.ownerID, record.name, record.sealed, "user-secret").then(
      (value) => ({ value }),
      (cause: unknown) => ({ error: message(cause) }),
    )
  }
  /** Moves on every secret write this process applies to the maps above. */
  let secretWrites = 0
  const setSecret = (entry: Revision.Entry<SecretStore.Record>, opened: { value: string } | { error: string }) => {
    const record = entry.value
    const key = secretKey(record.ownerID, record.name)
    secretRevisions.set(key, entry.revision)
    secretCreated.set(key, record.createdAt)
    secretMetadata.set(key, { ownerID: record.ownerID, name: record.name, updatedAt: record.updatedAt })
    secretCiphertexts.set(key, sealedID(record.sealed))
    secretPlaintexts.delete(key)
    secretErrors.delete(key)
    if ("value" in opened) secretPlaintexts.set(key, opened.value)
    else secretErrors.set(key, opened.error)
  }
  const forgetSecret = (key: string) => {
    secretRevisions.delete(key)
    secretCreated.delete(key)
    secretPlaintexts.delete(key)
    secretErrors.delete(key)
    secretMetadata.delete(key)
    secretCiphertexts.delete(key)
  }
  /** Loads what other processes changed; unchanged secrets are not decrypted again. */
  const refreshSecrets = Latest.loader({
    writes: () => secretWrites,
    load: async () => {
      const entries = await secretStore.entries()
      const changed = entries.filter((entry) => {
        const key = secretKey(entry.value.ownerID, entry.value.name)
        return (
          secretRevisions.get(key) !== entry.revision || secretCiphertexts.get(key) !== sealedID(entry.value.sealed)
        )
      })
      return {
        entries,
        opened: await Promise.all(changed.map(async (entry) => ({ entry, value: await openSecret(entry.value) }))),
      }
    },
    apply: ({ entries, opened }) => {
      const stored = new Set(entries.map((entry) => secretKey(entry.value.ownerID, entry.value.name)))
      for (const key of [...secretRevisions.keys()]) if (!stored.has(key)) forgetSecret(key)
      opened.forEach((item) => setSecret(item.entry, item.value))
    },
  })
  /** Before a value is sent: one replaced or deleted anywhere is never used from memory. */
  async function syncSecret(ownerID: string | null, name: string) {
    if (ownerID === null) return
    const key = secretKey(ownerID, name)
    const record = await secretStore.get(ownerID, name)
    if (!record) return void (await refreshSecrets())
    if (secretCiphertexts.get(key) !== sealedID(record.sealed)) await refreshSecrets()
    const now = Date.now()
    if (record.lastUsedAt !== undefined && now - Date.parse(record.lastUsedAt) < 3_600_000) return
    await secretStore.touch(ownerID, name, new Date(now).toISOString())
  }
  await refreshSecrets()
  const envResolver = options.secrets ?? Secrets.fromEnv(options.env ?? {}, secretNames)
  const secrets = Secrets.scoped(
    envResolver,
    {
      get(ownerID, name) {
        if (ownerID === null) return undefined
        const key = secretKey(ownerID, name)
        const value = secretPlaintexts.get(key)
        if (value !== undefined) return { value }
        const error = secretErrors.get(key)
        return error === undefined ? undefined : { error }
      },
      valuesFor(ownerID) {
        const prefix = `${ownerID}:`
        return [...secretPlaintexts.entries()].filter(([key]) => key.startsWith(prefix)).map(([, value]) => value)
      },
    },
    {
      get(workspaceID, name) {
        return workspaceRef.current?.secretValue(workspaceID, name)
      },
    },
  )
  const redactionValues = () =>
    [
      ...new Set([
        ...secrets.values(),
        ...providerKeys.values(),
        ...guardrailSecrets.values(),
        ...webhookSecrets.values(),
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
  })
  const { connectionRecords, refreshConnections, unwatchConnections, pickConnection, connectionState } = connections
  /** Resolves one webhook target's signing secret from the server resolver, then the environment. */
  async function resolveWebhookSecret(name: string) {
    let value: string | undefined
    if (options.resolveSecret) {
      try {
        value = await options.resolveSecret(name)
      } catch {
        value = undefined
      }
    }
    if (value === undefined || value.length === 0) {
      try {
        value = envResolver.resolve(name)
      } catch {
        value = undefined
      }
    }
    if (value === undefined || value.length === 0) {
      webhookSecrets.delete(name)
      return undefined
    }
    webhookSecrets.set(name, value)
    return value
  }

  /**
   * Delivers one signed publish or label-move fact to every matching admin-configured target. Delivery is
   * best-effort: failures never fail or roll back the publish or label move, and no secret value is ever written to
   * the payload, headers, history or error text.
   */
  async function emitWebhook(fact: {
    event: Webhook.Event
    action: Webhook.Action
    itemID: string
    kind: string
    name: string
    version: number
    label: string
    hash: string
    actor?: string
    from?: number
    reason?: string
  }) {
    try {
      const targets = (state.settings.webhooks?.targets ?? []).filter((target) => Webhook.matches(target, fact.event))
      if (!targets.length) return
      const payload = Webhook.Payload.parse({
        event: fact.event,
        type: fact.event,
        action: fact.action,
        item: { id: fact.itemID, kind: fact.kind, name: fact.name },
        itemID: fact.itemID,
        kind: fact.kind,
        name: fact.name,
        version: fact.version,
        label: fact.label,
        hash: fact.hash,
        time: new Date().toISOString(),
        ...(fact.actor === undefined ? {} : { actor: fact.actor }),
        ...(fact.from === undefined ? {} : { from: fact.from }),
        ...(fact.reason === undefined ? {} : { reason: fact.reason }),
      })
      const rawBody = Webhooks.encode(payload)
      const eventID = Id.create("webhookEvent")
      const timestamp = String(Math.floor(Date.now() / 1000))
      await Promise.allSettled(
        targets.map(async (target) => {
          const secretName = webhookSecretName(target)
          if (!secretName) return
          const secret = await resolveWebhookSecret(secretName)
          if (!secret) return
          const url = new URL(target.url)
          await HttpRequest.send({
            url,
            method: "POST",
            headers: Webhooks.headers(target, secret, fact.event, rawBody, eventID, timestamp),
            body: rawBody,
            policy: {
              allowHosts: [url.hostname],
              approvedInternalHosts: [...approvedInternalHosts(), url.hostname],
            },
            timeoutMs: options.webhookTimeoutMs ?? 5000,
            maxBytes: 8 * 1024,
            maxRedirects: 2,
          })
        }),
      )
    } catch {
      // Delivery is best-effort and never changes the outcome of a publish or label move.
    }
  }
  const mcp = McpServers.pool(
    options.env ?? {},
    () => state.settings.registry.allowEnv,
    () => redactionValues(),
    approvedInternalHosts,
    options.native.artifacts && ((file, context) => options.native.artifacts!.write(file, context)),
  )
  const toolboxes = await Toolboxes.create({
    options,
    settings: () => state.settings,
    agents: () => specs.values(),
    releaseUsersOf,
    ceiling,
    refresh,
    serialize,
    mcp,
    secrets,
    syncSecret,
    effectiveEnvFallback,
    redactionValues,
    guardrailSecrets,
    runSecrets,
    sessionScoped,
    memoryStore,
    turnStartedAt,
    knowledge,
    approvedInternalHosts,
    connections,
    workspaceOf: (toolboxID) => workspaceRef.current?.workspaceOf("toolbox", toolboxID),
    hidden: (toolboxID, actor) => workspaceRef.current?.hides("toolbox", toolboxID, actor) ?? false,
    authorizeCreate: (actor) => void workspaceRef.current?.creationWorkspace(actor),
    authorizeWrite: (toolboxID, actor) => workspaceRef.current?.requireBuilder("toolbox", toolboxID, actor),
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
  const workspaces = await Workspaces.create({
    store: options.workspaceStore ?? WorkspaceStore.memory(),
    audit: auditStore,
    settings: () => state.settings,
    accounts: async () => (await options.listAccounts?.()) ?? [],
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
  const requireAutomation = (agentID: string, actor: Auth.Actor) => {
    if (!workspaces.mayManageAutomation(agentID, actor)) throw new Access.ForbiddenError("Admin role required")
  }
  /** Checked each time automation starts a run, so automation stops once its user left or the workspace closed. */
  async function runAsWorkspaceError(agentID: string, runAs: string) {
    if (!workspaces.enforced()) return undefined
    return requireRunAsMember(agentID, runAs).then(
      () => undefined,
      (cause: unknown) => {
        if (cause instanceof Access.ForbiddenError) return cause.message
        throw cause
      },
    )
  }
  const requireRunAsMember = async (agentID: string, runAs: string) => {
    if (!workspaces.enforced()) return
    workspaces.assertWritable(workspaces.workspaceOf("agent", agentID))
    const account = (await (options.listAccounts?.() ?? Promise.resolve([]))).find((item) => item.id === runAs)
    if (account?.role === "admin") return
    if (!workspaces.memberOfAgent(agentID, runAs))
      throw new Access.ForbiddenError("runAs must be a member of this workspace")
  }
  const compiled = new Map<string, CompiledInfo>()
  const pinnedCompiled = new Map<string, CompiledInfo | null>()
  /** What each compiled `route` selects from, so a preview can ask it about another region or role. */
  const routingTables = new WeakMap<NonNullable<Agent.Info["route"]>, Routing.Table>()
  const broken = new Map<string, FieldError[]>()
  const compileKey = (id: string, version: number | "draft") => `${id}:${version}`
  // Writes run one at a time, so a name check and its insert cannot interleave with another's.
  let writing: Promise<unknown> = Promise.resolve()
  let closed = false
  await migrateSkillFiles()
  refresh()

  type RegistryWithResolve = Agent.Registry & {
    get(id: string, selector?: AgentSelector): Agent.Info | undefined
    resolveAgent(id: string, selector?: AgentSelector): Promise<Agent.Info | undefined>
  }
  const registry: RegistryWithResolve = {
    get(id: string, selector?: AgentSelector) {
      const found = compiledFor(id, selector)
      return found && agentWithCurrentName(id, found.agent)
    },
    resolveAgent: (id, selector) => resolveAgentFor(id, selector),
    list: () =>
      [...specs.keys()].flatMap((id) => {
        const found = compiledFor(id)
        return found ? [agentWithCurrentName(id, found.agent)] : []
      }),
    default() {
      const primary = registry.list().filter((agent) => agent.mode !== "subagent")
      return primary.find((agent) => agent.name === state.settings.defaultAgent) ?? primary[0]
    },
    recover(info) {
      return restoreAgent(info)
    },
  }
  const runs: Store.Store = {
    ...options.runs,
    create: async (input) => {
      const values = await secretValuesForPins(input.pins, input.userID ?? null)
      runSecrets.set(input.id, values)
      const created = await options.runs.create(Redact.value(input, values) as Store.CreateInput)
      await workspaces.place("run", created.id, workspaces.workspaceOf("agent", created.agentID))
      return created
    },
    continueSession: async (input, previousRunID, title) => {
      const values = await secretValuesForPins(input.pins, input.userID ?? null)
      runSecrets.set(input.id, values)
      const created = await options.runs.continueSession(
        Redact.value(input, values) as Parameters<Store.Store["continueSession"]>[0],
        previousRunID,
        title === undefined ? undefined : Redact.text(title, values),
      )
      if (created) await workspaces.place("run", created.id, workspaces.workspaceOf("agent", created.agentID))
      return created
    },
    append: async (runID, input, owner) => {
      const values = await runSecretValues(runID)
      return options.runs.append(runID, Redact.value(input, values) as Event.Input, owner)
    },
    finish: async (runID, owner, outcome) => {
      const values = await runSecretValues(runID)
      const event = await options.runs.finish(runID, owner, Redact.value(outcome, values) as Store.Outcome)
      // The live stream was flushed before this, so nothing needs the run's plaintext values any more.
      runSecrets.delete(runID)
      if (event) {
        scheduleScoring(runID)
        sampling.completed(runID)
      }
      return event
    },
    saveResult: async (owner, input) => {
      const values = await runSecretValues(input.runID)
      return options.runs.saveResult(owner, Redact.value(input, values) as Store.ResultInput)
    },
    sendMessage: async (runID, message, liveSince) =>
      options.runs.sendMessage(runID, Redact.text(message, await runSecretValues(runID)), liveSince),
    relay: (signal) => options.runs.relay(signal),
    checkpoint: async (runID, snapshot, owner) => {
      const values = await runSecretValues(runID)
      const safe = Redact.value(snapshot, values) as Parameters<Store.Store["checkpoint"]>[1]
      return options.runs.checkpoint(runID, safe, owner)
    },
    createSession: async (input) => {
      const values = redactionValues()
      const created = await options.runs.createSession(
        Redact.value(input, values) as Parameters<Store.Store["createSession"]>[0],
      )
      await workspaces.place("session", created.id, workspaces.workspaceOf("agent", created.agentID))
      return created
    },
    getSession: async (sessionID) => {
      const session = await options.runs.getSession(sessionID)
      return session && withSessionLabel(session)
    },
    listSessions: async (query) => {
      const page = await options.runs.listSessions(query)
      if (!page.items.length) return page
      const labels = await options.agents.sessionLabels(page.items.map((session) => session.id))
      return {
        ...page,
        items: page.items.map((session) =>
          labels[session.id] === undefined ? session : { ...session, label: labels[session.id] },
        ),
      }
    },
    updateSession: async (sessionID, input) => {
      const values = redactionValues()
      const updated = await options.runs.updateSession(
        sessionID,
        Redact.value(input, values) as Parameters<Store.Store["updateSession"]>[1],
      )
      return updated && withSessionLabel(updated)
    },
    deleteSession: async (sessionID) => {
      const runIDs = (await options.runs.runs(sessionID)).map((run) => run.id)
      const deleted = await options.runs.deleteSession(sessionID)
      if (deleted) await options.agents.deleteSessionLabel(sessionID)
      if (deleted) await sampling.forget(runIDs)
      return deleted
    },
    renameSession: (sessionID, from, to) => {
      const values = redactionValues()
      return options.runs.renameSession(sessionID, Redact.text(from, values), Redact.text(to, values))
    },
  }
  async function withSessionLabel(session: Store.SessionRecord): Promise<Store.SessionRecord> {
    const label = await options.agents.sessionLabel(session.id)
    return label === undefined ? session : { ...session, label }
  }
  const ephemeral = Redact.ephemeral((runID) => runSecrets.get(runID) ?? redactionValues())
  /** Why a run may no longer make tool calls: whoever gave it its authority no longer has it. */
  async function authorizeCall(run: Run.Info, approvedBy?: string): Promise<string | undefined> {
    const user = run.userID === undefined ? undefined : await options.activeUser?.(run.userID)
    if (options.activeUser && run.userID !== undefined) {
      if (!user) return "The user of this run is no longer active."
      const maintainers = agentMaintainers.get(run.agentID) ?? []
      if (user.role !== "admin" && !workspaces.memberOfAgent(run.agentID, run.userID))
        return "The user of this run no longer belongs to its workspace."
      if (run.snapshot?.target.kind === "draft" && user.role !== "admin" && !maintainers.includes(run.userID))
        return "The user of this run may no longer run this agent's draft."
    }
    // Only the run's user or an admin may answer for it.
    if (options.activeUser && approvedBy !== undefined && approvedBy !== run.userID) {
      if ((await options.activeUser(approvedBy))?.role !== "admin")
        return "The person who approved this call may no longer approve it."
    }
    const keyID = run.origin?.kind === "agent_key" || run.origin?.kind === "a2a" ? run.origin.keyID : undefined
    if (keyID !== undefined) {
      const key = await triggerStore.getKey(keyID)
      const expired = !!key?.expiresAt && Date.parse(key.expiresAt) <= Date.now()
      if (!key || key.revokedAt !== null || expired || (await authorizeRunAs(key.createdBy, key.runAs)))
        return "The API key that started this run is no longer valid."
    }
    if (run.triggerID !== undefined) {
      const trigger = await triggerStore.get(run.triggerID)
      if (!trigger || trigger.runAs !== run.userID || (await triggerRunAsError(trigger)))
        return "The trigger that started this run no longer has the authority to."
    }
    return undefined
  }

  const host = Host.create(config, registry, {
    currentProvider,
    store: runs,
    authorize: authorizeCall,
    approveSwitch: async (input) =>
      ProviderSwitch.refusal({
        ...input,
        approvals: switchApprovals(),
        maxTokens:
          input.agent.maxOutputTokens ?? (input.agent as ReleasedAgent).release?.maxTokens ?? state.settings.maxTokens,
      }),
    model: options.model,
    workspaceFiles: async (runID) => {
      const artifacts = options.native.artifacts
      if (!artifacts) return []
      const files = artifacts.listWorkspace ? await artifacts.listWorkspace(runID) : await artifacts.list(runID)
      return files.map((file) => ({
        filename: file.filename,
        ...(file.mediaType === undefined ? {} : { mediaType: file.mediaType }),
      }))
    },
    memory: async ({ agent, userID, task, budgetChars, mode }) => {
      if (userID !== undefined && (await memoryStore.preferences(userID)).optedOut) return []
      const settings = agent.memory ?? Memory.DEFAULT_SETTINGS
      const sharedNamespace = Memory.sharedNamespace(agent.id)
      const shared =
        (settings.shared?.access ?? "none") === "none"
          ? []
          : await MemoryStore.recall(memoryStore, sharedNamespace, { task, budgetChars, mode })
      const used = shared.reduce((sum, entry) => sum + entry.text.length, 0)
      const personalNamespace = Memory.namespace(settings, {
        ...(userID === undefined ? {} : { userID }),
        agentID: agent.id,
      })
      const remaining = Math.max(0, budgetChars - used)
      const personal =
        personalNamespace && personalNamespace !== sharedNamespace
          ? await MemoryStore.recall(memoryStore, personalNamespace, { task, budgetChars: remaining, mode })
          : []
      return [
        ...shared.map((entry) => ({
          id: entry.id,
          text: Memory.promptText(entry),
          shared: true as const,
          pinned: entry.pinned,
        })),
        ...personal.map((entry) => ({ id: entry.id, text: Memory.promptText(entry), pinned: entry.pinned })),
      ]
    },
    settings: (agent?: Host.Choice): Host.Settings => {
      const base = { ...state.settings, ...(agent as ReleasedAgent | undefined)?.release }
      const switched = (agent as Agent.Info | undefined)?.approvedSwitch
      const fallbacks = (switched?.alternatives ?? agent?.fallbacks ?? []).flatMap((fallback) => {
        const record = providerRecords.get(fallback.provider)
        const apiKey = providerKeys.get(fallback.provider)
        if (!record || apiKey === undefined) return []
        const price = record.info.pricing?.[fallback.model]
        return [
          {
            kind: record.info.kind,
            api: record.info.api,
            providerID: fallback.provider,
            model: fallback.model,
            capabilities: ModelCapabilities.of(record.info, fallback.model),
            apiKey,
            ...(record.info.baseUrl ? { baseURL: record.info.baseUrl } : {}),
            ...(price ? { price } : {}),
          },
        ]
      })
      if (!agent?.provider) return base
      const record = providerRecords.get(agent.provider)
      const apiKey = providerKeys.get(agent.provider)
      const model = agent.model ?? record?.info.models[0]
      if (!record || apiKey === undefined || model === undefined) return base
      const price = record.info.pricing?.[model]
      return {
        ...base,
        provider: {
          kind: record.info.kind,
          api: record.info.api,
          providerID: agent.provider,
          model,
          capabilities: ModelCapabilities.of(record.info, model),
          apiKey,
          ...(record.info.baseUrl ? { baseURL: record.info.baseUrl } : {}),
          ...(price ? { price } : {}),
        },
        ...(fallbacks.length ? { fallbacks } : {}),
        ...(switched ? { approvedSwitch: true } : {}),
      }
    },
    ...(options.attachments ? { attachments: options.attachments } : {}),
    // The run's own list also holds its connections' tokens, which the store redacts.
    knownSecrets: (runID) => [...(runSecrets.get(runID) ?? []), ...redactionValues()],
    redactEphemeral: (runID, event) => ephemeral.redact(runID, event),
    flushEphemeral: (runID) => ephemeral.flush(runID),
  })

  let judgeSpend = { day: new Date().toISOString().slice(0, 10), cost: 0 }

  function judgeBudgetRemaining() {
    const day = new Date().toISOString().slice(0, 10)
    if (judgeSpend.day !== day) judgeSpend = { day, cost: 0 }
    return state.settings.scoring.budget - judgeSpend.cost
  }

  async function recordScore(score: Score.Info) {
    const saved = await scoreStore.create(score)
    for (const listener of scoreListeners) {
      try {
        listener(saved)
      } catch (cause) {
        console.error("A score listener failed:", cause)
      }
    }
    return saved
  }

  function agentVersionFor(run: Run.Info) {
    const pin = run.parts?.find((part) => part.kind === "agent" && part.id === run.agentID)
    return pin?.version ?? latestVersionOfAgent(run.agentID)?.version ?? 0
  }

  function scheduleScoring(runID: string) {
    if (scoringScheduled.has(runID)) return
    scoringScheduled.add(runID)
    void scoringQueue(runID, async () => {
      try {
        await scoreRun(runID)
      } catch (cause) {
        console.error(`Could not score run ${runID}:`, cause)
      } finally {
        scoringScheduled.delete(runID)
      }
    })
  }

  /** Scores a finished run on the background queue; failures never change the run. */
  async function scoreRun(runID: string) {
    const run = await options.runs.get(runID)
    if (!run || run.status === "running") return
    const pin = run.parts?.find((part) => part.kind === "agent" && part.id === run.agentID)
    const version = pin?.version ?? latestVersionOfAgent(run.agentID)?.version
    const record = version === undefined ? undefined : await options.agents.version(run.agentID, version)
    const spec = record?.spec ?? specs.get(run.agentID)
    const scorers = spec?.scoring?.scorers ?? []
    if (!spec || !scorers.length) return
    const events = await options.runs.events(runID)
    const messages = await options.runs.messages(runID)
    const existing = new Set(
      (await scoreStore.listByRun(runID)).filter((score) => score.source === "scorer").map((score) => score.scorerID),
    )
    const secrets = await runSecretValues(runID)
    for (const scorer of scorers) {
      if (existing.has(scorer.id) || !Scoring.shouldSample(run, scorer)) continue
      const check = scorer.check
      let outcome: Scoring.Outcome
      if (check.type === "judge") {
        if (judgeBudgetRemaining() <= 0) continue
        const model = host.modelFor(spec, check.model)
        const prompt = Scoring.judgeMessages({ run, events, messages, rubric: check.rubric, secrets })
        const request = { messages: prompt, outputSchema: Scoring.VERDICT_SCHEMA }
        const response = await model.generate(request).catch((cause: unknown) => {
          console.error(`Judge scorer '${scorer.id}' failed for run ${runID}:`, cause)
          return undefined
        })
        if (!response) continue
        judgeSpend = { ...judgeSpend, cost: judgeSpend.cost + (response.usage?.cost ?? 0) }
        // A cut-off verdict is no verdict: it is not scored.
        if (response.finishReason === "length") {
          console.error(`Judge scorer '${scorer.id}' reply for run ${runID} was cut off at the output limit.`)
          continue
        }
        const verdict = Scoring.parseVerdict(response.message.content ?? "")
        outcome = verdict ?? { value: 0, reason: "Judge returned an unreadable verdict" }
      } else if (check.type === "output_valid") {
        outcome = Scoring.outputValid(run)
      } else {
        outcome = Scoring.evaluateAssertion(check, run, events)
      }
      await recordScorerScore(run, scorer.id, outcome, secrets)
    }
  }

  function recordScorerScore(run: Run.Info, scorerID: string, outcome: Scoring.Outcome, secrets: readonly string[]) {
    return recordScore(
      Score.Info.parse({
        id: Id.create("score"),
        runID: run.id,
        agentID: run.agentID,
        agentVersion: agentVersionFor(run),
        scorerID,
        value: outcome.value,
        reason: Scoring.redactReason(outcome.reason, secrets),
        source: "scorer",
        createdAt: new Date().toISOString(),
      }),
    )
  }

  /** Only the named provider and model, and their price, so no fallback with another price can answer. */
  function pricedJudge(provider: string | undefined, model: string | undefined): Sampling.Judge | undefined {
    // A named provider that cannot be used must not silently become another one.
    const record = provider === undefined || !providerKeys.has(provider) ? undefined : providerRecords.get(provider)
    const name = model ?? record?.info.models[0]
    if (!provider || !record || !name) return undefined
    const price = record.info.pricing?.[name]
    return { model: host.modelFor({ provider }, name), ...(price ? { price } : {}) }
  }

  /** Requests that spend on past runs go one at a time, so two never pass the daily budget together. */
  const pastScoringQueue = Queue.create()

  async function scorePastRuns(
    agentID: string,
    raw: Score.RunsInput,
    actor?: Auth.Actor,
  ): Promise<Score.RunsResult | { errors: FieldError[] } | undefined> {
    const spec = specs.get(agentID)
    if (!spec) return undefined
    if (actor) requireAgentMaintainer(agentID, actor)
    const parsed = Score.RunsInput.safeParse(raw)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const input = parsed.data
    const scorer = spec.scoring?.scorers.find((entry) => entry.id === input.scorerID)
    if (!scorer) return { errors: [{ path: ["scorerID"], message: `The agent has no scorer '${input.scorerID}'` }] }
    const judge =
      scorer.check.type === "judge" ? pricedJudge(spec.provider, scorer.check.model ?? spec.model) : undefined
    const price = judge?.price
    // A cost limit cannot hold a call whose price is unknown.
    if (scorer.check.type === "judge" && !price)
      return {
        errors: [
          { path: ["scorerID"], message: "A judge needs a model provider on the agent with a price for its model" },
        ],
      }
    return pastScoringQueue("past", () =>
      PastScoring.score(
        {
          runs: options.runs,
          scores: (runID) => scoreStore.listByRun(runID),
          queue: scoringQueue,
          secrets: runSecretValues,
          record: recordScorerScore,
          budget: judgeBudgetRemaining,
          spend: (cost) => {
            // Rolls the day over before adding.
            judgeBudgetRemaining()
            judgeSpend = { ...judgeSpend, cost: judgeSpend.cost + cost }
          },
          maxTokens: () => state.settings.maxTokens,
        },
        {
          agentID,
          scorer,
          runIDs: input.runIDs,
          maxCost: input.maxCost,
          ...(judge && price ? { judge: { model: judge.model, price } } : {}),
          allowed: (run) => !actor || Access.canManage(run.userID ?? null, actor),
        },
      ),
    )
  }

  async function generateCases(
    agentID: string,
    raw: AgentTest.GenerateInput,
    actor?: Auth.Actor,
  ): Promise<AgentTest.Drafts | { errors: FieldError[] } | undefined> {
    const spec = specs.get(agentID)
    if (!spec) return undefined
    if (actor) requireAgentMaintainer(agentID, actor)
    const parsed = AgentTest.GenerateInput.safeParse(raw)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const { count } = parsed.data
    const agent = registry.get(agentID)
    const secrets = redactionValues()
    const excerpts = (await knowledge.excerpts(spec.knowledgeBases ?? [], actor?.id, CaseDrafts.EXCERPT_CHARS)).map(
      (excerpt) => ({ ...excerpt, text: redactText(excerpt.text, secrets) }),
    )
    const documents = [...new Set(excerpts.map((excerpt) => excerpt.document))]
    const tools = agent ? host.engine.toolNames(agent) : []
    const messages = CaseDrafts.messages(
      {
        description: redactText(spec.description ?? "", secrets),
        prompt: redactText(agent?.prompt ?? spec.prompt ?? "", secrets),
        tools,
        excerpts,
      },
      count,
    )
    const response = await host
      .modelFor(spec)
      .generate({ messages, outputSchema: CaseDrafts.SCHEMA, signal: AbortSignal.timeout(120_000) })
      .catch((cause: unknown) => ({ failed: redactText(message(cause), redactionValues()) }))
    if ("failed" in response) return { errors: [{ path: ["model"], message: response.failed }] }
    const judge = spec.provider !== undefined && providerKeys.has(spec.provider) ? spec.provider : undefined
    const drafts = CaseDrafts.parse(redactText(response.message.content ?? "", redactionValues()), {
      count,
      tools,
      documents,
      ...(judge ? { judge } : {}),
    })
    if (!drafts.length)
      return { errors: [{ path: ["model"], message: "The model returned no usable test case. Try again." }] }
    const cost = response.usage?.cost
    return AgentTest.Drafts.parse({ drafts, documents, ...(cost === undefined ? {} : { cost }) })
  }

  /** Published toolboxes and knowledge bases an agent of this author could use, as a suggestion may name them. */
  function usableResources(actor?: Auth.Actor) {
    const workspaceID = actor && workspaces.enforced() ? workspaces.targetWorkspace(actor) : undefined
    const inScope = (kind: WorkspaceStore.ResourceKind, id: string) =>
      workspaceID === undefined || workspaces.workspaceOf(kind, id) === workspaceID
    const tools = toolboxes.toolboxes.list(actor).flatMap((summary): AgentSuggestions.Toolbox[] => {
      if (!summary.enabled || summary.build === null || summary.yankedAt) return []
      if (!inScope("toolbox", summary.id)) return []
      const found = toolboxCatalog(summary.id, summary.build)
      if ("error" in found) return []
      const operations = found.tools.flatMap((tool) => {
        const operation = found.operations[tool.name]
        const risk = tool.risk ?? (tool.readOnly ? ("read" as const) : ("write" as const))
        return operation ? [{ operation, tool: tool.name, description: tool.description, risk }] : []
      })
      return operations.length
        ? [{ toolbox: summary.id, name: summary.name, version: summary.semver ?? summary.build, operations }]
        : []
    })
    const bases = [...knowledgeRecords.values()]
      .filter((base) => (!actor || readableKnowledge(base, actor.id)) && inScope("knowledge", base.id))
      .map((base) => ({ id: base.id, name: base.name, description: base.description }))
      .toSorted((a, b) => a.name.localeCompare(b.name))
    return { toolboxes: tools, knowledgeBases: bases }
  }

  async function suggestAgent(
    raw: AgentSuggestionContract.Input,
    actor?: Auth.Actor,
  ): Promise<AgentSuggestionContract.Info | { errors: FieldError[] }> {
    await refreshConnections()
    const parsed = AgentSuggestionContract.Input.safeParse(raw)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    if (actor) {
      if (!workspaces.enforced()) Access.requireAdmin(actor)
      else workspaces.creationWorkspace(actor)
    }
    const { provider } = parsed.data
    if (provider !== undefined && !providerKeys.has(provider))
      return { errors: [{ path: ["provider"], message: "That model provider cannot be used" }] }
    const secrets = redactionValues()
    const usable = usableResources(actor)
    const material = {
      description: redactText(parsed.data.description, secrets),
      toolboxes: usable.toolboxes.map((box) => ({
        ...box,
        operations: box.operations.map((entry) => ({
          ...entry,
          description: redactText(entry.description, secrets),
        })),
      })),
      knowledgeBases: usable.knowledgeBases.map((base) => ({
        ...base,
        description: redactText(base.description, secrets),
      })),
    }
    const response = await host
      .modelFor(provider === undefined ? {} : { provider })
      .generate({
        messages: AgentSuggestions.messages(material),
        outputSchema: AgentSuggestions.SCHEMA,
        signal: AbortSignal.timeout(120_000),
      })
      .catch((cause: unknown) => ({ failed: redactText(message(cause), redactionValues()) }))
    if ("failed" in response) return { errors: [{ path: ["model"], message: response.failed }] }
    const suggestion = AgentSuggestions.parse(redactText(response.message.content ?? "", redactionValues()), {
      ...material,
      taken: [...specs.values()].map((spec) => spec.name),
      ...(provider === undefined ? {} : { judge: provider }),
    })
    if (!suggestion) return { errors: [{ path: ["model"], message: "The model returned no usable draft. Try again." }] }
    const cost = response.usage?.cost
    return { ...suggestion, ...(cost === undefined ? {} : { cost }) }
  }

  /** Saves a new agent without publishing it, refusing toolboxes and knowledge bases the author cannot use. */
  async function createDraftAgent(input: AgentSpecContract.Input, actor?: Auth.Actor): Promise<Saved> {
    if (actor && workspaces.enforced()) workspaces.creationWorkspace(actor)
    const errors = !actor
      ? []
      : [
          ...input.tools.flatMap((ref, index) => {
            const head = "toolbox" in ref ? toolboxHeads.get(ref.toolbox) : undefined
            return head && !canReadHead(head, actor)
              ? [{ path: ["tools", index], message: `Unknown toolbox '${head.id}'` }]
              : []
          }),
          ...(input.knowledgeBases ?? []).flatMap((id, index) => {
            const base = knowledgeRecords.get(id)
            return base && readableKnowledge(base, actor.id)
              ? []
              : [{ path: ["knowledgeBases", index], message: `Unknown knowledge base '${id}'` }]
          }),
        ]
    return errors.length ? { errors } : saveAgent(input, undefined, actor, { publish: false })
  }

  const sampling = Sampling.create({
    store: scoreStore,
    runs: options.runs,
    policies: () => state.settings.scoring.sampling ?? [],
    spec: async (run) =>
      (await options.agents.version(run.agentID, agentVersionFor(run)))?.spec ?? specs.get(run.agentID),
    version: agentVersionFor,
    judge: (spec, policy) => {
      const name =
        (policy.check.type === "judge" ? policy.check.model : undefined) ??
        (policy.provider === undefined ? spec?.model : undefined)
      return pricedJudge(policy.provider ?? spec?.provider, name)
    },
    secrets: runSecretValues,
    ...(options.activeUser
      ? { active: async (userID: string) => (await options.activeUser?.(userID)) !== undefined }
      : {}),
  })

  const usageReport = async (query?: Usage.Query, actor?: Auth.Actor): Promise<Usage.Report> => {
    const parsed = Usage.Query.parse(query ?? {})
    const { groupBy } = parsed
    const listed =
      !actor || Access.isAdmin(actor)
        ? await runs.list(10_000)
        : workspaces.enforced()
          ? (await runs.list(10_000)).filter((run) => workspaces.mayAuditRun(run, actor))
          : await runs.listByUser(actor.id)
    const visibleRuns = new Set(
      workspaces.visible(
        "run",
        listed.map((run) => run.id),
        actor ?? { id: "", email: "", name: "", role: "admin" },
        parsed.workspaceID,
      ),
    )
    const all = actor ? listed.filter((run) => visibleRuns.has(run.id) || !workspaces.enforced()) : listed
    const source = parsed.origin === undefined ? all : all.filter((run) => run.origin?.kind === parsed.origin)
    const own = Store.ownUsage(source)
    const buckets = new Map<string, Usage.Row>()
    for (const run of source) {
      const key = groupBy === "user" ? (run.userID ?? "unowned") : groupBy === "agent" ? run.agentID : run.model
      const existing = buckets.get(key) ?? {
        key,
        ...(groupBy === "agent" ? { label: run.agent } : {}),
        runs: 0,
        usage: TokenUsage.empty(),
      }
      buckets.set(key, {
        ...existing,
        runs: existing.runs + 1,
        usage: TokenUsage.add(existing.usage, own.get(run.id) ?? TokenUsage.empty()),
      })
    }
    const rows = [...buckets.values()].toSorted(
      (a, b) => b.usage.cost - a.usage.cost || b.runs - a.runs || a.key.localeCompare(b.key),
    )
    return {
      groupBy,
      rows,
      totals: rows.reduce((sum, row) => TokenUsage.add(sum, row.usage), TokenUsage.empty()),
      generatedAt: new Date().toISOString(),
    }
  }

  const manifestItems: ManifestExport.ItemSource = {
    item: (id) => items.get(id),
    versions: (id) => options.registry.versions(id),
    version: (id, version) => options.registry.version(id, version),
    file: async (file) => {
      const blob = await options.files.get(SkillFiles.keys(file)[0])
      return blob ? new Uint8Array(await blob.arrayBuffer()) : undefined
    },
  }

  await knowledge.resume()
  semanticMemory.resume()

  const baseCreateSession = host.engine.createSession
  host.engine.createSession = async (input = {}, userID) => {
    const route = pickSessionRoute(input)
    const created = route
      ? await baseCreateSession({ ...input, version: route.version }, userID)
      : await baseCreateSession(input, userID)
    if (route) await options.agents.recordSessionLabel(created.id, route.label)
    return route ? { ...created, label: route.label } : created
  }

  return {
    ...host,
    workspaces,
    defaultAgentID: () => registry.default()?.id,
    scores: {
      listByAgent: (agentID) => scoreStore.listByAgent(agentID),
      listByRun: (runID) => scoreStore.listByRun(runID),
      labelsByAgent: (agentID) => scoreStore.labelsByAgent(agentID),
      scoreRuns: scorePastRuns,
      label: async (runID, scoreID, userID, input) => {
        const score = (await scoreStore.listByRun(runID)).find((entry) => entry.id === scoreID)
        if (score?.source !== "scorer") return undefined
        const { agentID, scorerID } = score
        const updatedAt = new Date().toISOString()
        return scoreStore.saveLabel({ scoreID, runID, agentID, scorerID, userID, verdict: input.verdict, updatedAt })
      },
      feedback: async (runID, input) => {
        const run = await options.runs.get(runID)
        if (!run || run.status === "running") return undefined
        const secrets = await runSecretValues(runID)
        const reason = input.reason?.trim() || (input.rating === "up" ? "Thumbs up" : "Thumbs down")
        return recordScore(
          Score.Info.parse({
            id: Id.create("score"),
            runID,
            agentID: run.agentID,
            agentVersion: agentVersionFor(run),
            scorerID: Score.FEEDBACK_SCORER_ID,
            value: input.rating === "up" ? 1 : 0,
            reason: Scoring.redactReason(reason, secrets),
            source: "user",
            createdAt: new Date().toISOString(),
          }),
        )
      },
      subscribe: (listener) => {
        scoreListeners.add(listener)
        return () => scoreListeners.delete(listener)
      },
    },
    agentReleases: {
      policy: async (agentID, actor) => {
        if (!specs.has(agentID)) return undefined
        if (actor) requireAgentRead(agentID, actor)
        return { policy: (await options.agents.releasePolicy(agentID)) ?? null }
      },
      setPolicy: (agentID, policy, actor) => serialize(() => setReleasePolicy(agentID, policy, actor)),
      compare: compareReleases,
      reports: async (agentID, actor) => {
        if (!specs.has(agentID)) return undefined
        if (actor) requireAgentRead(agentID, actor)
        return options.agents.releaseReports(agentID)
      },
      history: async (agentID, actor) => {
        if (!specs.has(agentID)) return undefined
        if (actor) requireAgentRead(agentID, actor)
        return options.agents.releaseHistory(agentID)
      },
    },
    evaluations: sampling,
    agentTests: {
      generate: generateCases,
      list: async (agentID) => (specs.has(agentID) ? agentTestStore.listCases(agentID) : undefined),
      get: (agentID, caseID) => agentTestStore.getCase(agentID, caseID),
      create: (agentID, input) =>
        serialize(async () => {
          if (!specs.has(agentID)) return undefined
          const parsed = AgentTest.CaseInput.safeParse(input)
          if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
          const referenceErrors = agentTestReferenceErrors(parsed.data)
          if (referenceErrors.length) return { errors: referenceErrors }
          const now = new Date().toISOString()
          return agentTestStore.createCase(
            AgentTest.Case.parse({
              ...parsed.data,
              id: Id.create("agentTest"),
              agentID,
              revision: 1,
              datasetRevision: 1,
              createdAt: now,
              updatedAt: now,
            }),
          )
        }),
      update: (agentID, caseID, input) =>
        serialize(async () => {
          const existing = await agentTestStore.getCase(agentID, caseID)
          if (!existing) return undefined
          const parsed = AgentTest.CaseInput.safeParse(input)
          if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
          const referenceErrors = agentTestReferenceErrors(parsed.data)
          if (referenceErrors.length) return { errors: referenceErrors }
          // An update replaces the case, so an optional field left out is removed.
          const { conversation, script, dataset, approvals, trials, passRate, ...kept } = existing
          return agentTestStore.updateCase(
            AgentTest.Case.parse({
              ...kept,
              ...parsed.data,
              revision: existing.revision + 1,
              datasetRevision:
                existing.datasetRevision + (datasetHash(parsed.data.dataset) === datasetHash(dataset) ? 0 : 1),
              updatedAt: new Date().toISOString(),
            }),
          )
        }),
      remove: (agentID, caseID) => serialize(() => agentTestStore.removeCase(agentID, caseID)),
      run: queueAgentTest,
      runs: async (agentID, caseID) => {
        if (!specs.has(agentID)) return undefined
        if (!(await agentTestStore.getCase(agentID, caseID))) return undefined
        return agentTestStore.listRuns(agentID, caseID)
      },
      getRun: (agentID, runID) => agentTestStore.getRun(agentID, runID),
    },
    usage: usageReport,
    memoryStore,
    memory: {
      listOwned: (userID, options) => memoryStore.listOwned(userID, options),
      getOwned: async (userID, memoryID) => {
        const current = await memoryStore.get(memoryID)
        return current && Memory.ownedNamespace(current.namespace, userID) ? current : undefined
      },
      approveOwned: async (userID, memoryID, input = {}) => {
        const owned = (await memoryStore.listOwned(userID)).find((entry) => entry.id === memoryID)
        if (!owned || owned.status !== "pending") return undefined
        return memoryStore.update(owned.namespace, memoryID, { status: "active", ...input })
      },
      updateOwned: async (userID, memoryID, input) => {
        const current = await memoryStore.get(memoryID)
        if (!current || !Memory.ownedNamespace(current.namespace, userID)) return undefined
        return memoryStore.update(current.namespace, memoryID, {
          ...input,
          source: { by: "user", userID },
        })
      },
      versionsOwned: async (userID, memoryID) => {
        const current = await memoryStore.get(memoryID)
        if (!current || !Memory.ownedNamespace(current.namespace, userID)) return undefined
        return memoryStore.versions(current.namespace, memoryID)
      },
      forgetOwned: async (userID, memoryID) => {
        const current = await memoryStore.get(memoryID)
        if (!current || !Memory.ownedNamespace(current.namespace, userID) || current.status === "invalid") return false
        const forgotten = await memoryStore.update(current.namespace, memoryID, {
          status: "invalid",
          source: { by: "user", userID },
        })
        return Boolean(forgotten)
      },
      purgeOwned: async (userID, memoryID) => {
        const current = await memoryStore.get(memoryID)
        if (!current || !Memory.ownedNamespace(current.namespace, userID)) return false
        return memoryStore.removeOwned(userID, memoryID)
      },
      removeOwned: (userID, memoryID) => memoryStore.removeOwned(userID, memoryID),
      exportOwned: async (userID) => {
        const owned = await memoryStore.listOwned(userID, { status: "all", includeInvalid: true })
        // A secret saved after the memory was written must still not leave with the export.
        const secretValues = [...redactionValues(), ...secrets.valuesFor(userID)]
        const clean = (memory: Memory.Info): Memory.Info => ({
          ...memory,
          text: Memory.redact(memory.text, secretValues),
          ...(memory.topic === undefined ? {} : { topic: Memory.redact(memory.topic, secretValues) }),
        })
        const memories = await Promise.all(
          owned.map(async (memory) => ({
            memory: clean(memory),
            versions: (await memoryStore.versions(memory.namespace, memory.id)).map(clean),
          })),
        )
        return { version: 1, exportedAt: new Date().toISOString(), memories }
      },
      settled: semanticMemory.settled,
      preferences: (userID) => memoryStore.preferences(userID),
      updatePreferences: (userID, input) => memoryStore.setPreferences(userID, input),
      purgeUser: (userID) => memoryStore.purgeUser(userID),
      purgeAllOwned: (userID) => memoryStore.purgeUser(userID, { keepOptOut: true }),
      listShared: async (agentID, actor) => {
        Access.requireSharedMemoryMaintainer(actor)
        return memoryStore.list(Memory.sharedNamespace(agentID))
      },
      statsShared: async (agentID, actor) => {
        Access.requireSharedMemoryMaintainer(actor)
        const all = await memoryStore.all()
        const scope = (specs.get(agentID)?.memory ?? Memory.DEFAULT_SETTINGS).scope
        const shared = all.filter((entry) => entry.namespace === Memory.sharedNamespace(agentID))
        const personal = all.filter((entry) => {
          if (!entry.namespace.startsWith("user:") || scope === "none") return false
          if (scope === "user") return !entry.namespace.includes("/agent:")
          return entry.namespace.endsWith(`/agent:${agentID}`)
        })
        const counts = async (records: Memory.Info[]): Promise<Memory.Counts> => {
          const revisions = await Promise.all(records.map((entry) => memoryStore.versions(entry.namespace, entry.id)))
          return {
            entries: records.length,
            active: records.filter((entry) => entry.status === "active").length,
            pending: records.filter((entry) => entry.status === "pending").length,
            invalid: records.filter((entry) => entry.status === "invalid").length,
            revisions: revisions.reduce((sum, list) => sum + list.length, 0),
            characters: records.reduce((sum, entry) => sum + entry.text.length, 0),
          }
        }
        return { shared: await counts(shared), personal: await counts(personal) }
      },
      createShared: async (agentID, input, actor) => {
        Access.requireSharedMemoryMaintainer(actor)
        const namespace = Memory.sharedNamespace(agentID)
        const source: Memory.Source = { by: "maintainer", userID: actor.id }
        if (input.memoryID !== undefined) {
          // Read before the entry, so an owner's later change of mind refuses the write.
          const asOf = new Date().toISOString()
          const personal = await memoryStore.get(input.memoryID)
          if (!personal || !personal.namespace.startsWith("user:") || personal.status !== "active") return undefined
          const sourceAgent = Memory.agentOfNamespace(personal.namespace)
          if (
            sourceAgent &&
            workspaces.enforced() &&
            workspaces.workspaceOf("agent", sourceAgent) !== workspaces.workspaceOf("agent", agentID)
          )
            return undefined
          if (!Memory.ownedNamespace(personal.namespace, actor.id) && !personal.shareable)
            throw new MemoryStore.Refused("no_consent")
          return memoryStore.save(namespace, personal.text, {
            kind: personal.kind,
            status: "active",
            source,
            asOf,
            subject: personal.namespace,
            pinned: personal.pinned,
            ...(personal.topic === undefined ? {} : { topic: personal.topic }),
            ...(personal.expiresAt === undefined ? {} : { expiresAt: personal.expiresAt }),
          })
        }
        if (input.text === undefined) return undefined
        return memoryStore.save(namespace, input.text, {
          kind: input.kind ?? "fact",
          status: input.status ?? "active",
          source,
          ...(input.topic === undefined ? {} : { topic: Memory.redact(input.topic) }),
          ...(input.expiresAt === undefined ? {} : { expiresAt: input.expiresAt }),
        })
      },
      updateShared: async (agentID, memoryID, input, actor) => {
        Access.requireSharedMemoryMaintainer(actor)
        return memoryStore.update(Memory.sharedNamespace(agentID), memoryID, {
          ...input,
          ...(input.topic === undefined || input.topic === null ? {} : { topic: Memory.redact(input.topic) }),
          source: { by: "maintainer", userID: actor.id },
        })
      },
      removeShared: async (agentID, memoryID, actor) => {
        Access.requireSharedMemoryMaintainer(actor)
        return memoryStore.remove(Memory.sharedNamespace(agentID), memoryID)
      },
    },
    knowledge: knowledge.api,
    admitRun,
    agents: {
      preview: (id, actor, expectedDraftRevision, routing) => previewAgent(id, actor, expectedDraftRevision, routing),
      runnable(id, actor) {
        const spec = specs.get(id)
        if (!spec) return undefined
        const published = (agentVersionRecords.get(id)?.length ?? 0) > 0
        if (!published && !(actor && Access.canMaintain(agentMaintainers.get(id) ?? [], actor))) return undefined
        const production = agentLabels.get(id)?.production
        const source = !published
          ? spec
          : production === undefined
            ? undefined
            : versionRecordOfAgent(id, production)?.spec
        const found = compiledFor(id)
        if (!source || !found || !withChildren(found.agent, source)) return undefined
        return { ...source, name: spec.name }
      },
      get(id, actor) {
        const spec = specs.get(id)
        if (!spec) return undefined
        if (actor && workspaces.hides("agent", id, actor)) return undefined
        if (actor) Access.requireAgentRead(agentMaintainers.get(id) ?? [], actor)
        const maintainers = agentMaintainerInfos(id)
        const key = compileKey(id, "draft")
        const revision = specRevisions.get(id) ?? 1
        const result = compiled.get(key)
        if (!result) {
          const routing = agentRouting.get(id) ?? {}
          return {
            spec,
            errors: broken.get(key) ?? [],
            revision,
            maintainers,
            ...(Object.keys(routing).length ? { routing: { ...routing } } : {}),
          }
        }
        const { agent, sources, ceilingSource, warnings } = result
        const errors = subagentCompiledErrors(spec)
        if (errors.length) return { spec, errors, revision, maintainers, ...(warnings.length ? { warnings } : {}) }
        const budget = agent.budget?.maxTokens
        const routing = agentRouting.get(id) ?? {}
        return {
          spec,
          errors: [],
          revision,
          maintainers,
          ...(warnings.length ? { warnings } : {}),
          ...(Object.keys(routing).length ? { routing: { ...routing } } : {}),
          effective: {
            ...sources,
            model: host.engine.modelFor(agent).id,
            tools: host.engine.toolNames(agent),
            riskSummary: riskSummary(agent),
            runTokenBudget: budget === undefined ? { source: "unset" } : { source: "agent", value: budget },
            // The configured completion limit is applied by Host's model, not by an injected model.
            ...(options.model
              ? {}
              : {
                  completionTokenLimit:
                    agent.maxOutputTokens === undefined
                      ? { value: state.settings.maxTokens, source: "server" }
                      : { value: agent.maxOutputTokens, source: "agent" },
                }),
            ceiling: ceilingSource,
          },
        }
      },
      list: (actor?: Auth.Actor, workspaceID?: string) =>
        [...specs.values()]
          .filter((spec) => !actor || workspaces.visible("agent", [spec.id], actor, workspaceID).includes(spec.id))
          .map((spec) => {
            const key = compileKey(spec.id, "draft")
            const warnings = compiled.get(key)?.warnings ?? []
            return {
              spec,
              errors: broken.get(key) ?? [],
              revision: specRevisions.get(spec.id) ?? 1,
              maintainers: agentMaintainerInfos(spec.id),
              ...(warnings.length ? { warnings } : {}),
            }
          })
          .toSorted((a, b) => a.spec.name.localeCompare(b.spec.name)),
      unlisted: (actor) =>
        [...specs.values()]
          .filter((spec) => !compiledFor(spec.id) && Access.canMaintain(agentMaintainers.get(spec.id) ?? [], actor))
          .map(({ id, name, description, mode, model, tools }) => ({
            id,
            name,
            description,
            mode,
            model: model ?? "",
            tools: tools.map((ref) => ("toolbox" in ref ? ref.toolbox : ref.mcp)),
          })),
      create: (input, actor) => serialize(() => saveAgent(input, undefined, actor)),
      suggest: suggestAgent,
      createDraft: (input, actor) => serialize(() => createDraftAgent(input, actor)),
      update: (id, input, actor) =>
        serialize(async () => {
          if (!specs.has(id)) return undefined
          if (actor) requireAgentMaintainer(id, actor)
          const expectedRevision = input.revision ?? specRevisions.get(id) ?? 0
          return saveAgent(input, { id, expectedRevision }, actor)
        }),
      draft: (id, actor) =>
        serialize(async () => {
          if (actor && workspaces.hides("agent", id, actor)) return undefined
          if (actor && specs.has(id)) requireAgentRead(id, actor)
          return agentDraftView(id)
        }),
      saveDraft: (id, input, actor) => serialize(() => saveDraftAgent(id, input, actor)),
      release: (id, version) => structuredClone(versionRecordOfAgent(id, version)?.release),
      publish: (id, input, actor) => serialize(() => publishAgent(id, input, actor)),
      promote: (id, label, input, actor) => serialize(() => promoteAgent(id, label, input, actor)),
      updatePin: (id, itemID, version, actor) =>
        serialize(async () => {
          const spec = specs.get(id)
          if (!spec) return undefined
          if (actor) requireAgentMaintainer(id, actor)
          if (
            workspaces.enforced() &&
            workspaces.workspaceOf("registry", itemID) !== workspaces.workspaceOf("agent", id)
          )
            return { errors: [{ path: ["itemID"], message: `Unknown item '${itemID}'` }] }
          const result = withUpdatedPin(spec, itemID, version)
          if ("errors" in result) return result
          return saveAgent(result.input, { id, expectedRevision: specRevisions.get(id) ?? 0 }, actor)
        }),
      import: (input, actor) => serialize(() => importAgent(input, actor)),
      remove: (id, actor) =>
        serialize(async () => {
          if (!specs.has(id)) return false
          if (actor) requireAgentMaintainer(id, actor)
          const users = [...specs.values()].filter(
            (spec) =>
              spec.id !== id &&
              [
                ...spec.subagents,
                ...(agentVersionRecords.get(spec.id) ?? []).flatMap((record) => record.spec.subagents),
              ].some((ref) => subagentRefID(ref) === id),
          )
          if (users.length) return inUse(["subagents"], "Used as a subagent by", users)
          const latest = (await options.agents.versions(id)).at(-1)
          await options.agents.remove(id)
          await triggerStore.removeForAgent(id)
          await agentTestStore.removeForAgent(id)
          specs.delete(id)
          specRevisions.delete(id)
          agentVersionRecords.delete(id)
          agentLabels.delete(id)
          agentMaintainers.delete(id)
          for (const [changeID, change] of agentChanges) if (change.agentID === id) agentChanges.delete(changeID)
          agentRouting.delete(id)
          refresh()
          await recordConfig(
            "config.agent.removed",
            actor?.id ?? null,
            id,
            latest?.version ?? null,
            latest?.hash ?? null,
          )
          return true
        }),
      versions: async (id, actor) => {
        if (!specs.has(id)) return undefined
        if (actor) Access.requireAgentRead(agentMaintainers.get(id) ?? [], actor)
        return (agentVersionRecords.get(id) ?? (await options.agents.versions(id))).map(agentVersionSummary)
      },
      version: async (id, version, actor) => {
        if (!specs.has(id)) return undefined
        if (actor) Access.requireAgentRead(agentMaintainers.get(id) ?? [], actor)
        const record =
          agentVersionRecords.get(id)?.find((entry) => entry.version === version) ??
          (await options.agents.version(id, version))
        return record && agentVersion(record)
      },
      checks: (id) => {
        const spec = specs.get(id)
        return spec ? agentStaticChecks(spec).map(toRegistryCheck) : undefined
      },
      diff: async (id, from, to, actor) => {
        if (!specs.has(id)) return undefined
        if (actor) Access.requireAgentRead(agentMaintainers.get(id) ?? [], actor)
        const [before, after] = await Promise.all([options.agents.version(id, from), options.agents.version(id, to)])
        if (!before || !after) return undefined
        return Revision.diffAgent(before.spec, after.spec)
      },
      export: (id, query, actor) => {
        if (actor && specs.has(id)) Access.requireAgentRead(agentMaintainers.get(id) ?? [], actor)
        return ManifestExport.exportAgent(
          {
            agent: (agentID) => specs.get(agentID),
            versions: (agentID) => options.agents.versions(agentID),
            version: (agentID, version) => options.agents.version(agentID, version),
            labels: (agentID) => options.agents.labels(agentID),
            providerName: (providerID) => providerRecords.get(providerID)?.info.name,
            toolboxName: (toolboxID) => {
              const head = toolboxHeads.get(toolboxID)
              return head && !head.deletedAt ? head.name : undefined
            },
            toolboxSemver: (toolboxID, build) => {
              const record = versionsOf(toolboxID).find((entry) => entry.version === build)
              return record && semverOf(record)
            },
            item: manifestItems,
          },
          id,
          query,
        )
      },
      maintainers: (id, input, actor) =>
        serialize(async () => {
          const spec = specs.get(id)
          if (!spec) return undefined
          requireAgentMaintainer(id, actor)
          const parsed = AgentSpecContract.MaintainersInput.safeParse(input)
          if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
          await saveAgentMaintainers(id, parsed.data.maintainers)
          const detail = agentDetailOf(id)
          return detail ? { detail } : undefined
        }),
      changes: (id, query = {}, actor) => {
        if (!specs.has(id)) return undefined
        if (actor) Access.requireAgentRead(agentMaintainers.get(id) ?? [], actor)
        return agentChangesOf(id)
          .filter((change) => !query.state || change.state === query.state)
          .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
          .map(toAgentChange)
      },
      change: (id, changeID, actor) => {
        if (!specs.has(id)) return undefined
        if (actor) Access.requireAgentRead(agentMaintainers.get(id) ?? [], actor)
        const change = agentChangeByID(id, changeID)
        return change && toAgentChange(change)
      },
      openChange: (id, input, actor) => serialize(() => openAgentChange(id, input, actor)),
      updateChange: (id, changeID, input, actor) => serialize(() => updateAgentChange(id, changeID, input, actor)),
      submitChange: (id, changeID, input, actor) => serialize(() => submitAgentChange(id, changeID, input, actor)),
      approveChange: (id, changeID, input, actor) => serialize(() => approveAgentChange(id, changeID, input, actor)),
      rejectChange: (id, changeID, input, actor) => serialize(() => rejectAgentChange(id, changeID, input, actor)),
      rebaseChange: (id, changeID, input, actor) => serialize(() => rebaseAgentChange(id, changeID, input, actor)),
    },
    providers: {
      list: () =>
        [...providerRecords.values()]
          .map((record) => ({
            ...structuredClone(record.info),
            revision: providerRevisions.get(record.info.id) ?? 1,
            resolved: resolvedCapabilities(record.info),
          }))
          .toSorted((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id)),
      get: (id) => {
        const record = providerRecords.get(id)
        return record
          ? {
              ...structuredClone(record.info),
              revision: providerRevisions.get(id) ?? 1,
              resolved: resolvedCapabilities(record.info),
            }
          : undefined
      },
      create: (input, actor) =>
        serialize(async () => {
          const parsed = Provider.CreateInput.safeParse(input)
          if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
          const data = parsed.data
          if (
            [...providerRecords.values()].some((record) => record.info.name.toLowerCase() === data.name.toLowerCase())
          )
            return { errors: [{ path: ["name"], message: `A model provider named '${data.name}' already exists` }] }
          if (!secretBox)
            return {
              errors: [
                {
                  path: ["apiKey"],
                  message:
                    "Model provider API keys need a secret keyring; set XONE_SECRET_KEYS and XONE_SECRET_KEY_ACTIVE",
                },
              ],
            }
          const now = new Date().toISOString()
          const id = Id.create("provider")
          const info: Provider.Info = {
            id,
            name: data.name,
            kind: data.kind ?? "openai-compatible",
            ...(data.api === undefined || data.kind === "anthropic" ? {} : { api: data.api }),
            models: data.models,
            ...(data.baseUrl === undefined ? {} : { baseUrl: data.baseUrl }),
            ...(data.pricing === undefined ? {} : { pricing: data.pricing }),
            ...(data.capabilities === undefined ? {} : { capabilities: data.capabilities }),
            createdAt: now,
            updatedAt: now,
          }
          const sealed = await secretBox.seal(id, "API_KEY", data.apiKey, "provider-key")
          const record: ProviderStore.Record = { info, sealed }
          const entry = await providerStore.create(record)
          setProvider(entry, { key: data.apiKey })
          providerWrites++
          refresh()
          await recordConfig(
            "config.provider.created",
            actor?.id ?? null,
            id,
            entry.revision,
            Hash.sha256({ info, apiKey: true }),
          )
          return {
            provider: {
              ...structuredClone(info),
              revision: entry.revision,
              resolved: resolvedCapabilities(info),
            },
          }
        }),
      update: (id, input, actor) =>
        serialize(async () => {
          // Without a revision the write is based on what this server had shown, not on what it reads now.
          const known = providerRevisions.get(id)
          await refreshProviders()
          const previous = providerRecords.get(id)
          if (!previous) return undefined
          const { revision: requestedRevision, ...body } = input
          const parsed = Provider.UpdateInput.omit({ revision: true }).safeParse(body)
          if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
          const data = parsed.data
          const expectedRevision = requestedRevision ?? known ?? 0
          if (
            [...providerRecords.values()].some(
              (record) => record.info.id !== id && record.info.name.toLowerCase() === data.name.toLowerCase(),
            )
          )
            return { errors: [{ path: ["name"], message: `A model provider named '${data.name}' already exists` }] }
          const kind = data.kind ?? previous.info.kind
          if (data.apiKey === undefined && (data.baseUrl !== previous.info.baseUrl || kind !== previous.info.kind))
            return {
              errors: [
                {
                  path: ["apiKey"],
                  message: "Enter the API key again: the stored key is only for the previous base URL and kind",
                },
              ],
            }
          let sealed = previous.sealed
          if (data.apiKey !== undefined) {
            if (!secretBox)
              return {
                errors: [
                  {
                    path: ["apiKey"],
                    message:
                      "Model provider API keys need a secret keyring; set XONE_SECRET_KEYS and XONE_SECRET_KEY_ACTIVE",
                  },
                ],
              }
            sealed = await secretBox.seal(id, "API_KEY", data.apiKey, "provider-key")
          }
          const api = kind === "anthropic" ? undefined : (data.api ?? previous.info.api)
          const info: Provider.Info = {
            id: previous.info.id,
            name: data.name,
            kind,
            ...(api === undefined ? {} : { api }),
            models: data.models,
            ...(data.baseUrl === undefined ? {} : { baseUrl: data.baseUrl }),
            ...(data.pricing === undefined ? {} : { pricing: data.pricing }),
            capabilities: data.capabilities ?? previous.info.capabilities,
            createdAt: previous.info.createdAt,
            updatedAt: new Date().toISOString(),
          }
          const record: ProviderStore.Record = { info, sealed }
          let entry: Revision.Entry<ProviderStore.Record>
          try {
            entry = await providerStore.update(record, expectedRevision)
          } catch (cause) {
            if (!(cause instanceof Revision.ConflictError)) throw cause
            const current = cause.current as Revision.Entry<ProviderStore.Record> | undefined
            if (current) setProvider(current, await openProvider(current.value))
            else forgetProvider(id)
            providerWrites++
            refresh()
            return {
              conflict: {
                fields: conflictFields("The model provider changed in storage; reload and retry."),
                current: current ? { ...current.value.info, revision: current.revision } : undefined,
              },
            }
          }
          setProvider(entry, data.apiKey !== undefined ? { key: data.apiKey } : await openProvider(entry.value))
          providerWrites++
          refresh()
          semanticMemory.resume()
          await recordConfig(
            "config.provider.updated",
            actor?.id ?? null,
            id,
            entry.revision,
            Hash.sha256({ info, apiKeyUpdated: data.apiKey !== undefined }),
          )
          return {
            provider: {
              ...structuredClone(info),
              revision: entry.revision,
              resolved: resolvedCapabilities(info),
            },
          }
        }),
      remove: (id, actor) =>
        serialize(async () => {
          const previous = providerRecords.get(id)
          if (!previous) return false
          const users = [
            ...new Set([
              ...[...specs.values()].filter(
                (spec) =>
                  spec.provider === id ||
                  spec.completion?.judge?.provider === id ||
                  spec.fallbacks.some((fallback) => fallback.provider === id),
              ),
              ...releaseUsersOf(id),
            ]),
          ]
          if (users.length) return inUse(["id"], "Used by agents", users)
          const profile = state.settings.modelProfiles.find(
            (entry) => entry.provider === id || entry.fallbacks.some((fallback) => fallback.provider === id),
          )
          if (profile) return { errors: [{ path: ["id"], message: `Used by model profile '${profile.id}'` }] }
          const guardrails = [...items.values()].filter(
            (item): item is Registry.Of<"guardrail"> =>
              item.kind === "guardrail" && item.spec.type === "classifier" && item.spec.provider === id,
          )
          if (guardrails.length) return inUse(["id"], "Used by guardrails", guardrails)
          const testCases = (
            await Promise.all(
              [...specs.keys()].map(async (agentID) =>
                (await agentTestStore.listCases(agentID)).filter(
                  (testCase) =>
                    testCase.assertions.some((assertion) => assertion.type === "judge" && assertion.provider === id) ||
                    (testCase.conversation?.type === "simulated" && testCase.conversation.provider === id),
                ),
              ),
            )
          ).flat()
          if (testCases.length) return inUse(["id"], "Used by agent tests", testCases)
          const revision = providerRevisions.get(id) ?? null
          await providerStore.remove(id)
          forgetProvider(id)
          providerWrites++
          refresh()
          await recordConfig(
            "config.provider.removed",
            actor?.id ?? null,
            id,
            revision,
            Hash.sha256({ info: previous.info, apiKey: true }),
          )
          return true
        }),
    },
    triggers: {
      list: async (agentID, actor) => {
        if (actor) requireAutomation(agentID, actor)
        return triggerStore.list(agentID)
      },
      create: (agentID, input, actor) =>
        serialize(async () => {
          requireAutomation(agentID, actor)
          const parsed = Trigger.Input.safeParse(input)
          if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
          if (!specs.has(agentID)) return { errors: [{ path: ["agentID"], message: `Unknown agent '${agentID}'` }] }
          const data = parsed.data
          const runAsError = await authorizeRunAs(actor.id, data.runAs)
          if (runAsError) return { errors: [{ path: ["runAs"], message: runAsError }] }
          await requireRunAsMember(agentID, data.runAs)
          const now = new Date().toISOString()
          const secret = data.kind === "webhook" ? Tokens.secret("xwh_") : undefined
          const nextRunAt =
            data.kind === "cron" && data.enabled && data.schedule ? (Trigger.nextRun(data.schedule, now) ?? null) : null
          const trigger = Trigger.Info.parse({
            ...data,
            runAsBy: actor.id,
            id: Id.create("trigger"),
            agentID,
            createdAt: now,
            updatedAt: now,
          })
          const entry = await triggerStore.create({
            trigger,
            secretHash: secret === undefined ? null : Tokens.digest(secret),
            nextRunAt,
            lastRunAt: null,
          })
          await workspaces.place("trigger", trigger.id, workspaces.workspaceOf("agent", agentID))
          await recordConfig(
            "config.trigger.created",
            actor.id,
            trigger.id,
            entry.revision,
            Hash.sha256(entry.value.trigger),
          )
          return { trigger: entry.value.trigger, ...(secret === undefined ? {} : { secret }) }
        }),
      update: (agentID, triggerID, input, actor) =>
        serialize(async () => {
          requireAutomation(agentID, actor)
          const current = await triggerStore.record(triggerID)
          if (!current || current.value.trigger.agentID !== agentID) return undefined
          const parsed = Trigger.Input.safeParse(input)
          if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
          const data = parsed.data
          const runAsError = await authorizeRunAs(actor.id, data.runAs)
          if (runAsError) return { errors: [{ path: ["runAs"], message: runAsError }] }
          await requireRunAsMember(agentID, data.runAs)
          const now = new Date().toISOString()
          const previous = current.value
          let secret: string | undefined
          let secretHash: string | null
          if (data.kind === "webhook") {
            if (previous.secretHash === null) {
              secret = Tokens.secret("xwh_")
              secretHash = Tokens.digest(secret)
            } else {
              secretHash = previous.secretHash
            }
          } else {
            secretHash = null
          }
          const nextRunAt =
            data.kind === "cron" && data.enabled && data.schedule ? (Trigger.nextRun(data.schedule, now) ?? null) : null
          const trigger = Trigger.Info.parse({
            ...data,
            runAsBy: actor.id,
            id: previous.trigger.id,
            agentID,
            createdAt: previous.trigger.createdAt,
            updatedAt: now,
          })
          try {
            const entry = await triggerStore.update(
              { trigger, secretHash, nextRunAt, lastRunAt: previous.lastRunAt ?? null },
              current.revision,
            )
            await recordConfig(
              "config.trigger.updated",
              actor.id,
              trigger.id,
              entry.revision,
              Hash.sha256(entry.value.trigger),
            )
            return { trigger: entry.value.trigger, ...(secret === undefined ? {} : { secret }) }
          } catch (cause) {
            if (!(cause instanceof Revision.ConflictError)) throw cause
            const latest = cause.current as Revision.Entry<TriggerStore.TriggerRecord> | undefined
            return {
              conflict: {
                fields: conflictFields("The trigger changed in storage; reload and retry."),
                current: latest?.value.trigger,
              },
            }
          }
        }),
      remove: (agentID, triggerID, actor) =>
        serialize(async () => {
          requireAutomation(agentID, actor)
          const current = await triggerStore.record(triggerID)
          if (!current || current.value.trigger.agentID !== agentID) return false
          const removed = await triggerStore.remove(triggerID)
          if (!removed) return false
          await recordConfig(
            "config.trigger.removed",
            actor.id,
            triggerID,
            current.revision,
            Hash.sha256(current.value.trigger),
          )
          return true
        }),
      rotateSecret: (agentID, triggerID, actor) =>
        serialize(async () => {
          requireAutomation(agentID, actor)
          const current = await triggerStore.record(triggerID)
          if (!current || current.value.trigger.agentID !== agentID || current.value.trigger.kind !== "webhook")
            return undefined
          const secret = Tokens.secret("xwh_")
          const trigger = { ...current.value.trigger, updatedAt: new Date().toISOString() }
          try {
            const entry = await triggerStore.update(
              { ...current.value, trigger, secretHash: Tokens.digest(secret) },
              current.revision,
            )
            await recordConfig(
              "config.trigger.secret_rotated",
              actor.id,
              trigger.id,
              entry.revision,
              Hash.sha256(entry.value.trigger),
            )
            return { trigger: entry.value.trigger, secret }
          } catch (cause) {
            if (!(cause instanceof Revision.ConflictError)) throw cause
            const latest = cause.current as Revision.Entry<TriggerStore.TriggerRecord> | undefined
            return {
              conflict: {
                fields: conflictFields("The trigger changed in storage; reload and retry."),
                current: latest?.value.trigger,
              },
            }
          }
        }),
      runDue: async (nowInput = new Date()) => {
        const now = typeof nowInput === "string" ? new Date(nowInput) : nowInput
        if (Number.isNaN(now.getTime())) return { started: [], failed: [] }
        const nowIso = now.toISOString()
        const started: string[] = []
        const failed: { triggerID: string; message: string }[] = []
        for (const item of await triggerStore.due(nowIso)) {
          const { trigger } = item
          if (trigger.kind !== "cron" || !trigger.enabled || !trigger.schedule) continue
          const nextRunAt = Trigger.nextRun(trigger.schedule, now)
          if (!nextRunAt) continue
          // Only the process that wins the compare-and-swap on this due cursor starts the run.
          if (!(await triggerStore.claim(trigger.id, item.dueAt, nextRunAt, nowIso))) continue
          try {
            const runAsError = await triggerRunAsError(trigger)
            if (runAsError) {
              failed.push({ triggerID: trigger.id, message: runAsError })
              continue
            }
            if ((await runs.runningForTrigger(trigger.id)) >= trigger.maxConcurrentRuns) {
              failed.push({ triggerID: trigger.id, message: "Trigger has too many concurrent runs" })
              continue
            }
            const inputs = Trigger.resolveInputs(trigger.inputs, {
              now: nowIso,
              lastRunAt: item.lastRunAt ?? null,
            })
            const { run } = await integrations.start(
              { transport: "cron", triggerID: trigger.id, runAs: trigger.runAs },
              {
                ...(trigger.taskTemplate === undefined ? {} : { task: trigger.taskTemplate }),
                ...(inputs === undefined ? {} : { inputs }),
                agentID: trigger.agentID,
                // A bound trigger's occurrence is its request identity, so it runs once.
                requestID: item.dueAt,
                payload: { dueAt: item.dueAt },
              },
              admitRun,
            )
            started.push(run.id)
          } catch (cause) {
            failed.push({ triggerID: trigger.id, message: message(cause) })
          }
        }
        return { started, failed }
      },
      webhook: (triggerID, secret, rawBody, proof) =>
        serialize(async () => {
          const missing: WebhookOutcome = { error: "not_found", message: "No webhook trigger with that ID" }
          const current = await triggerStore.record(triggerID)
          if (!current) return missing
          const { trigger, secretHash } = current.value
          if (trigger.kind !== "webhook" || !trigger.enabled) return missing
          if (!secretHash || secret.length === 0 || !Tokens.equal(Tokens.digest(secret), secretHash)) return missing
          if (trigger.requireSignature) {
            const { timestamp, signature, rawBody: signedBody } = proof ?? {}
            if (timestamp === undefined || signature === undefined || signedBody === undefined) return missing
            if (!TriggerSignature.verify(secret, timestamp, signedBody, signature)) return missing
          }
          const runAsError = await triggerRunAsError(trigger)
          if (runAsError) return { error: "bad_request", message: runAsError }
          const limit = await rateLimit.hit(RateLimit.key("webhook", "trigger", triggerID), {
            maxRequests: trigger.rateLimitPerMinute,
            windowMs: 60_000,
          })
          if (limit.blocked)
            return {
              error: "rate_limited",
              message: "Webhook trigger is rate limited; try again later.",
              retryAfterSeconds: limit.retryAfterSeconds,
            }
          const body = Trigger.WebhookBody.safeParse(rawBody)
          if (!body.success)
            return { error: "bad_request", message: body.error.issues.map((issue) => issue.message).join("; ") }
          const refused = (cause: unknown): Extract<WebhookOutcome, { error: string }> => {
            if (
              cause instanceof Access.NotPublishedError ||
              cause instanceof Engine.ConflictError ||
              cause instanceof Engine.UnknownError ||
              cause instanceof Engine.InputError
            )
              return { error: "bad_request", message: message(cause) }
            if (cause instanceof Integrations.RequestConflictError)
              return { error: "conflict", message: message(cause) }
            if (cause instanceof Engine.RunLimitError) return { error: "rate_limited", message: cause.message }
            throw cause
          }
          const caller: RunCaller = { transport: "webhook", triggerID, runAs: trigger.runAs }
          const identity = { agentID: trigger.agentID, requestID: proof?.requestID, payload: body.data }
          // A redelivery of a bound request answers before the template, limits or releases are looked at again.
          const bound = await integrations.constrain(caller, identity).catch(refused)
          if (bound && "error" in bound) return bound
          const delivered = async (started: Integrations.Started): Promise<WebhookOutcome> =>
            bound
              ? { run: await integrations.project(started.run, bound.binding), replayed: started.replayed }
              : { run: started.run }
          const previous = bound && (await integrations.replay(bound).catch(refused))
          if (previous) return "error" in previous ? previous : delivered(previous)
          let task: string | undefined
          if (trigger.taskTemplate !== undefined) {
            const rendered = Trigger.render(trigger.taskTemplate, body.data)
            if ("error" in rendered) return { error: "bad_request", message: rendered.error }
            task = rendered.text
          }
          const map = trigger.inputMap
          const hasMap = map !== undefined && Object.keys(map).length > 0
          const mapped = hasMap && map !== undefined ? Trigger.mapBody(body.data, map) : { inputs: {} }
          if ("error" in mapped) return { error: "bad_request", message: mapped.error }
          const fixed = Trigger.resolveInputs(trigger.inputs, {
            now: new Date().toISOString(),
            lastRunAt: null,
          })
          const inputs = fixed === undefined && !hasMap ? undefined : { ...(fixed ?? {}), ...mapped.inputs }
          const admitted = await admitRun(caller, {
            ...(task === undefined ? {} : { task }),
            ...(inputs === undefined ? {} : { inputs }),
            ...identity,
          }).catch(refused)
          if ("error" in admitted) return admitted
          if ((await runs.runningForTrigger(triggerID)) >= trigger.maxConcurrentRuns)
            return { error: "rate_limited", message: "Webhook trigger has too many concurrent runs; try again later." }
          return integrations.launch(bound, admitted.start).then(delivered, refused)
        }),
    },
    integrations: {
      list: async (agentID, actor) => {
        if (actor) requireAutomation(agentID, actor)
        return triggerStore.listBindings(agentID)
      },
      create: (agentID, input, actor) =>
        serialize(async () => {
          requireAutomation(agentID, actor)
          const parsed = Integration.BindingInput.safeParse(input)
          if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
          if (!specs.has(agentID)) return { errors: [{ path: ["agentID"], message: `Unknown agent '${agentID}'` }] }
          const { caller, version } = parsed.data
          const target =
            caller.kind === "agent_key"
              ? await triggerStore.getKey(caller.keyID)
              : await triggerStore.get(caller.triggerID)
          if (target?.agentID !== agentID || ("revokedAt" in target && target.revokedAt !== null))
            return { errors: [{ path: ["caller"], message: "Name a live key or a trigger of this agent" }] }
          if (!versionRecordOfAgent(agentID, version)?.release)
            return { errors: [{ path: ["version"], message: `Version ${version} of this agent is not published` }] }
          const binding = Integration.Binding.parse({
            ...parsed.data,
            id: Id.create("binding"),
            agentID,
            createdBy: actor.id,
            createdAt: new Date().toISOString(),
            revokedAt: null,
          })
          if (!(await triggerStore.createBinding(binding)))
            return { errors: [{ path: ["caller"], message: "This caller already has a binding; revoke it first" }] }
          await workspaces.place("binding", binding.id, workspaces.workspaceOf("agent", agentID))
          await recordConfig("config.binding.created", actor.id, binding.id, version, Hash.sha256(binding))
          return { binding }
        }),
      revoke: (agentID, bindingID, actor) =>
        serialize(async () => {
          requireAutomation(agentID, actor)
          const at = new Date().toISOString()
          const revoked = await triggerStore.revokeBinding(agentID, bindingID, at)
          if (revoked && revoked.revokedAt === at)
            await recordConfig("config.binding.revoked", actor.id, revoked.id, revoked.version, Hash.sha256(revoked))
          return revoked
        }),
      authorize: integrations.authorize,
      start: (caller, request, traceLink) => integrations.start(caller, request, admitRun, traceLink),
      project: integrations.project,
      status: integrations.status,
    },
    agentKeys: {
      list: async (agentID, actor) => {
        if (actor) requireAutomation(agentID, actor)
        return triggerStore.listKeys(agentID)
      },
      create: (agentID, input, actor) =>
        serialize(async () => {
          requireAutomation(agentID, actor)
          const parsed = Trigger.KeyCreateInput.safeParse(input)
          if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
          if (!specs.has(agentID)) return { errors: [{ path: ["agentID"], message: `Unknown agent '${agentID}'` }] }
          const runAs = parsed.data.runAs ?? actor.id
          const runAsError = await authorizeRunAs(actor.id, runAs)
          if (runAsError) return { errors: [{ path: ["runAs"], message: runAsError }] }
          await requireRunAsMember(agentID, runAs)
          const key = Tokens.secret("xak_")
          const now = new Date()
          const createdAt = now.toISOString()
          const expiresAt =
            parsed.data.expiresInDays === undefined
              ? null
              : new Date(now.getTime() + parsed.data.expiresInDays * 24 * 60 * 60 * 1000).toISOString()
          const info = Trigger.Key.parse({
            id: Id.create("agentKey"),
            agentID,
            name: parsed.data.name,
            runAs,
            createdBy: actor.id,
            createdAt,
            expiresAt,
            lastUsedAt: null,
            revokedAt: null,
          })
          await triggerStore.createKey(info, Tokens.digest(key))
          await workspaces.place("agentKey", info.id, workspaces.workspaceOf("agent", agentID))
          await recordConfig("config.key.created", actor.id, info.id, null, Hash.sha256(info))
          return { key, info }
        }),
      revoke: (agentID, keyID, actor) =>
        serialize(async () => {
          requireAutomation(agentID, actor)
          const at = new Date().toISOString()
          const revoked = await triggerStore.revokeKey(agentID, keyID, at)
          if (revoked && revoked.revokedAt === at)
            await recordConfig("config.key.revoked", actor.id, revoked.id, null, Hash.sha256(revoked))
          return revoked
        }),
      authenticate: async (token) => {
        if (!token.startsWith("xak_")) return undefined
        const found = await triggerStore.keyByHash(Tokens.digest(token))
        if (!found || !(await liveKey(found))) return undefined
        await triggerStore.touchKey(found.id, new Date().toISOString())
        return { keyID: found.id, agentID: found.agentID, userID: found.runAs }
      },
      runAs: async (agentID, keyID) => {
        const found = (await triggerStore.listKeys(agentID)).find((key) => key.id === keyID)
        return found && (await liveKey(found)) ? found.runAs : undefined
      },
    },
    registry: {
      list: (query = {}, actor?: Auth.Actor) =>
        [...items.values()]
          .filter(
            (item) =>
              (!query.kind || item.kind === query.kind) &&
              (!query.category || item.category === query.category) &&
              (!actor || workspaces.visible("registry", [item.id], actor, query.workspaceID).includes(item.id)),
          )
          .map(({ id, kind, name, category, description, updatedAt }) => ({
            id,
            kind,
            name,
            category,
            description,
            maintainers: itemMaintainerInfos(id),
            updatedAt,
          })),
      get: (id, actor?: Auth.Actor) => {
        const item = items.get(id)
        if (item && actor && workspaces.hides("registry", id, actor)) return undefined
        return item ? itemView(item) : undefined
      },
      create: (input, actor) =>
        serialize(async () => {
          if (actor) {
            if (!workspaces.enforced()) Access.requireRegistryAdmin(actor)
            else workspaces.creationWorkspace(actor)
          }
          return saveItem(input, undefined, actor)
        }),
      update: (id, input, actor) =>
        serialize(async () => {
          const item = items.get(id)
          if (!item) return undefined
          if (actor) requireItemMaintainer(id, actor)
          return saveItem(input, item, actor)
        }),
      versions: async (id) => {
        const item = items.get(id)
        if (!item) return undefined
        return (await options.registry.versions(id)).map(itemVersionSummary)
      },
      version: async (id, version) => {
        const item = items.get(id)
        if (!item) return undefined
        const record = await options.registry.version(id, version)
        return record && itemVersion(record)
      },
      diff: async (id, from, to) => {
        const item = items.get(id)
        if (!item) return undefined
        const [before, after] = await Promise.all([
          options.registry.version(id, from),
          options.registry.version(id, to),
        ])
        if (!before || !after) return undefined
        return Revision.diffItem(item.kind, before.spec, after.spec)
      },
      publish: (id, input, actor) =>
        serialize(async () => {
          const item = items.get(id)
          if (!item) return undefined
          const raw: unknown = input
          const directActor = isActor(raw) ? raw : undefined
          const actualActor = actor ?? directActor
          if (actualActor) requireItemMaintainer(id, actualActor)
          const parsed = Registry.PublishInput.safeParse(directActor || raw === undefined ? {} : raw)
          if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
          if (
            parsed.data.expectedDraftRevision !== undefined &&
            parsed.data.expectedDraftRevision !== itemRevisions.get(id)
          ) {
            return {
              conflict: {
                fields: conflictFields("The registry item changed in storage; reload and retry."),
                current: items.get(id),
              },
            }
          }
          const published = await publishCurrent(item, {
            author: actualActor?.id ?? "system",
            changelog: parsed.data.changelog ?? null,
            forcePromote: true,
          })
          if (!published.ok) return { conflict: published.conflict }
          refresh()
          return { version: itemVersion(published.record) }
        }),
      deprecate: (id, version, input, actor) =>
        serialize(async () => {
          const item = items.get(id)
          if (!item) return undefined
          const raw: unknown = input
          const directActor = isActor(raw) ? raw : undefined
          const actualActor = actor ?? directActor
          if (actualActor) requireItemMaintainer(id, actualActor)
          const parsed = Registry.DeprecateInput.safeParse(directActor ? {} : (raw ?? {}))
          if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
          const existing = itemHistory.get(id)?.get(version)
          if (!existing) return undefined
          let record
          try {
            record = await options.registry.deprecate(id, version, {
              actor: actualActor?.id ?? "system",
              ...(parsed.data.reason === undefined ? {} : { reason: parsed.data.reason }),
            })
          } catch {
            return undefined
          }
          if (!record) return undefined
          itemHistory.get(id)?.set(version, record)
          if (record.deprecated || record.deprecatedAt) deprecatedVersions.set(`${id}:${version}`, true)
          recompileItemConsumers(id)
          return { version: itemVersion(record) }
        }),
      releases: (id) => (items.has(id) ? options.registry.releases(id) : Promise.resolve(undefined)),
      export: (id, query) => ManifestExport.exportItem(manifestItems, id, query),
      import: (input, actor) => serialize(() => importItem(input, actor)),
      checks: (id) => {
        const item = items.get(id)
        if (!item) return undefined
        return itemStaticChecks(item).map(toRegistryCheck)
      },
      promote: (id, label, input, actor) => serialize(() => promoteLabel(id, label, input, actor)),
      getLabelGate: async (id, label) => {
        const item = items.get(id)
        if (!item) return undefined
        const parsed = parseMovableLabel(label)
        if (!parsed.ok) return Registry.LabelGate.parse({})
        return labelGates.get(gateKey(id, parsed.label)) ?? Registry.LabelGate.parse({})
      },
      labelGate: (id, label, input, actor) =>
        serialize(async () => {
          const item = items.get(id)
          if (!item) return undefined
          if (actor) Access.requireAdmin(actor)
          const parsedLabel = parseMovableLabel(label)
          if (!parsedLabel.ok) return { errors: [{ path: ["label"], message: parsedLabel.message }] }
          const parsed = Registry.LabelGate.safeParse(input)
          if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
          await options.registry.saveLabelGate({ itemID: id, label: parsedLabel.label, gate: parsed.data })
          labelGates.set(gateKey(id, parsedLabel.label), parsed.data)
          return parsed.data
        }),
      remove: (id, actor) =>
        serialize(async () => {
          const item = items.get(id)
          if (!item) return false
          if (actor) requireItemMaintainer(id, actor)
          if (state.ceiling === id) return { errors: [{ path: ["id"], message: "It is the policy ceiling" }] }
          if (state.settings.guardrails.includes(id))
            return { errors: [{ path: ["id"], message: "Used by the platform guardrails" }] }
          const users = [...new Set([...usersOf(id), ...releaseUsersOf(id)])]
          if (users.length) return inUse(["id"], "Used by", users)
          const skillFiles =
            item.kind === "skill"
              ? [
                  ...item.spec.files,
                  ...(await options.registry.versions(id)).flatMap((version) => SkillFiles.fromSnapshot(version.spec)),
                ]
              : []
          await options.registry.remove(id)
          items.delete(id)
          itemRevisions.delete(id)
          itemHistory.delete(id)
          itemVersions.delete(id)
          itemMaintainers.delete(id)
          for (const [changeID, change] of registryChanges) if (change.itemID === id) registryChanges.delete(changeID)
          for (const key of [...labelGates.keys()]) if (key.startsWith(`${id}\0`)) labelGates.delete(key)
          if (item.kind === "skill") await releaseUnreferencedFiles(skillFiles)
          refresh()
          return true
        }),
      usage(id) {
        const item = items.get(id)
        if (!item) return undefined
        const labels = item.labels ?? {}
        const production = labels[Registry.DEFAULT_LABEL]
        return {
          agents: usersOf(id).map((spec) => {
            const ref = usageRefOf(spec, id)
            const resolvedVersion = resolvedVersionOf(item, id, ref)
            const versionsBehind =
              production !== undefined && resolvedVersion !== null ? Math.max(0, production - resolvedVersion) : 0
            return { id: spec.id, name: spec.name, ref, resolvedVersion, versionsBehind }
          }),
          ceiling: state.ceiling === id,
          ...(state.settings.guardrails.includes(id) ? { platform: true } : {}),
        }
      },
      async testGuardrail(id, input) {
        const item = items.get(id)
        if (item?.kind !== "guardrail") return undefined
        const guard = compileGuardrail(item, itemVersions.get(item.id) ?? 1)
        const outcome = await Guard.evaluate([guard], {
          stage: input.stage ?? "output",
          content: input.content,
          runID: "test",
        })
        const values = redactionValues()
        return values.length ? (Redact.value(outcome, values) as typeof outcome) : outcome
      },
      categories(actor, workspaceID) {
        const shown = workspaces.scoped("registry", [...items.values()], (item) => item.id, actor, workspaceID)
        const grouped = Map.groupBy(shown, (item) => item.category)
        return [...grouped]
          .map(([name, members]) => ({
            name,
            counts: Object.fromEntries(
              [...Map.groupBy(members, (item) => item.kind)].map(([kind, list]) => [kind, list.length]),
            ),
          }))
          .toSorted((a, b) => a.name.localeCompare(b.name))
      },
      upload: (id, upload, actor) =>
        serialize(async () => {
          const skill = items.get(id)
          if (skill && actor) requireItemMaintainer(id, actor)
          if (skill?.kind !== "skill") return undefined
          if (skill.spec.files.some((file) => file.name.toLowerCase() === upload.name.toLowerCase()))
            return { errors: [{ path: ["name"], message: `The skill already has a file named '${upload.name}'` }] }
          // An imported skill has folders, so a new name must not clash with one of them.
          const names = [...skill.spec.files.map((file) => file.name), upload.name]
          const issue = Manifest.skillFileIssues(names).find((entry) => entry.index === names.length - 1)
          if (issue) return { errors: [{ path: ["name"], message: issue.message }] }
          // Extract first: a file the model cannot read is stored nowhere.
          const text = await Extract.text(upload.bytes, upload.name).catch((cause: unknown) => cause as Error)
          if (text instanceof Error) return { errors: [{ path: ["file"], message: text.message }] }
          const file = {
            id: Id.create("file"),
            name: upload.name,
            contentType: upload.contentType,
            size: upload.bytes.byteLength,
            chars: text.length,
            uploadedAt: new Date().toISOString(),
          }
          await SkillFiles.put(options.files, file, upload.bytes, text)
          const replaced = await replaceItem(
            { ...skill, spec: { ...skill.spec, files: [...skill.spec.files, file] } },
            actor,
          )
          if (!replaced.ok) {
            await releaseUnreferencedFiles([file])
            return "errors" in replaced ? { errors: replaced.errors } : { conflict: replaced.conflict }
          }
          return { file }
        }),
      async download(id, fileID) {
        const file = fileOf(id, fileID)
        const blob = file && (await options.files.get(SkillFiles.keys(file)[0]))
        return file && blob ? { file, blob } : undefined
      },
      async fileText(id, fileID) {
        const file = fileOf(id, fileID)
        return file ? (await options.files.get(SkillFiles.keys(file)[1]))?.text() : undefined
      },
      removeFile: (id, fileID, actor) =>
        serialize(async () => {
          const skill = items.get(id)
          if (skill && actor) requireItemMaintainer(id, actor)
          const file = fileOf(id, fileID)
          if (skill?.kind !== "skill" || !file) return false
          const replaced = await replaceItem(
            {
              ...skill,
              spec: { ...skill.spec, files: skill.spec.files.filter((entry) => entry.id !== fileID) },
            },
            actor,
          )
          if (!replaced.ok) return "errors" in replaced ? false : { conflict: replaced.conflict }
          await releaseUnreferencedFiles([file])
          return true
        }),
      maintainers: (id, input, actor) =>
        serialize(async () => {
          const item = items.get(id)
          if (!item) return undefined
          requireItemMaintainer(id, actor)
          const parsed = Registry.MaintainersInput.safeParse(input)
          if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
          await saveItemMaintainers(id, parsed.data.maintainers)
          return { item: itemView(item) }
        }),
      changes: (id, query = {}) => {
        const item = items.get(id)
        if (!item) return undefined
        return registryChangesOf(id)
          .filter((change) => !query.state || change.state === query.state)
          .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
          .map(toRegistryChange)
      },
      change: (id, changeID) => {
        if (!items.has(id)) return undefined
        const change = registryChangeByID(id, changeID)
        return change && toRegistryChange(change)
      },
      openChange: (id, input, actor) =>
        serialize(async () => {
          const item = items.get(id)
          if (!item) return undefined
          return openRegistryChange(item, input, actor)
        }),
      updateChange: (id, changeID, input, actor) =>
        serialize(async () => {
          const item = items.get(id)
          if (!item) return undefined
          return updateRegistryChange(item, changeID, input, actor)
        }),
      submitChange: (id, changeID, input, actor) =>
        serialize(async () => {
          const item = items.get(id)
          if (!item) return undefined
          return submitRegistryChange(item, changeID, input, actor)
        }),
      approveChange: (id, changeID, input, actor) =>
        serialize(async () => {
          const item = items.get(id)
          if (!item) return undefined
          return approveRegistryChange(item, changeID, input, actor)
        }),
      rejectChange: (id, changeID, input, actor) =>
        serialize(async () => {
          const item = items.get(id)
          if (!item) return undefined
          return rejectRegistryChange(item, changeID, input, actor)
        }),
      rebaseChange: (id, changeID, input, actor) =>
        serialize(async () => {
          const item = items.get(id)
          if (!item) return undefined
          return rebaseRegistryChange(item, changeID, input, actor)
        }),
    },
    ceiling: {
      get: () => ({ policyID: state.ceiling, revision: state.ceilingRevision }),
      set: (input, actor) =>
        serialize(async () => {
          if (input.policyID !== null && items.get(input.policyID)?.kind !== "policy")
            return { errors: [{ path: ["policyID"], message: `Unknown policy '${input.policyID}'` }] }
          const expectedRevision = input.revision ?? state.ceilingRevision
          let entry: Revision.Entry<string | null>
          try {
            entry = await options.registry.setCeiling(input.policyID, expectedRevision)
          } catch (cause) {
            if (!(cause instanceof Revision.ConflictError)) throw cause
            const current = cause.current as Revision.Entry<string | null> | undefined
            if (current) {
              state.ceiling = current.value
              state.ceilingRevision = current.revision
            }
            refresh()
            return {
              conflict: {
                fields: conflictFields("The policy ceiling changed in storage; reload and retry."),
                current: current ? { policyID: current.value, revision: current.revision } : undefined,
              },
            }
          }
          state.ceiling = entry.value
          state.ceilingRevision = entry.revision
          refresh()
          await recordConfig(
            "config.ceiling.updated",
            actor?.id ?? null,
            entry.value ?? "none",
            entry.revision,
            Hash.sha256({ policyID: entry.value }),
          )
          return { policyID: state.ceiling, revision: state.ceilingRevision }
        }),
    },
    preferences: {
      get: async (actor, workspaceID) => {
        if (!actor || !workspaces.enforced())
          return { ...(await options.registry.preferences()), revision: state.preferencesRevision }
        const workspace = workspaces.targetWorkspace(actor, workspaceID)
        const stored = await workspaces.preferences(actor.id, workspace)
        const pins = stored?.pinnedAgentIDs ?? (await options.registry.preferences()).pinnedAgentIDs
        return { pinnedAgentIDs: pinsIn(workspace, pins), revision: stored?.revision ?? 0 }
      },
      update: (input, actor, workspaceID) =>
        serialize(async () => {
          if (actor && workspaces.enforced()) {
            const workspace = workspaces.targetWorkspace(actor, workspaceID)
            const stored = await workspaces.preferences(actor.id, workspace)
            const revision = (stored?.revision ?? 0) + 1
            if (input.revision !== undefined && stored && input.revision !== stored.revision)
              return {
                conflict: {
                  fields: conflictFields("Chat preferences changed in storage; reload and retry."),
                  current: { pinnedAgentIDs: pinsIn(workspace, stored.pinnedAgentIDs), revision: stored.revision },
                },
              }
            const pinnedAgentIDs = pinsIn(workspace, input.pinnedAgentIDs ?? stored?.pinnedAgentIDs ?? [])
            await workspaces.putPreferences({ userID: actor.id, workspaceID: workspace, pinnedAgentIDs, revision })
            return { pinnedAgentIDs, revision }
          }
          const next = { pinnedAgentIDs: input.pinnedAgentIDs ?? state.preferences.pinnedAgentIDs }
          const expectedRevision = input.revision ?? state.preferencesRevision
          let entry: Revision.Entry<Preferences.Info>
          try {
            entry = await options.registry.setPreferences(next, expectedRevision)
          } catch (cause) {
            if (!(cause instanceof Revision.ConflictError)) throw cause
            const current = cause.current as Revision.Entry<Preferences.Info> | undefined
            if (current) {
              state.preferences = current.value
              state.preferencesRevision = current.revision
            }
            return {
              conflict: {
                fields: conflictFields("Chat preferences changed in storage; reload and retry."),
                current: current ? { ...current.value, revision: current.revision } : undefined,
              },
            }
          }
          state.preferences = entry.value
          state.preferencesRevision = entry.revision
          return { ...entry.value, revision: entry.revision }
        }),
    },
    settings: {
      get: () => ({ ...structuredClone(state.settings), revision: state.settingsRevision }),
      update: (input, actor) =>
        serialize(async () => {
          const previous = state.settings
          const next = Settings.Info.parse(input)
          const guardrailErrors = settingGuardrailErrors(next.guardrails)
          if (guardrailErrors.length) return { errors: guardrailErrors }
          const profileErrors = settingProfileErrors(next.modelProfiles)
          if (profileErrors.length) return { errors: profileErrors }
          const switchErrors = settingSwitchErrors(next.providerSwitch)
          if (switchErrors.length) return { errors: switchErrors }
          const expectedRevision = input.revision ?? state.settingsRevision
          let entry: Revision.Entry<Settings.Info>
          try {
            entry = await options.registry.setSettings(next, expectedRevision)
          } catch (cause) {
            if (!(cause instanceof Revision.ConflictError)) throw cause
            const current = cause.current as Revision.Entry<Settings.Info> | undefined
            if (current) {
              state.settings = current.value
              state.settingsRevision = current.revision
            }
            refresh()
            return {
              conflict: {
                fields: conflictFields("The platform settings changed in storage; reload and retry."),
                current: current ? { ...current.value, revision: current.revision } : undefined,
              },
            }
          }
          state.settings = entry.value
          state.settingsRevision = entry.revision
          if (mcpSettingsChanged(previous, entry.value)) {
            await reconnectToolboxMcp()
          }
          refresh()
          semanticMemory.resume()
          await recordConfig(
            "config.settings.updated",
            actor?.id ?? null,
            "settings",
            entry.revision,
            Hash.sha256(entry.value),
          )
          return { ...structuredClone(entry.value), revision: entry.revision }
        }),
      current: () => structuredClone(state.settings),
    },
    secrets: {
      list: async (ownerID) => {
        await refreshSecrets()
        const stored = await secretStore.list(ownerID)
        return stored
          .toSorted((a, b) => a.name.localeCompare(b.name))
          .map(({ name, updatedAt, lastUsedAt }) => ({
            name,
            updatedAt,
            revision: secretRevisions.get(secretKey(ownerID, name)) ?? 1,
            ...(lastUsedAt === undefined ? {} : { lastUsedAt }),
          }))
      },
      put: (ownerID, name, value, revision, actor) => serialize(() => putSecret(ownerID, name, value, revision, actor)),
      remove: (ownerID, name, actor) => serialize(() => removeSecret(ownerID, name, actor)),
      reload: () =>
        serialize(async () => {
          await refreshConnections()
          await refreshProviders()
          refresh()
        }),
      platformRefs: () => [
        ...[
          { name: state.settings.knowledge.reranker?.apiKeyRef, usedBy: "the knowledge reranker" },
          { name: state.settings.knowledge.ocr?.apiKeyRef, usedBy: "the knowledge OCR service" },
        ].flatMap(({ name, usedBy }) => (name ? [{ name, usedBy }] : [])),
        ...(state.settings.webhooks?.targets ?? []).flatMap((target) => {
          const name = webhookSecretName(target)
          return name ? [{ name, usedBy: `webhook '${target.id ?? target.url}'` }] : []
        }),
        ...[...items.values()].flatMap((item) =>
          item.kind === "guardrail" && item.spec.type === "http" && item.spec.credential
            ? [{ name: item.spec.credential.secret, usedBy: `guardrail '${item.name}'` }]
            : [],
        ),
      ],
      ownerUses: async (ownerID) => {
        const connections = (await connectionStore.list({ scope: "shared" })).flatMap((record) =>
          record.secret && record.secretOwnerID === ownerID
            ? [`shared connection '${record.id}' (${record.secret})`]
            : [],
        )
        const toolboxes = [...toolboxHeads.values()]
          .filter((head) => !head.deletedAt && head.ownerID === ownerID)
          .flatMap((head) => {
            const spec = versionsOf(head.id).find((entry) => entry.version === head.publishedVersion)?.spec
            return (spec?.sources ?? [])
              .flatMap((source) => (source.type === "api" || source.type === "openapi" ? source.credentials : []))
              .filter((credential) => secrets.has(ownerID, credential.secret, false))
              .map((credential) => `toolbox '${head.name}' (${credential.secret})`)
          })
        return [...connections, ...new Set(toolboxes)]
      },
      purgeOwner: (ownerID, actor) => serialize(() => purgeOwner(ownerID, actor)),
    },
    connections: connections.connections,
    marketplace: marketplace.marketplace,
    toolboxes: toolboxes.toolboxes,
    plugins: {
      ...PluginImport.create({
        links: options.registry,
        sync: () => serialize(async () => {}),
        skills: pluginSkills(),
        servers: {
          target: toolboxes.imports.target,
          check: toolboxes.imports.check,
          async save(spec, previous, actor) {
            const saved = await toolboxes.imports.save(spec, previous, actor)
            if (!saved) return undefined
            if ("detail" in saved) {
              const revision = toolboxes.imports.target(saved.detail.id)?.revision ?? 0
              return { id: saved.detail.id, revision }
            }
            return { message: ("errors" in saved ? saved.errors : saved.conflict.fields)[0]?.message ?? "Refused" }
          },
        },
      }),
      ...PluginExport.create({
        skill: pluginExportSkill,
        toolbox: toolboxes.exports.published,
        visible: (id, actor) =>
          Boolean(
            (items.has(id) && !workspaces.hides("registry", id, actor)) ||
            (specs.has(id) && !workspaces.hides("agent", id, actor)),
          ),
        secretValues: (actor) => [...redactionValues(), ...secrets.valuesFor(actor.id)],
      }),
    },
    catalogTools: (query, actor) =>
      workspaces.scoped(
        "toolbox",
        toolboxes.catalogTools(query),
        (tool) => tool.source.toolboxID,
        actor,
        query?.workspaceID,
      ),
    catalogCategories: (actor, workspaceID) => {
      if (!actor || !workspaces.enforced()) return toolboxes.catalogCategories()
      const shown = workspaces.scoped(
        "toolbox",
        toolboxes.catalogTools(),
        (tool) => tool.source.toolboxID,
        actor,
        workspaceID,
      )
      return [...Map.groupBy(shown, (tool) => tool.category)]
        .map(([name, tools]) => ({ name, count: tools.length }))
        .toSorted((left, right) => left.name.localeCompare(right.name))
    },
    auditRun: async (runID, actor) => {
      const run = await runs.get(runID)
      if (!run || !workspaces.mayAuditRun(run, actor)) return undefined
      const reader = Access.canManage(run.userID ?? null, actor) ? actor : { ...actor, role: "admin" as const }
      return RunAudit.read(
        {
          runs,
          release: (agentID, version) => versionRecordOfAgent(agentID, version)?.release,
          declaredInputs: (agentID, version) => {
            const spec = version === undefined ? specs.get(agentID) : versionRecordOfAgent(agentID, version)?.spec
            return Inputs.formFields(spec?.io?.input?.schema).map((field) => field.name)
          },
          scores: (id) => scoreStore.listByRun(id),
          evaluations: (id) => sampling.listByRun(id),
          secrets: runSecretValues,
        },
        runID,
        reader,
      )
    },
    auditToolboxCalls: toolboxes.auditToolboxCalls,
    auditToolboxLifecycle: toolboxes.auditToolboxLifecycle,
    auditAuth: async (query = {}) => AuditReport.auth(auditStore, query, await options.identityEvents?.()),
    auditConfig: (query = {}) => AuditReport.config(auditStore, query),
    sync: (options = {}) => {
      const next = writing.then(() => catchUp(options.force))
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
      await host.engine.close()
      await mcp.closeAll()
      await agentTestStore.close()
      await workspaces.store.close()
    },
  }

  /** One test run at a time. */
  function queueAgentTest(agentID: string, input: Parameters<typeof runAgentTestCase>[1]) {
    const next = agentTestQueue.then(() => runAgentTestCase(agentID, input))
    agentTestQueue = next.catch(() => undefined)
    return next
  }

  /**
   * Compiles a candidate (draft or published agent version plus optional part pins), runs the saved case as many times
   * as it asks, evaluates assertions over each run's events, and stores one redacted record. Does not publish agents or registry items, and does
   * not move labels.
   */
  async function runAgentTestCase(
    agentID: string,
    raw: {
      caseID: string
      candidate: {
        agent: { version: number } | { draft: true }
        overrides?: AgentTest.PartOverride[]
      }
      model?: AgentTest.Model
    },
  ): Promise<AgentTest.Run | { errors: FieldError[] } | undefined> {
    if (!specs.has(agentID)) return undefined
    const parsed = AgentTest.RunInput.safeParse(raw)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const input = parsed.data
    const testCase = await agentTestStore.getCase(agentID, input.caseID)
    if (!testCase) return undefined

    const createdAt = new Date().toISOString()
    const facts = {
      caseRevision: testCase.revision,
      fixtureRevision: { revision: testCase.datasetRevision, hash: datasetHash(testCase.dataset) },
    }
    let manifest: ReleaseContract.Manifest | undefined
    const runID = Id.create("agentTestRun")
    let identity: AgentTest.Identity | undefined
    const baseRun = (): AgentTest.Run =>
      AgentTest.Run.parse({
        id: runID,
        caseID: testCase.id,
        candidate: input.candidate,
        model: input.model,
        ...(identity ? { identity } : {}),
        ...(manifest ? { manifest } : {}),
        ...facts,
        status: "pending",
        results: [],
        createdAt,
        finishedAt: null,
      })

    const finish = async (
      status: AgentTest.RunStatus,
      results: AgentTest.AssertionResult[] = [],
      error?: string,
    ): Promise<AgentTest.Run> => {
      const secrets = redactionValues()
      const record = AgentTest.Run.parse(
        redactValue(
          {
            ...baseRun(),
            status,
            results,
            ...(error === undefined ? {} : { error }),
            finishedAt: new Date().toISOString(),
          },
          secrets,
        ),
      )
      return agentTestStore.createRun(agentID, record)
    }

    const identityOf = (target: AgentTest.Identity["target"]): AgentTest.Identity => ({
      target,
      compiler: ReleaseContract.COMPILER,
      caseHash: ReleaseGate.caseHash(testCase),
    })

    let agentSpec: AgentSpecContract.Info
    let agentVersion: number | undefined
    let release: ReleaseContract.Info | undefined
    if ("draft" in input.candidate.agent) {
      const draft = specs.get(agentID)
      if (!draft) return undefined
      agentSpec = draft
      identity = identityOf({ kind: "draft", revision: specRevisions.get(agentID) ?? 1, hash: Hash.agent(draft) })
    } else {
      const record = await options.agents.version(agentID, input.candidate.agent.version)
      if (!record) return finish("error", [], `Agent has no published version ${input.candidate.agent.version}`)
      agentSpec = record.spec
      agentVersion = record.version
      release = record.release
      identity = identityOf({ kind: "version", version: record.version, hash: record.hash })
    }

    const overrideVersions = new Map<string, number>()
    for (const [index, override] of input.candidate.overrides.entries()) {
      const live = items.get(override.id)
      if (!live || live.kind !== override.kind)
        return finish("error", [], `Override ${index}: unknown ${override.kind} '${override.id}'`)
      const version = await options.registry.version(override.id, override.version)
      if (!version)
        return finish(
          "error",
          [],
          `Override ${index}: ${override.kind} '${live.name}' has no version ${override.version}`,
        )
      const restored = itemAtVersion(live, version)
      if ("error" in restored) return finish("error", [], `Override ${index}: ${restored.error}`)
      overrideVersions.set(override.id, override.version)
    }

    // A release is tested as published; anything else is resolved now, the same way publishing would.
    const resolved = release
      ? { node: withPartVersions(release.manifest.agent, overrideVersions) }
      : resolveNode(agentSpec, { partVersions: overrideVersions })
    const failed = (errors: FieldError[]) =>
      finish("error", [], errors.map((error) => `${error.path.join(".")}: ${error.message}`).join("; "))
    if ("errors" in resolved) return failed(resolved.errors)
    const compiled = compileNode(resolved.node, agentSpec, { agentVersion })
    if ("errors" in compiled) return failed(compiled.errors)
    manifest = ReleaseContract.Manifest.parse({ compiler: ReleaseContract.COMPILER, agent: resolved.node })
    identity = { ...identity!, digest: Release.digest(manifest) }

    await agentTestStore.createRun(agentID, {
      ...baseRun(),
      status: "running",
    })

    const attempt = () => runAgentTestTrial(testCase, input.model, agentSpec, compiled.agent)
    try {
      const summary = await AgentTestTrials.run(testCase, attempt, (spent) => redactText(spent, redactionValues()))
      const finished = AgentTest.Run.parse(
        redactValue({ ...baseRun(), ...summary, finishedAt: new Date().toISOString() }, redactionValues()),
      )
      return (await agentTestStore.updateRun(agentID, finished)) ?? finished
    } catch (cause) {
      const secrets = redactionValues()
      const failed = AgentTest.Run.parse(
        redactValue(
          { ...baseRun(), status: "error", error: message(cause), finishedAt: new Date().toISOString() },
          secrets,
        ),
      )
      return (await agentTestStore.updateRun(agentID, failed)) ?? failed
    }
  }

  /** One run of a case behind fresh walls: its own fixtures, files, memory, approvals and store. */
  async function runAgentTestTrial(
    testCase: AgentTest.Case,
    model: AgentTest.Model,
    agentSpec: AgentSpecContract.Info,
    compiled: Agent.Info,
  ): Promise<AgentTestTrials.Attempt> {
    const isolation = AgentTestIsolation.create({
      testCase,
      model,
      nativeSource: nativeSourceOf,
      guardrail: (id) => {
        const item = items.get(id)
        return item?.kind === "guardrail" ? { name: item.name, type: item.spec.type } : undefined
      },
    })
    const candidate = isolation.agent(compiled)
    const testAgents: Agent.Registry = {
      get: (id) => {
        if (id === agentSpec.id) return candidate
        const other = registry.get(id)
        return other && isolation.agent(other)
      },
      list: () => [
        candidate,
        ...registry.list().flatMap((agent) => (agent.id === agentSpec.id ? [] : [isolation.agent(agent)])),
      ],
      default: () => candidate,
    }
    const testStore = Store.memory()
    // Scripted checks wiring with a fixed model; agent uses the candidate's configured provider (never options.model).
    const scripted = () =>
      testCase.script
        ? ScriptedModel.create(testCase.script.map((reply) => ({ ...reply }))).model
        : (options.model ?? ScriptedModel.create([{ text: "" }]).model)
    const testHost = Host.create(config, testAgents, {
      currentProvider,
      store: testStore,
      workspaceFiles: async (runID) =>
        (await isolation.artifacts.listWorkspace(runID)).map((file) => ({
          filename: file.filename,
          mediaType: file.mediaType,
        })),
      ...(model === "scripted" ? { model: scripted() } : {}),
      settings: (agent?: Host.Choice): Host.Settings => {
        const base = {
          ...state.settings,
          ...(agent as ReleasedAgent | undefined)?.release,
          // Test cases run one at a time on their own engine, outside the platform's run limits.
          runLimits: {},
          ...(isolation.permissionTimeoutSeconds === undefined
            ? {}
            : { permissionTimeoutSeconds: isolation.permissionTimeoutSeconds }),
        }
        if (!agent?.provider) return base
        const record = providerRecords.get(agent.provider)
        const apiKey = providerKeys.get(agent.provider)
        const model = agent.model ?? record?.info.models[0]
        if (!record || apiKey === undefined || model === undefined) return base
        const price = record.info.pricing?.[model]
        return {
          ...base,
          provider: {
            kind: record.info.kind,
            api: record.info.api,
            model,
            capabilities: ModelCapabilities.of(record.info, model),
            apiKey,
            ...(record.info.baseUrl ? { baseURL: record.info.baseUrl } : {}),
            ...(price ? { price } : {}),
          },
        }
      },
    })
    // Approvals are answered by the case's script; permission.asked is recorded either way.
    testHost.engine.subscribeAll((event) => {
      if (event.type !== "permission.asked") return
      const reply = isolation.approve(event.request.tool)
      if (reply) void testHost.engine.permission.reply(event.request.id, reply)
    })

    // Turns after the first continue a session, which needs a title of its own so that none is generated.
    const session = testCase.conversation
      ? await testHost.engine.createSession({ agentID: agentSpec.id, title: testCase.name })
      : undefined
    const secrets = redactionValues()
    const redact = (text: string) => redactText(text, secrets)
    const { outcome, runs, latencyMs, transcript, cut } = await AgentTestConversation.run({
      task: testCase.task,
      conversation: testCase.conversation,
      redact,
      userModel: (user) => providerModel(user.provider, user.model),
      unanswered: () => isolation.strict && isolation.unmatched.length > 0,
      async send(message, turn) {
        const started = performance.now()
        const outcome = await testHost.engine.run({
          task: message,
          ...(turn && session ? {} : { agentID: agentSpec.id }),
          ...(session ? { sessionID: session.id } : {}),
        })
        const latencyMs = Math.round(performance.now() - started)
        return { outcome, latencyMs, runs: await testRuns(testStore, outcome.runID) }
      },
    })
    const files = await Promise.all(runs.map((run) => isolation.artifacts.list(run.info.id)))
    const results = await AgentTestAssertions.evaluate(
      testCase.assertions,
      {
        outcome,
        runs,
        files: [...new Set(files.flat().map((file) => file.filename))],
        latencyMs,
        guardrailName: (id) => items.get(id)?.name,
      },
      {
        task: testCase.task,
        judgeModel: (assertion) => providerModel(assertion.provider, assertion.model),
        redact,
        skipJudge: isolation.strict && isolation.unmatched.length > 0,
        ...(transcript ? { transcript } : {}),
      },
    )
    const unmatched = [...new Set(isolation.unmatched)]
    return {
      results,
      spent: outcome.usage,
      latencyMs,
      unmatched,
      incomplete: isolation.strict && unmatched.length > 0,
      ...(cut === undefined ? {} : { cut }),
      ...(transcript ? { transcript } : {}),
    }
  }

  /** The run under test and every run it delegated to, with what each recorded. */
  async function testRuns(store: Store.Store, runID: string): Promise<AgentTestAssertions.Evidence["runs"]> {
    const info = await store.get(runID)
    if (!info) return []
    const [events, writes, children] = await Promise.all([
      store.events(runID),
      store.writes(runID),
      store.children(runID),
    ])
    const nested = await Promise.all(children.map((child) => testRuns(store, child.id)))
    return [{ info, events, writes }, ...nested.flat()]
  }

  /** The native source a compiled tool came from, when its toolbox holds the platform's built-in tools. */
  function nativeSourceOf(tool: Tool.Info) {
    const { toolboxID, toolboxVersion, sourceID } = tool.pin ?? {}
    if (toolboxID === undefined) return undefined
    const source = versionsOf(toolboxID).find((entry) => entry.version === toolboxVersion)?.spec.sources[0]
    return source?.type === "native" && source.id === sourceID ? source.id : undefined
  }

  function itemMaintainerInfos(itemID: string): Registry.Maintainer[] {
    return (itemMaintainers.get(itemID) ?? []).map((id) => ({
      id: id as Registry.Maintainer["id"],
      name: options.userName?.(id) ?? id,
    }))
  }

  function itemView(item: Registry.Item): Registry.Item {
    return { ...item, maintainers: itemMaintainerInfos(item.id) } as Registry.Item
  }

  function requireItemMaintainer(itemID: string, actor: Auth.Actor): void {
    if (workspaces.hides("registry", itemID, actor)) throw new Access.ForbiddenError("Workspace role required")
    workspaces.requireBuilder("registry", itemID, actor)
    Access.requireItemMaintainer(itemMaintainers.get(itemID) ?? [], actor)
  }

  async function saveItemMaintainers(itemID: string, maintainers: readonly string[]): Promise<void> {
    const unique = [...new Set(maintainers)]
    await options.registry.saveMaintainers(itemID, unique)
    itemMaintainers.set(itemID, unique)
  }

  async function reloadRegistryChanges(): Promise<void> {
    registryChanges.clear()
    for (const change of await options.registry.changeRequests()) registryChanges.set(change.id, change)
  }

  function registryChangesOf(itemID: string): RegistryStore.ChangeRequestRecord[] {
    return [...registryChanges.values()].filter((change) => change.itemID === itemID)
  }

  function registryChangeByID(itemID: string, changeID: string): RegistryStore.ChangeRequestRecord | undefined {
    const change = registryChanges.get(changeID)
    return change && change.itemID === itemID ? change : undefined
  }

  function toRegistryChange(record: RegistryStore.ChangeRequestRecord): Registry.ChangeRequest {
    return {
      id: record.id as Registry.ChangeRequest["id"],
      itemID: record.itemID,
      baseVersion: record.baseVersion,
      revision: record.revision,
      state: record.state,
      title: record.title,
      description: record.description,
      spec: structuredClone(record.spec),
      hash: record.hash,
      authorID: record.authorID as Registry.ChangeRequest["authorID"],
      authorName: record.authorName,
      review: record.review ? structuredClone(record.review) : null,
      ...(record.conflicts === undefined ? {} : { conflicts: structuredClone(record.conflicts) }),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    }
  }

  function registryChangeConflict(
    change: RegistryStore.ChangeRequestRecord,
    expectedRevision: number,
  ): SavedRegistryChange | undefined {
    if (change.revision === expectedRevision) return undefined
    return {
      conflict: {
        fields: [
          {
            path: ["expectedRevision"],
            message: `Change request is at revision ${change.revision}; expected ${expectedRevision}`,
          },
        ],
        current: toRegistryChange(change),
      },
    }
  }

  function registryChangeConflictAfterReload(
    itemID: string,
    changeID: string,
    expectedRevision: number,
  ): SavedRegistryChange {
    const latest = registryChangeByID(itemID, changeID)
    if (!latest) return { errors: [{ path: ["changeID"], message: `Unknown change request '${changeID}'` }] }
    return {
      conflict: {
        fields: [
          {
            path: ["expectedRevision"],
            message: `Change request is at revision ${latest.revision}; expected ${expectedRevision}`,
          },
        ],
        current: toRegistryChange(latest),
      },
    }
  }

  async function persistRegistryChange(
    record: RegistryStore.ChangeRequestRecord,
    expectedRevision?: number,
  ): Promise<RegistryStore.ChangeRequestRecord | undefined> {
    try {
      await options.registry.saveChangeRequest(record, expectedRevision)
    } catch (cause) {
      if (cause instanceof RegistryStore.ConflictError) {
        await reloadRegistryChanges()
        return undefined
      }
      throw cause
    }
    registryChanges.set(record.id, record)
    return record
  }

  function registryInputAtVersion(
    item: Registry.Item,
    record: RegistryStore.VersionRecord,
  ): Registry.Input | undefined {
    const raw = record.spec
    if (item.kind === "skill") {
      const body = typeof raw.body === "string" ? raw.body : ""
      const description = typeof raw.description === "string" ? raw.description : item.description
      const parsed = Registry.Input.safeParse({
        kind: "skill",
        name: item.name,
        category: item.category,
        description,
        spec: { body },
      })
      return parsed.success ? parsed.data : undefined
    }
    const parsed = Registry.Input.safeParse({
      kind: item.kind,
      name: item.name,
      category: item.category,
      description: item.description,
      spec: raw,
    })
    return parsed.success ? parsed.data : undefined
  }

  function itemFromChangeInput(base: Registry.Item, input: Registry.Input): Registry.Item {
    const now = new Date().toISOString()
    const common = {
      id: base.id,
      kind: input.kind,
      name: input.name,
      category: input.category,
      description: input.description,
      createdAt: base.createdAt,
      updatedAt: now,
      revision: base.revision,
      labels: { ...base.labels },
    }
    if (input.kind === "skill") {
      return {
        ...common,
        kind: "skill",
        spec: {
          body: input.spec.body,
          files: base.kind === "skill" ? base.spec.files : [],
          ...(base.kind === "skill" ? Registry.skillTerms(base.spec) : {}),
        },
      } as Registry.Item
    }
    return { ...common, spec: input.spec } as Registry.Item
  }

  function registryChangeErrors(base: Registry.Item, input: Registry.Input): FieldError[] {
    if (input.kind !== base.kind)
      return [{ path: ["kind"], message: `Cannot change '${base.kind}' to '${input.kind}'` }]
    const errors: FieldError[] = []
    const others = [...items.values()].filter((entry) => entry.id !== base.id && entry.kind === input.kind)
    if (others.some((entry) => entry.name.toLowerCase() === input.name.toLowerCase()))
      errors.push({ path: ["name"], message: `A ${input.kind} named '${input.name}' already exists` })
    if (input.kind === "guardrail") errors.push(...guardrailReferenceErrors(input.spec))
    const candidate = itemFromChangeInput(base, input)
    for (const finding of itemStaticChecks(candidate)) {
      if (finding.level === "error") errors.push({ path: finding.path, message: finding.message })
    }
    return errors
  }

  async function openRegistryChange(
    item: Registry.Item,
    rawInput: Registry.OpenChangeInput,
    actor: Auth.Actor,
  ): Promise<SavedRegistryChange> {
    workspaces.requireBuilder("registry", item.id, actor)
    const parsed = Registry.OpenChangeInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const base = itemHistory.get(item.id)?.get(parsed.data.baseVersion)
    if (!base)
      return {
        errors: [{ path: ["baseVersion"], message: `Version ${parsed.data.baseVersion} is not a published version` }],
      }
    const spec = registryInputAtVersion(item, base)
    if (!spec)
      return { errors: [{ path: ["baseVersion"], message: `Version ${parsed.data.baseVersion} cannot be rebuilt` }] }
    const candidate = itemFromChangeInput(item, spec)
    const now = new Date().toISOString()
    const change: RegistryStore.ChangeRequestRecord = {
      id: Id.create("changeRequest"),
      itemID: item.id,
      baseVersion: base.version,
      revision: 1,
      state: "open",
      title: parsed.data.title ?? "",
      description: parsed.data.description ?? "",
      spec,
      hash: Hash.item(candidate),
      authorID: actor.id,
      authorName: actor.name,
      review: null,
      createdAt: now,
      updatedAt: now,
    }
    const saved = await persistRegistryChange(change)
    if (!saved) return { errors: [{ path: ["id"], message: "The change request could not be saved; retry." }] }
    return { change: toRegistryChange(saved) }
  }

  async function updateRegistryChange(
    item: Registry.Item,
    changeID: string,
    rawInput: Registry.UpdateChangeInput,
    actor: Auth.Actor,
  ): Promise<SavedRegistryChange | undefined> {
    const change = registryChangeByID(item.id, changeID)
    if (!change) return undefined
    workspaces.requireBuilder("registry", item.id, actor)
    if (change.authorID !== actor.id) throw new Access.ForbiddenError("Only the author may edit this change request")
    const parsed = Registry.UpdateChangeInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = registryChangeConflict(change, parsed.data.expectedRevision)
    if (stale) return stale
    if (change.state === "approved" || change.state === "superseded")
      return { errors: [{ path: ["state"], message: `Change request is already ${change.state}` }] }
    const { expectedRevision: _expected, title, description, ...fields } = parsed.data
    const candidateInput = Registry.Input.safeParse({
      ...fields,
      description: description ?? change.spec.description,
    })
    if (!candidateInput.success) return { errors: zodErrors(candidateInput.error.issues) }
    requireGuardrailAuthor(candidateInput.data, actor)
    const errors = registryChangeErrors(item, candidateInput.data)
    if (errors.length) return { errors }
    const candidate = itemFromChangeInput(item, candidateInput.data)
    const now = new Date().toISOString()
    const next: RegistryStore.ChangeRequestRecord = {
      ...change,
      revision: change.revision + 1,
      state: change.state === "rejected" ? "open" : change.state,
      title: title === undefined ? change.title : title,
      description: description === undefined ? change.description : description,
      spec: candidateInput.data,
      hash: Hash.item(candidate),
      conflicts: undefined,
      updatedAt: now,
    }
    delete next.conflicts
    const saved = await persistRegistryChange(next, change.revision)
    if (!saved) return registryChangeConflictAfterReload(item.id, changeID, change.revision)
    return { change: toRegistryChange(saved) }
  }

  async function submitRegistryChange(
    item: Registry.Item,
    changeID: string,
    rawInput: Registry.ChangeSubmitInput,
    actor: Auth.Actor,
  ): Promise<SavedRegistryChange | undefined> {
    const change = registryChangeByID(item.id, changeID)
    if (!change) return undefined
    workspaces.requireBuilder("registry", item.id, actor)
    if (change.authorID !== actor.id) throw new Access.ForbiddenError("Only the author may submit this change request")
    const parsed = Registry.ChangeSubmitInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = registryChangeConflict(change, parsed.data.expectedRevision)
    if (stale) return stale
    if (change.state === "approved" || change.state === "superseded")
      return { errors: [{ path: ["state"], message: `Change request is already ${change.state}` }] }
    const now = new Date().toISOString()
    const review = Change.Review.parse({
      id: Id.create("changeReview"),
      changeID: change.id,
      version: change.baseVersion,
      hash: change.hash,
      submitterID: actor.id,
      submitterName: actor.name,
      state: "pending",
      note: parsed.data.note ?? null,
      decisionNote: null,
      reviewerID: null,
      reviewerName: null,
      publishedVersion: null,
      revision: change.revision,
      createdAt: now,
      decidedAt: null,
    })
    const next: RegistryStore.ChangeRequestRecord = {
      ...change,
      state: "submitted",
      review,
      updatedAt: now,
    }
    const saved = await persistRegistryChange(next, change.revision)
    if (!saved) return registryChangeConflictAfterReload(item.id, changeID, change.revision)
    return { change: toRegistryChange(saved) }
  }

  async function approveRegistryChange(
    item: Registry.Item,
    changeID: string,
    rawInput: Registry.ChangeDecideInput,
    actor: Auth.Actor,
  ): Promise<SavedRegistryChange | undefined> {
    requireItemMaintainer(item.id, actor)
    const change = registryChangeByID(item.id, changeID)
    if (!change) return undefined
    if (change.authorID === actor.id && !Access.isAdmin(actor))
      throw new Access.ForbiddenError("A maintainer other than the author must approve a change request")
    const parsed = Registry.ChangeDecideInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = registryChangeConflict(change, parsed.data.expectedRevision)
    if (stale) return stale
    if (change.state !== "submitted")
      return {
        errors: [
          { path: ["state"], message: `Change request is ${change.state}; only submitted changes can be approved` },
        ],
      }
    const review = change.review
    if (!review || review.state !== "pending")
      return { errors: [{ path: ["review"], message: "Submit the change request for review before approving" }] }
    if (review.revision !== change.revision || review.hash !== change.hash)
      return {
        errors: [
          {
            path: ["review"],
            message:
              "The change request changed since this review was submitted; submit the current revision for review",
          },
        ],
      }
    const versions = await options.registry.versions(item.id)
    const latest = versions.at(-1)
    if (!latest || change.baseVersion !== latest.version)
      return {
        errors: [
          {
            path: ["baseVersion"],
            message: `The change request is based on version ${change.baseVersion}; rebase onto the published version first`,
          },
        ],
      }
    if (change.conflicts && change.conflicts.length)
      return {
        errors: [
          { path: ["conflicts"], message: "Resolve the rebase conflicts before publishing this change request" },
        ],
      }
    requireGuardrailAuthor(change.spec, actor)
    const errors = registryChangeErrors(item, change.spec)
    if (errors.length) return { errors }
    const candidate = itemFromChangeInput(item, change.spec)
    const decisionNote = parsed.data.note ?? null
    const published = await persistItem(candidate, item, {
      author: actor.id,
      ...(decisionNote === null ? {} : { changelog: decisionNote }),
      expectedRevision: itemRevisions.get(item.id),
    })
    if (!published.ok) return { errors: published.conflict.fields }
    const afterVersions = await options.registry.versions(item.id)
    const publishedVersion = afterVersions.at(-1)?.version ?? null
    const now = new Date().toISOString()
    const approvedReview = Change.Review.parse({
      ...review,
      state: "approved",
      decisionNote,
      reviewerID: actor.id,
      reviewerName: actor.name,
      publishedVersion,
      decidedAt: now,
    })
    const next: RegistryStore.ChangeRequestRecord = {
      ...change,
      state: "approved",
      review: approvedReview,
      updatedAt: now,
    }
    const saved = await persistRegistryChange(next, change.revision)
    if (!saved) return registryChangeConflictAfterReload(item.id, changeID, change.revision)
    return { change: toRegistryChange(saved) }
  }

  async function rejectRegistryChange(
    item: Registry.Item,
    changeID: string,
    rawInput: Registry.ChangeDecideInput,
    actor: Auth.Actor,
  ): Promise<SavedRegistryChange | undefined> {
    requireItemMaintainer(item.id, actor)
    const change = registryChangeByID(item.id, changeID)
    if (!change) return undefined
    const parsed = Registry.ChangeDecideInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = registryChangeConflict(change, parsed.data.expectedRevision)
    if (stale) return stale
    if (change.state !== "submitted")
      return {
        errors: [
          { path: ["state"], message: `Change request is ${change.state}; only submitted changes can be rejected` },
        ],
      }
    const review = change.review
    if (!review || review.state !== "pending")
      return { errors: [{ path: ["review"], message: "Submit the change request for review before rejecting" }] }
    if (review.revision !== change.revision)
      return {
        errors: [
          {
            path: ["review"],
            message:
              "The change request changed since this review was submitted; submit the current revision for review",
          },
        ],
      }
    const now = new Date().toISOString()
    const rejected = Change.Review.parse({
      ...review,
      state: "rejected",
      decisionNote: parsed.data.note ?? null,
      reviewerID: actor.id,
      reviewerName: actor.name,
      decidedAt: now,
    })
    const next: RegistryStore.ChangeRequestRecord = {
      ...change,
      state: "rejected",
      review: rejected,
      updatedAt: now,
    }
    const saved = await persistRegistryChange(next, change.revision)
    if (!saved) return registryChangeConflictAfterReload(item.id, changeID, change.revision)
    return { change: toRegistryChange(saved) }
  }

  async function rebaseRegistryChange(
    item: Registry.Item,
    changeID: string,
    rawInput: Registry.ChangeRebaseInput,
    actor: Auth.Actor,
  ): Promise<SavedRegistryChange | undefined> {
    const change = registryChangeByID(item.id, changeID)
    if (!change) return undefined
    workspaces.requireBuilder("registry", item.id, actor)
    if (change.authorID !== actor.id) requireItemMaintainer(item.id, actor)
    const parsed = Registry.ChangeRebaseInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = registryChangeConflict(change, parsed.data.expectedRevision)
    if (stale) return stale
    if (change.state === "approved" || change.state === "superseded")
      return { errors: [{ path: ["state"], message: `Change request is already ${change.state}` }] }
    const versions = await options.registry.versions(item.id)
    const latest = versions.at(-1)
    if (!latest)
      return { errors: [{ path: ["baseVersion"], message: "The item has no published version to rebase onto" }] }
    const baseRecord = itemHistory.get(item.id)?.get(change.baseVersion)
    if (!baseRecord)
      return { errors: [{ path: ["baseVersion"], message: `Base version ${change.baseVersion} does not exist` }] }
    if (baseRecord.version === latest.version) return { change: toRegistryChange(change) }
    const baseInput = registryInputAtVersion(item, baseRecord)
    const latestInput = registryInputAtVersion(item, latest)
    if (!baseInput || !latestInput)
      return { errors: [{ path: ["baseVersion"], message: "The published version cannot be rebuilt" }] }
    const merged = ToolboxChanges.merge(baseInput, change.spec, latestInput)
    const candidate = itemFromChangeInput(item, merged.spec)
    const now = new Date().toISOString()
    const next: RegistryStore.ChangeRequestRecord = {
      ...change,
      baseVersion: latest.version,
      revision: change.revision + 1,
      spec: merged.spec,
      hash: Hash.item(candidate),
      conflicts: merged.conflicts,
      updatedAt: now,
    }
    const saved = await persistRegistryChange(next, change.revision)
    if (!saved) return registryChangeConflictAfterReload(item.id, changeID, change.revision)
    return { change: toRegistryChange(saved) }
  }

  function agentMaintainerInfos(agentID: string): AgentSpecContract.Maintainer[] {
    return (agentMaintainers.get(agentID) ?? []).map((id) => ({
      id: id as AgentSpecContract.Maintainer["id"],
      name: options.userName?.(id) ?? id,
    }))
  }

  function requireAgentMaintainer(agentID: string, actor: Auth.Actor): void {
    if (workspaces.hides("agent", agentID, actor)) throw new Access.ForbiddenError("Workspace role required")
    workspaces.requireBuilder("agent", agentID, actor)
    Access.requireAgentMaintainer(agentMaintainers.get(agentID) ?? [], actor)
  }

  function requireAgentRead(agentID: string, actor: Auth.Actor): void {
    if (workspaces.hides("agent", agentID, actor)) throw new Access.ForbiddenError("No agent with that ID")
    Access.requireAgentRead(agentMaintainers.get(agentID) ?? [], actor)
  }

  async function saveAgentMaintainers(agentID: string, maintainers: readonly string[]): Promise<void> {
    const unique = [...new Set(maintainers)]
    await options.agents.saveMaintainers(agentID, unique)
    agentMaintainers.set(agentID, unique)
  }

  async function reloadAgentChanges(): Promise<void> {
    agentChanges.clear()
    for (const change of await options.agents.changeRequests()) agentChanges.set(change.id, change)
  }

  function agentChangesOf(agentID: string): AgentStore.ChangeRequestRecord[] {
    return [...agentChanges.values()].filter((change) => change.agentID === agentID)
  }

  function agentChangeByID(agentID: string, changeID: string): AgentStore.ChangeRequestRecord | undefined {
    const change = agentChanges.get(changeID)
    return change && change.agentID === agentID ? change : undefined
  }

  function toAgentChange(record: AgentStore.ChangeRequestRecord): AgentSpecContract.ChangeRequest {
    return {
      id: record.id as AgentSpecContract.ChangeRequest["id"],
      agentID: record.agentID as AgentSpecContract.ChangeRequest["agentID"],
      baseVersion: record.baseVersion,
      revision: record.revision,
      state: record.state,
      title: record.title,
      description: record.description,
      spec: structuredClone(record.spec),
      hash: record.hash,
      authorID: record.authorID as AgentSpecContract.ChangeRequest["authorID"],
      authorName: record.authorName,
      review: record.review ? structuredClone(record.review) : null,
      ...(record.conflicts === undefined ? {} : { conflicts: structuredClone(record.conflicts) }),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    }
  }

  function agentChangeConflict(
    change: AgentStore.ChangeRequestRecord,
    expectedRevision: number,
  ): SavedAgentChange | undefined {
    if (change.revision === expectedRevision) return undefined
    return {
      conflict: {
        fields: [
          {
            path: ["expectedRevision"],
            message: `Change request is at revision ${change.revision}; expected ${expectedRevision}`,
          },
        ],
        current: toAgentChange(change),
      },
    }
  }

  function agentChangeConflictAfterReload(
    agentID: string,
    changeID: string,
    expectedRevision: number,
  ): SavedAgentChange {
    const latest = agentChangeByID(agentID, changeID)
    if (!latest) return { errors: [{ path: ["changeID"], message: `Unknown change request '${changeID}'` }] }
    return {
      conflict: {
        fields: [
          {
            path: ["expectedRevision"],
            message: `Change request is at revision ${latest.revision}; expected ${expectedRevision}`,
          },
        ],
        current: toAgentChange(latest),
      },
    }
  }

  async function persistAgentChange(
    record: AgentStore.ChangeRequestRecord,
    expectedRevision?: number,
  ): Promise<AgentStore.ChangeRequestRecord | undefined> {
    try {
      await options.agents.saveChangeRequest(record, expectedRevision)
    } catch (cause) {
      if (cause instanceof AgentStore.ConflictError) {
        await reloadAgentChanges()
        return undefined
      }
      throw cause
    }
    agentChanges.set(record.id, record)
    return record
  }

  function agentChangeErrors(spec: AgentSpecContract.Info): FieldError[] {
    const errors: FieldError[] = [...AgentSpecContract.boundViolations(spec)]
    const foreign = foreignReferences(spec, workspaces.workspaceOf("agent", spec.id))
    if (foreign.length) return [...errors, ...foreign]
    const others = [...specs.values()].filter((other) => other.id !== spec.id)
    if (others.some((other) => other.name.toLowerCase() === spec.name.toLowerCase()))
      errors.push({ path: ["name"], message: `An agent named '${spec.name}' already exists` })
    const result = compile(spec)
    if ("errors" in result) errors.push(...result.errors)
    errors.push(...ProviderSwitch.errors(spec, switchApprovals()))
    return errors
  }

  async function openAgentChange(
    agentID: string,
    rawInput: AgentSpecContract.OpenChangeInput,
    actor: Auth.Actor,
  ): Promise<SavedAgentChange | undefined> {
    if (!specs.has(agentID)) return undefined
    requireAgentRead(agentID, actor)
    workspaces.requireBuilder("agent", agentID, actor)
    const parsed = AgentSpecContract.OpenChangeInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const base = versionRecordOfAgent(agentID, parsed.data.baseVersion)
    if (!base)
      return {
        errors: [{ path: ["baseVersion"], message: `Version ${parsed.data.baseVersion} is not a published version` }],
      }
    const now = new Date().toISOString()
    const change: AgentStore.ChangeRequestRecord = {
      id: Id.create("changeRequest"),
      agentID,
      baseVersion: base.version,
      revision: 1,
      state: "open",
      title: parsed.data.title ?? "",
      description: parsed.data.description ?? "",
      spec: structuredClone(base.spec),
      hash: base.hash,
      authorID: actor.id,
      authorName: actor.name,
      review: null,
      createdAt: now,
      updatedAt: now,
    }
    const saved = await persistAgentChange(change)
    if (!saved) return { errors: [{ path: ["id"], message: "The change request could not be saved; retry." }] }
    return { change: toAgentChange(saved) }
  }

  async function updateAgentChange(
    agentID: string,
    changeID: string,
    rawInput: AgentSpecContract.UpdateChangeInput,
    actor: Auth.Actor,
  ): Promise<SavedAgentChange | undefined> {
    const change = agentChangeByID(agentID, changeID)
    if (!change) return undefined
    workspaces.requireBuilder("agent", agentID, actor)
    if (change.authorID !== actor.id) throw new Access.ForbiddenError("Only the author may edit this change request")
    const parsed = AgentSpecContract.UpdateChangeInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = agentChangeConflict(change, parsed.data.expectedRevision)
    if (stale) return stale
    if (change.state === "approved" || change.state === "superseded")
      return { errors: [{ path: ["state"], message: `Change request is already ${change.state}` }] }
    const { expectedRevision: _expected, title, description, ...fields } = parsed.data
    const candidateInput = AgentSpecContract.Info.safeParse({
      ...fields,
      description: description ?? change.spec.description,
      id: agentID,
    })
    if (!candidateInput.success) return { errors: zodErrors(candidateInput.error.issues) }
    const errors = agentChangeErrors(candidateInput.data)
    if (errors.length) return { errors }
    const now = new Date().toISOString()
    const next: AgentStore.ChangeRequestRecord = {
      ...change,
      revision: change.revision + 1,
      state: change.state === "rejected" ? "open" : change.state,
      title: title === undefined ? change.title : title,
      description: description === undefined ? change.description : description,
      spec: candidateInput.data,
      hash: Hash.agent(candidateInput.data),
      updatedAt: now,
    }
    delete next.conflicts
    const saved = await persistAgentChange(next, change.revision)
    if (!saved) return agentChangeConflictAfterReload(agentID, changeID, change.revision)
    return { change: toAgentChange(saved) }
  }

  async function submitAgentChange(
    agentID: string,
    changeID: string,
    rawInput: AgentSpecContract.ChangeSubmitInput,
    actor: Auth.Actor,
  ): Promise<SavedAgentChange | undefined> {
    const change = agentChangeByID(agentID, changeID)
    if (!change) return undefined
    workspaces.requireBuilder("agent", agentID, actor)
    if (change.authorID !== actor.id) throw new Access.ForbiddenError("Only the author may submit this change request")
    const parsed = AgentSpecContract.ChangeSubmitInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = agentChangeConflict(change, parsed.data.expectedRevision)
    if (stale) return stale
    if (change.state === "approved" || change.state === "superseded")
      return { errors: [{ path: ["state"], message: `Change request is already ${change.state}` }] }
    const now = new Date().toISOString()
    const review = Change.Review.parse({
      id: Id.create("changeReview"),
      changeID: change.id,
      version: change.baseVersion,
      hash: change.hash,
      submitterID: actor.id,
      submitterName: actor.name,
      state: "pending",
      note: parsed.data.note ?? null,
      decisionNote: null,
      reviewerID: null,
      reviewerName: null,
      publishedVersion: null,
      revision: change.revision,
      createdAt: now,
      decidedAt: null,
    })
    const next: AgentStore.ChangeRequestRecord = { ...change, state: "submitted", review, updatedAt: now }
    const saved = await persistAgentChange(next, change.revision)
    if (!saved) return agentChangeConflictAfterReload(agentID, changeID, change.revision)
    return { change: toAgentChange(saved) }
  }

  async function approveAgentChange(
    agentID: string,
    changeID: string,
    rawInput: AgentSpecContract.ChangeDecideInput,
    actor: Auth.Actor,
  ): Promise<SavedAgentChange | undefined> {
    if (!specs.has(agentID)) return undefined
    requireAgentMaintainer(agentID, actor)
    const change = agentChangeByID(agentID, changeID)
    if (!change) return undefined
    if (change.authorID === actor.id && !Access.isAdmin(actor))
      throw new Access.ForbiddenError("A maintainer other than the author must approve a change request")
    const parsed = AgentSpecContract.ChangeDecideInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = agentChangeConflict(change, parsed.data.expectedRevision)
    if (stale) return stale
    if (change.state !== "submitted")
      return {
        errors: [
          { path: ["state"], message: `Change request is ${change.state}; only submitted changes can be approved` },
        ],
      }
    const review = change.review
    if (!review || review.state !== "pending")
      return { errors: [{ path: ["review"], message: "Submit the change request for review before approving" }] }
    if (review.revision !== change.revision || review.hash !== change.hash)
      return {
        errors: [
          {
            path: ["review"],
            message:
              "The change request changed since this review was submitted; submit the current revision for review",
          },
        ],
      }
    const latest = latestVersionOfAgent(agentID)
    if (!latest || change.baseVersion !== latest.version)
      return {
        errors: [
          {
            path: ["baseVersion"],
            message: `The change request is based on version ${change.baseVersion}; rebase onto the published version first`,
          },
        ],
      }
    if (change.conflicts && change.conflicts.length)
      return {
        errors: [
          { path: ["conflicts"], message: "Resolve the rebase conflicts before publishing this change request" },
        ],
      }
    const spec = structuredClone(change.spec)
    if (spec.id !== agentID)
      return { errors: [{ path: ["spec", "id"], message: "The change request targets another agent" }] }
    const errors = agentChangeErrors(spec)
    if (errors.length) return { errors }
    const others = [...specs.values()].filter((other) => other.id !== agentID)
    const failed = dependentFailure(agentID, spec, publishLabels())
    if (failed) return { errors: [{ path: ["mode"], message: `'${failed}' uses this agent as a subagent` }] }
    const dependents = others.filter((other) => other.subagents.includes(agentID))
    const brokenDependent = dependents.find((other) => "errors" in compile(other, spec))
    if (brokenDependent)
      return {
        errors: [{ path: ["mode"], message: `'${brokenDependent.name}' uses this agent as a subagent` }],
      }
    const frozen = freeze(spec, actor)
    if ("errors" in frozen) return frozen
    let entry: Revision.Entry<AgentSpecContract.Info>
    try {
      entry = await options.agents.saveDraft(agentID, spec, specRevisions.get(agentID))
    } catch (cause) {
      const conflict = await draftConflict(cause, agentID)
      return { errors: conflict.conflict.fields }
    }
    specs.set(agentID, entry.value)
    specRevisions.set(agentID, entry.revision)
    const decisionNote = parsed.data.note ?? null
    const published = await publishVersionFor(entry.value, {
      changelog: decisionNote,
      author: actor.id,
      expectedRevision: entry.revision,
      promote: autoPromote(),
      release: frozen.release,
    })
    if (!published.ok) {
      if (published.cause instanceof Revision.ConflictError) {
        const conflict = await draftConflict(published.cause, agentID)
        return { errors: conflict.conflict.fields }
      }
      return { errors: [{ path: ["id"], message: message(published.cause) }] }
    }
    refresh()
    const now = new Date().toISOString()
    const approvedReview = Change.Review.parse({
      ...review,
      state: "approved",
      decisionNote,
      reviewerID: actor.id,
      reviewerName: actor.name,
      publishedVersion: published.record.version,
      decidedAt: now,
    })
    const next: AgentStore.ChangeRequestRecord = {
      ...change,
      state: "approved",
      review: approvedReview,
      updatedAt: now,
    }
    const saved = await persistAgentChange(next, change.revision)
    if (!saved) return agentChangeConflictAfterReload(agentID, changeID, change.revision)
    return { change: toAgentChange(saved) }
  }

  async function rejectAgentChange(
    agentID: string,
    changeID: string,
    rawInput: AgentSpecContract.ChangeDecideInput,
    actor: Auth.Actor,
  ): Promise<SavedAgentChange | undefined> {
    if (!specs.has(agentID)) return undefined
    requireAgentMaintainer(agentID, actor)
    const change = agentChangeByID(agentID, changeID)
    if (!change) return undefined
    const parsed = AgentSpecContract.ChangeDecideInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = agentChangeConflict(change, parsed.data.expectedRevision)
    if (stale) return stale
    if (change.state !== "submitted")
      return {
        errors: [
          { path: ["state"], message: `Change request is ${change.state}; only submitted changes can be rejected` },
        ],
      }
    const review = change.review
    if (!review || review.state !== "pending")
      return { errors: [{ path: ["review"], message: "Submit the change request for review before rejecting" }] }
    if (review.revision !== change.revision)
      return {
        errors: [
          {
            path: ["review"],
            message:
              "The change request changed since this review was submitted; submit the current revision for review",
          },
        ],
      }
    const now = new Date().toISOString()
    const rejected = Change.Review.parse({
      ...review,
      state: "rejected",
      decisionNote: parsed.data.note ?? null,
      reviewerID: actor.id,
      reviewerName: actor.name,
      decidedAt: now,
    })
    const next: AgentStore.ChangeRequestRecord = {
      ...change,
      state: "rejected",
      review: rejected,
      updatedAt: now,
    }
    const saved = await persistAgentChange(next, change.revision)
    if (!saved) return agentChangeConflictAfterReload(agentID, changeID, change.revision)
    return { change: toAgentChange(saved) }
  }

  async function rebaseAgentChange(
    agentID: string,
    changeID: string,
    rawInput: AgentSpecContract.ChangeRebaseInput,
    actor: Auth.Actor,
  ): Promise<SavedAgentChange | undefined> {
    const change = agentChangeByID(agentID, changeID)
    if (!change) return undefined
    workspaces.requireBuilder("agent", agentID, actor)
    if (change.authorID !== actor.id) requireAgentMaintainer(agentID, actor)
    const parsed = AgentSpecContract.ChangeRebaseInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = agentChangeConflict(change, parsed.data.expectedRevision)
    if (stale) return stale
    if (change.state === "approved" || change.state === "superseded")
      return { errors: [{ path: ["state"], message: `Change request is already ${change.state}` }] }
    const latest = latestVersionOfAgent(agentID)
    if (!latest)
      return { errors: [{ path: ["baseVersion"], message: "The agent has no published version to rebase onto" }] }
    const base = versionRecordOfAgent(agentID, change.baseVersion)
    if (!base)
      return {
        errors: [{ path: ["baseVersion"], message: `Base version ${change.baseVersion} does not exist` }],
      }
    if (base.version === latest.version) return { change: toAgentChange(change) }
    const merged = ToolboxChanges.merge(base.spec, change.spec, latest.spec)
    const now = new Date().toISOString()
    const next: AgentStore.ChangeRequestRecord = {
      ...change,
      baseVersion: latest.version,
      revision: change.revision + 1,
      spec: merged.spec,
      hash: Hash.agent(merged.spec),
      conflicts: merged.conflicts,
      updatedAt: now,
    }
    const saved = await persistAgentChange(next, change.revision)
    if (!saved) return agentChangeConflictAfterReload(agentID, changeID, change.revision)
    return { change: toAgentChange(saved) }
  }

  function gateKey(itemID: string, label: string) {
    return `${itemID}\0${label}`
  }

  /**
   * Movable labels reject the reserved `latest` name (auto-moved on publish in phase 2) and empty/invalid slugs.
   */
  function parseMovableLabel(label: string): { ok: true; label: string } | { ok: false; message: string } {
    const name = label.trim()
    if (!name) return { ok: false, message: "Label is required" }
    if (name === "latest") return { ok: false, message: "The latest label is reserved" }
    if (!/^[a-z0-9][a-z0-9_-]*$/i.test(name) || name.length > 40)
      return { ok: false, message: "Use letters, digits, - and _, up to 40 characters" }
    return { ok: true, label: name }
  }

  /**
   * Move a label to a published version. When `requireTests` is on, runs every saved test case of agents that use the
   * item against the candidate version; failures refuse the move unless an admin override reason is supplied and
   * recorded on the release audit.
   */
  async function promoteLabel(
    id: string,
    label: string,
    input: Registry.PromoteInput,
    actor?: Auth.Actor,
  ): Promise<SavedItem | undefined> {
    const item = items.get(id)
    if (!item) return undefined
    if (actor) requireItemMaintainer(id, actor)
    const parsedLabel = parseMovableLabel(label)
    if (!parsedLabel.ok) return { errors: [{ path: ["label"], message: parsedLabel.message }] }
    const parsed = Registry.PromoteInput.safeParse(input)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const target = parsed.data
    if (target.override && (!actor || !Access.isAdmin(actor)))
      throw new Access.ForbiddenError("Only an admin may override a failing label gate")
    const history = await options.registry.versions(id)
    if (!history.some((version) => version.version === target.version))
      return {
        errors: [
          {
            path: ["version"],
            message: `The ${item.kind} '${item.name}' has no published version ${target.version}`,
          },
        ],
      }

    const stored = items.get(id)
    const labels = { ...(stored?.labels ?? {}) }
    const previous = labels[parsedLabel.label]
    if (target.expectedVersion !== undefined && previous !== target.expectedVersion) {
      return {
        conflict: {
          fields: conflictFields("The label changed; reload and retry."),
          current: item,
        },
      }
    }

    const gate = labelGates.get(gateKey(id, parsedLabel.label)) ?? Registry.LabelGate.parse({})
    let usedOverride = false
    if (gate.requireTests) {
      const failures = await evaluatePromotionGate(item, target.version, parsedLabel.label)
      if (failures.length) {
        if (!target.override) {
          return {
            errors: [
              {
                path: ["gate"],
                message: `Label '${parsedLabel.label}' requires passing agent tests; ${failures.length} case(s) failed`,
              },
              ...failures.map((failure) => ({
                path: ["gate", "tests"] as FieldError["path"],
                message: failure,
              })),
            ],
          }
        }
        usedOverride = true
      }
    }

    const reason = target.override?.reason ?? target.reason
    let promoted: Registry.Item
    try {
      promoted = await options.registry.promote(id, parsedLabel.label, target.version, {
        actor: actor?.id ?? "system",
        ...(target.expectedVersion === undefined ? {} : { expectedVersion: target.expectedVersion }),
        ...(reason === undefined ? {} : { reason }),
        override: usedOverride,
      })
    } catch (cause) {
      if (!(cause instanceof Revision.ConflictError)) throw cause
      const current = cause.current as Revision.Entry<Registry.Item> | undefined
      if (current) items.set(id, current.value)
      recompileLabelFollowers(id, parsedLabel.label)
      return {
        conflict: {
          fields: conflictFields("The label changed in storage; reload and retry."),
          current: current?.value,
        },
      }
    }
    items.set(id, promoted)
    recompileLabelFollowers(id, parsedLabel.label)
    if (previous !== target.version) {
      const action = previous !== undefined && target.version < previous ? "rolled_back" : "promoted"
      const record = history.find((entry) => entry.version === target.version)
      await emitWebhook({
        event: `registry.${action}`,
        action,
        itemID: item.id,
        kind: item.kind,
        name: item.name,
        version: target.version,
        label: parsedLabel.label,
        hash: record?.hash ?? "missing",
        actor: actor?.id ?? "system",
        ...(previous === undefined ? {} : { from: previous }),
        ...(reason === undefined ? {} : { reason }),
      })
    }
    return { item: itemView(promoted) }
  }

  /**
   * Runs every saved test case of agents that reference the item, compiling each agent draft with the candidate part
   * version pinned. Returns human-readable failure lines (empty when all pass or no cases exist).
   */
  async function evaluatePromotionGate(item: Registry.Item, version: number, label: string): Promise<string[]> {
    if (item.kind === "guardrail") return []
    const kind = item.kind as "skill" | "prompt" | "policy"
    const failures: string[] = []
    for (const agent of usersOf(item.id)) {
      const cases = await agentTestStore.listCases(agent.id)
      for (const testCase of cases) {
        const run = await runAgentTestCase(agent.id, {
          caseID: testCase.id,
          candidate: {
            agent: { draft: true },
            overrides: [{ kind, id: item.id, version, label }],
          },
          model: "scripted",
        })
        if (!run || "errors" in run) {
          failures.push(
            `Agent '${agent.name}' case '${testCase.name}': ${
              run && "errors" in run ? run.errors.map((error) => error.message).join("; ") : "case could not run"
            }`,
          )
          continue
        }
        if (run.status !== "passed") {
          const detail =
            run.status === "error"
              ? (run.error ?? "error")
              : run.results
                  .filter((result) => !result.passed)
                  .map((result) => result.message ?? `assertion ${result.index} failed`)
                  .join("; ") || run.status
          failures.push(`Agent '${agent.name}' case '${testCase.name}': ${detail}`)
        }
      }
    }
    return failures
  }

  /** Rebuild a live registry item's body from an immutable published version snapshot without changing the head. */
  function itemAtVersion(
    live: Registry.Item,
    record: RegistryStore.VersionRecord,
  ): { item: Registry.Item } | { error: string } {
    if (live.kind === "skill") {
      const body = typeof record.spec.body === "string" ? record.spec.body : ""
      const description = typeof record.spec.description === "string" ? record.spec.description : live.description
      return {
        item: {
          ...live,
          description,
          spec: { body, files: SkillFiles.fromSnapshot(record.spec), ...Registry.skillTerms(record.spec) },
        },
      }
    }
    if (live.kind === "prompt") {
      const parsed = Registry.PromptSpec.safeParse(record.spec)
      if (!parsed.success) return { error: `Invalid prompt snapshot for version ${record.version}` }
      return { item: { ...live, spec: parsed.data } }
    }
    if (live.kind === "policy") {
      const parsed = Registry.PolicySpec.safeParse(record.spec)
      if (!parsed.success) return { error: `Invalid policy snapshot for version ${record.version}` }
      return { item: { ...live, spec: parsed.data } }
    }
    return { item: live }
  }

  function latestVersionOfAgent(id: string): AgentStore.VersionRecord | undefined {
    return agentVersionRecords.get(id)?.at(-1)
  }

  function versionRecordOfAgent(id: string, version: number): AgentStore.VersionRecord | undefined {
    return agentVersionRecords.get(id)?.find((record) => record.version === version)
  }

  function autoPromote() {
    return state.settings.registry.autoPromote !== false
  }

  function publishLabels(): string[] {
    return autoPromote() ? ["latest", "production"] : ["latest"]
  }

  async function reloadAgentReleases(id: string) {
    const [versions, labels, routing] = await Promise.all([
      options.agents.versions(id),
      options.agents.labels(id),
      options.agents.routing(id),
    ])
    agentVersionRecords.set(id, versions)
    agentLabels.set(id, labels)
    agentRouting.set(id, routing)
  }

  async function publishVersionFor(
    spec: AgentSpecContract.Info,
    meta: {
      changelog: string | null
      author: string
      expectedRevision?: number
      promote: boolean
      release: Pick<ReleaseContract.Info, "digest" | "manifest">
    },
  ): Promise<{ ok: true; record: AgentStore.VersionRecord } | { ok: false; cause: unknown }> {
    let record: AgentStore.VersionRecord
    try {
      record = await options.agents.publish(spec.id, {
        author: meta.author,
        changelog: meta.changelog,
        release: meta.release,
        ...(meta.expectedRevision === undefined ? {} : { expectedRevision: meta.expectedRevision }),
      })
    } catch (cause) {
      return { ok: false, cause }
    }
    const versions = [...(agentVersionRecords.get(spec.id) ?? []), record].toSorted(
      (left, right) => left.version - right.version,
    )
    agentVersionRecords.set(spec.id, versions)
    const previousProduction = agentLabels.get(spec.id)?.production
    const labels = { ...(agentLabels.get(spec.id) ?? {}), latest: record.version }
    agentLabels.set(spec.id, labels)
    // A guarded `production` moves only through `promoteAgent`, on evidence.
    const policy = meta.promote ? await options.agents.releasePolicy(spec.id) : undefined
    const promote =
      meta.promote && !(policy && ReleaseGate.guards(policy, "production", agentRouting.get(spec.id)?.production ?? 0))
    if (promote) {
      try {
        const target = await options.agents.promote(spec.id, "production", record.version, { actor: meta.author })
        agentLabels.set(spec.id, { ...labels, [target.label]: target.version })
      } catch (cause) {
        return { ok: false, cause }
      }
    }
    await emitWebhook({
      event: "agent.published",
      action: "published",
      itemID: spec.id,
      kind: "agent",
      name: spec.name,
      version: record.version,
      label: "latest",
      hash: record.hash,
      actor: meta.author,
    })
    if (promote && previousProduction !== record.version) {
      const action =
        previousProduction !== undefined && record.version < previousProduction ? "rolled_back" : "promoted"
      await emitWebhook({
        event: `agent.${action}`,
        action,
        itemID: spec.id,
        kind: "agent",
        name: spec.name,
        version: record.version,
        label: "production",
        hash: record.hash,
        actor: meta.author,
        ...(previousProduction === undefined ? {} : { from: previousProduction }),
      })
    }
    return { ok: true, record }
  }

  function pinsIn(workspaceID: string, agentIDs: readonly string[]) {
    return agentIDs.filter((id) => workspaces.workspaceOf("agent", id) === workspaceID)
  }

  /**
   * Whether an import writes over `existing` or creates something new. Another workspace's resource named by ID does
   * not exist; one found by name is only a taken name, unless an install admin imports without choosing a workspace.
   */
  function importTarget<T extends { id: string }>(
    kind: "agent" | "registry",
    existing: T | undefined,
    byID: boolean,
    actor: Auth.Actor | undefined,
  ): { existing?: T; workspaceID: string; taken?: boolean } {
    if (!workspaces.enforced() || !actor)
      return { ...(existing ? { existing } : {}), workspaceID: workspaces.defaultID() }
    if (existing && (byID || (Access.isAdmin(actor) && workspaces.requested() === undefined))) {
      if (workspaces.hides(kind, existing.id, actor)) return { workspaceID: workspaces.defaultID() }
      return { existing, workspaceID: workspaces.workspaceOf(kind, existing.id) }
    }
    const workspaceID = workspaces.targetWorkspace(actor)
    if (!existing) return { workspaceID }
    return workspaces.workspaceOf(kind, existing.id) === workspaceID
      ? { existing, workspaceID }
      : { workspaceID, taken: true }
  }

  /** Every stored or published agent definition passes here: it may name only resources of its own workspace. */
  function foreignReferences(spec: AgentSpecContract.Info, workspaceID: string): FieldError[] {
    if (!workspaces.enforced()) return []
    const outside = (kind: "agent" | "toolbox" | "registry" | "knowledge") => (id: string) =>
      workspaces.workspaceOf(kind, id) !== workspaceID
    const parts = (refs: readonly AgentSpecContract.PartRef[]) => refs.map(AgentSpec.partID).some(outside("registry"))
    const fields: [string, boolean][] = [
      ["tools", spec.tools.flatMap((ref) => ("toolbox" in ref ? [ref.toolbox] : [])).some(outside("toolbox"))],
      ["knowledgeBases", (spec.knowledgeBases ?? []).some(outside("knowledge"))],
      ["prompts", parts(spec.prompts)],
      ["routing", parts(AgentSpecContract.promptRefs({ prompts: [], routing: spec.routing }))],
      ["skills", parts(spec.skills)],
      ["policies", parts(spec.policies)],
      ["guardrails", (spec.guardrails ?? []).some(outside("registry"))],
      ["subagents", spec.subagents.map(subagentRefID).some(outside("agent"))],
    ]
    return fields
      .filter(([, foreign]) => foreign)
      .map(([field]) => ({ path: [field], message: "An agent may use only resources in its own workspace" }))
  }

  async function saveAgent(
    input: AgentSpecContract.Input & { revision?: number },
    existing: { id: string; expectedRevision: number } | undefined,
    actor?: Auth.Actor,
    options_: { publish?: boolean } = {},
  ): Promise<Saved> {
    await refreshConnections()
    const { changelog, revision: _revision, ...fields } = input
    if (!existing && actor) {
      if (!workspaces.enforced()) Access.requireAdmin(actor)
      else workspaces.creationWorkspace(actor)
    }
    const rawSpec = { ...fields, id: existing?.id ?? Id.agent() } as AgentSpecContract.Info
    const spec = existing === undefined ? pinNewPolicyRefs(rawSpec) : rawSpec
    const boundErrors = AgentSpecContract.boundViolations(spec)
    if (boundErrors.length) return { errors: boundErrors }
    const foreign = foreignReferences(
      spec,
      existing
        ? workspaces.workspaceOf("agent", spec.id)
        : actor
          ? workspaces.targetWorkspace(actor)
          : workspaces.defaultID(),
    )
    if (foreign.length) return { errors: foreign }
    const others = [...specs.values()].filter((other) => other.id !== spec.id)
    if (others.some((other) => other.name.toLowerCase() === spec.name.toLowerCase()))
      return { errors: [{ path: ["name"], message: `An agent named '${spec.name}' already exists` }] }
    const result = compile(spec)
    if ("errors" in result) return result
    const unapproved = ProviderSwitch.errors(spec, switchApprovals())
    if (unapproved.length) return { errors: unapproved }
    const checkErrors = fieldErrorsFromFindings(agentStaticChecks(spec))
    if (checkErrors.length) return { errors: checkErrors }
    // Saving through the legacy route also publishes and moves production; dependents that follow those labels must
    // still compile against the new version before anything is stored.
    const specChanges =
      options_.publish !== false && (existing === undefined || latestVersionOfAgent(spec.id)?.hash !== Hash.agent(spec))
    if (specChanges) {
      const failed = dependentFailure(spec.id, spec, publishLabels())
      if (failed) return { errors: [{ path: ["mode"], message: `'${failed}' uses this agent as a subagent` }] }
    }
    // Resolved before anything is stored, so a release that cannot be frozen leaves no trace.
    const frozen = options_.publish === false ? undefined : freeze(spec, actor)
    if (frozen && "errors" in frozen) return frozen
    const latest = latestVersionOfAgent(spec.id)
    const changes = frozen && (latest?.hash !== Hash.agent(spec) || latest.release?.digest !== frozen.release.digest)
    // Agents that delegate to this one must still compile, for example after its mode changes.
    const dependents = others.filter((other) => other.subagents.includes(spec.id))
    const failed = dependents.find((other) => "errors" in compile(other, spec))
    if (failed) return { errors: [{ path: ["mode"], message: `'${failed.name}' uses this agent as a subagent` }] }
    let entry: Revision.Entry<AgentSpecContract.Info>
    try {
      entry =
        existing === undefined
          ? await options.agents.create(spec)
          : await options.agents.update(spec, existing.expectedRevision)
    } catch (cause) {
      return agentConflict(cause, spec.id)
    }
    specs.set(entry.value.id, entry.value)
    specRevisions.set(entry.value.id, entry.revision)
    if (existing === undefined && actor) await saveAgentMaintainers(entry.value.id, [actor.id])
    if (existing === undefined)
      await workspaces.place(
        "agent",
        entry.value.id,
        actor ? workspaces.targetWorkspace(actor) : workspaces.defaultID(),
      )
    if (!agentVersionRecords.has(entry.value.id)) agentVersionRecords.set(entry.value.id, [])
    if (!agentLabels.has(entry.value.id)) agentLabels.set(entry.value.id, {})
    if (!agentRouting.has(entry.value.id)) agentRouting.set(entry.value.id, {})
    let currentVersion = latestVersionOfAgent(entry.value.id)
    if (frozen && changes) {
      const published = await publishVersionFor(entry.value, {
        changelog: changelog ?? null,
        author: actor?.id ?? "system",
        expectedRevision: entry.revision,
        promote: autoPromote(),
        release: frozen.release,
      })
      if (!published.ok) return agentConflict(published.cause, entry.value.id)
      currentVersion = published.record
    }
    refresh()
    await recordConfig(
      existing === undefined ? "config.agent.created" : "config.agent.updated",
      actor?.id ?? null,
      entry.value.id,
      currentVersion?.version ?? null,
      currentVersion?.hash ?? null,
    )
    return { spec: entry.value }
  }

  async function saveDraftAgent(
    id: string,
    input: AgentSpecContract.SaveDraftInput,
    actor?: Auth.Actor,
  ): Promise<SavedDraft | undefined> {
    await refreshConnections()
    if (!specs.has(id)) return undefined
    if (actor) requireAgentMaintainer(id, actor)
    const { expectedRevision, ...fields } = input
    const spec = { ...fields, id } as AgentSpecContract.Info
    const boundErrors = AgentSpecContract.boundViolations(spec)
    if (boundErrors.length) return { errors: boundErrors }
    const foreign = foreignReferences(spec, workspaces.workspaceOf("agent", id))
    if (foreign.length) return { errors: foreign }
    const others = [...specs.values()].filter((other) => other.id !== id)
    if (others.some((other) => other.name.toLowerCase() === spec.name.toLowerCase()))
      return { errors: [{ path: ["name"], message: `An agent named '${spec.name}' already exists` }] }
    const result = compile(spec)
    if ("errors" in result) return result
    const unapproved = ProviderSwitch.errors(spec, switchApprovals())
    if (unapproved.length) return { errors: unapproved }
    let entry: Revision.Entry<AgentSpecContract.Info>
    try {
      entry = await options.agents.saveDraft(id, spec, expectedRevision)
    } catch (cause) {
      return draftConflict(cause, id)
    }
    specs.set(id, entry.value)
    specRevisions.set(id, entry.revision)
    refresh()
    const draft = await agentDraftView(id)
    return draft ? { draft } : { errors: [{ path: ["id"], message: `Agent '${id}' no longer exists` }] }
  }

  async function publishAgent(
    id: string,
    input: AgentSpecContract.PublishInput,
    actor?: Auth.Actor,
  ): Promise<PublishedAgent | undefined> {
    await refreshConnections()
    const spec = specs.get(id)
    if (!spec) return undefined
    if (actor) requireAgentMaintainer(id, actor)
    const foreign = foreignReferences(spec, workspaces.workspaceOf("agent", id))
    if (foreign.length) return { errors: foreign }
    const result = compile(spec)
    if ("errors" in result) return result
    const frozen = freeze(spec, actor)
    if ("errors" in frozen) return frozen
    const latest = latestVersionOfAgent(id)
    if (latest && latest.hash === Hash.agent(spec) && latest.release?.digest === frozen.release.digest)
      return { version: agentVersion(latest) }
    const failed = dependentFailure(id, spec, publishLabels())
    if (failed) return { errors: [{ path: ["mode"], message: `'${failed}' uses this agent as a subagent` }] }
    const published = await publishVersionFor(spec, {
      changelog: input.changelog ?? null,
      author: actor?.id ?? "system",
      expectedRevision: input.expectedDraftRevision ?? specRevisions.get(id),
      promote: autoPromote(),
      release: frozen.release,
    })
    if (!published.ok) return draftConflict(published.cause, id)
    refresh()
    return { version: agentVersion(published.record) }
  }

  async function promoteAgent(
    id: string,
    label: string,
    input: AgentSpecContract.PromoteInput,
    actor?: Auth.Actor,
  ): Promise<PromotedAgent | undefined> {
    if (!specs.has(id)) return undefined
    if (actor) requireAgentMaintainer(id, actor)
    if (!/^[a-z0-9][a-z0-9-]*$/.test(label) || label.length > 40)
      return { errors: [{ path: ["label"], message: "Use lowercase letters, digits and -" }] }
    if (input.weight !== undefined && (!Number.isInteger(input.weight) || input.weight < 0))
      return { errors: [{ path: ["weight"], message: "Use a whole-number routing weight of 0 or more" }] }
    const policy = await options.agents.releasePolicy(id)
    // The binding and versions as stored now: another process may have moved them.
    if (policy) {
      await reloadAgentReleases(id)
      refresh()
    }
    const target = versionRecordOfAgent(id, input.version)
    if (!target)
      return {
        errors: [
          { path: ["version"], message: `Agent '${specs.get(id)!.name}' has no published version ${input.version}` },
        ],
      }
    const current = agentLabels.get(id)?.[label]
    const gate = await releaseGate(id, label, input, target, policy, actor)
    if ("errors" in gate || "conflict" in gate) return gate
    if (current !== input.version) {
      const failed = dependentFailure(id, target.spec, [label])
      if (failed) return { errors: [{ path: ["version"], message: `'${failed}' uses this agent as a subagent` }] }
    }
    let promoted: AgentSpecContract.LabelTarget
    try {
      promoted = await options.agents.promote(id, label, input.version, {
        ...(input.expectedVersion === undefined ? {} : { expectedVersion: input.expectedVersion }),
        ...(input.reason === undefined ? {} : { reason: input.reason }),
        ...(input.weight === undefined ? {} : { weight: input.weight }),
        ...(input.expectedRevision === undefined ? {} : { expectedRevision: input.expectedRevision }),
        ...gate.write,
      })
    } catch (cause) {
      if (!(cause instanceof Revision.ConflictError)) {
        if (cause instanceof Error) return { errors: [{ path: ["version"], message: cause.message }] }
        throw cause
      }
      await reloadAgentReleases(id)
      refresh()
      const currentTarget = (cause.current as { value: AgentSpecContract.LabelTarget } | undefined)?.value
      return {
        conflict: {
          fields: conflictFields("The label changed in storage; reload and retry."),
          current: currentTarget,
        },
      }
    }
    agentLabels.set(id, { ...(agentLabels.get(id) ?? {}), [promoted.label]: promoted.version })
    if (input.weight !== undefined) {
      const routing = { ...(agentRouting.get(id) ?? {}) }
      if (input.weight === 0) delete routing[promoted.label]
      else routing[promoted.label] = input.weight
      agentRouting.set(id, routing)
    }
    refresh()
    if (current !== input.version) {
      const action = current !== undefined && input.version < current ? "rolled_back" : "promoted"
      await emitWebhook({
        event: `agent.${action}`,
        action,
        itemID: id,
        kind: "agent",
        name: specs.get(id)!.name,
        version: input.version,
        label,
        hash: target.hash,
        actor: actor?.id ?? "system",
        ...(current === undefined ? {} : { from: current }),
        ...(input.reason === undefined ? {} : { reason: input.reason }),
      })
    }
    return promoted
  }

  /**
   * What `promoteAgent` rechecks just before it writes: the actor, the label's current target, the candidate's digest
   * and the evidence. Without a policy only a named report is checked, and nothing else changes. Answers what the
   * write must still hold and record.
   */
  async function releaseGate(
    id: string,
    label: string,
    input: AgentSpecContract.PromoteInput,
    target: AgentStore.VersionRecord,
    policy: AgentRelease.Policy | undefined,
    actor?: Auth.Actor,
  ): Promise<
    | { write: AgentStore.PromoteOptions }
    | { errors: FieldError[] }
    | { conflict: Conflict<AgentSpecContract.LabelTarget> }
  > {
    const current = agentLabels.get(id)?.[label]
    const moved = (await options.agents.releaseHistory(id)).filter((entry) => entry.label === label)
    const last = moved.at(-1)
    const before = agentRouting.get(id)?.[label] ?? 0
    const weight = input.weight ?? before
    const startsRouting = weight > 0 && before === 0
    // Putting back what the last promotion replaced needs no new evidence. Undoing that again does.
    const restores =
      input.reportID === undefined &&
      !startsRouting &&
      current !== input.version &&
      !!last &&
      !last.restored &&
      last.version === current &&
      last.previousVersion === input.version
    const reject = (path: string, message: string) => ({ errors: [{ path: [path], message }] })
    const write = {
      ...(actor ? { actor: actor.id } : {}),
      ...(restores ? { restored: true } : {}),
    }
    const guarded = policy && ReleaseGate.guards(policy, label, weight) ? policy : undefined
    if (policy?.labels.includes("production") && label === "latest" && weight > 0)
      return reject("weight", "A release policy guards production, so 'latest' cannot take routed traffic")
    if (guarded) {
      if (!actor) throw new Access.ForbiddenError("A release policy guards this label; sign in to move it")
      if (guarded.reviewers.length && !guarded.reviewers.includes(actor.id as Auth.User["id"]))
        throw new Access.ForbiddenError("Only a reviewer named in the release policy may move this label")
    }
    // A guarded movement is another version, or a label that starts to take new sessions.
    const moves = !!guarded && (current !== input.version || startsRouting)
    if (moves && !restores && input.reportID === undefined)
      return reject("reportID", "A release policy guards this label: compare the releases and name the report")
    if (input.reportID !== undefined) {
      const report = await options.agents.releaseReport(id, input.reportID)
      if (!report || report.label !== label) return reject("reportID", `No report for label '${label}' has that ID`)
      if (report.candidate.version !== input.version || report.candidate.digest !== target.release?.digest)
        return reject("reportID", "The report compared another candidate")
      if (guarded) {
        if (report.compiler !== ReleaseContract.COMPILER || report.policyHash !== Hash.sha256(guarded))
          return reject("reportID", "The release policy or compiler changed since the report; compare again")
        if (!ReleaseGate.sameCases(report, await agentTestStore.listCases(id)))
          return reject("reportID", "The test cases or their datasets changed since the report; compare again")
        if ((report.baseline?.version ?? undefined) !== current || report.revision !== moved.length)
          return {
            conflict: {
              fields: conflictFields("The label moved since the report; compare again."),
              current: current === undefined ? undefined : { label, version: current },
            },
          }
        if (report.blockers.length)
          return { errors: report.blockers.map((message) => ({ path: ["reportID"], message })) }
      }
    }
    return {
      write: {
        ...write,
        ...(input.reportID === undefined ? {} : { reportID: input.reportID }),
        // The checks above hold for this target only, so the write refuses any other.
        ...(guarded ? { expectedVersion: current ?? null, expectedRevision: moved.length } : {}),
      },
    }
  }

  async function setReleasePolicy(
    id: string,
    input: AgentRelease.Policy | undefined,
    actor?: Auth.Actor,
  ): Promise<AgentRelease.PolicyInfo | { errors: FieldError[] } | undefined> {
    if (!specs.has(id)) return undefined
    if (actor && !Access.isAdmin(actor))
      throw new Access.ForbiddenError("Only an admin may change an agent's release policy")
    const parsed = input === undefined ? undefined : AgentRelease.Policy.safeParse(input)
    if (parsed && !parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const policy = parsed?.data
    if (policy) {
      const saved = new Set<string>((await agentTestStore.listCases(id)).map((testCase) => testCase.id))
      const errors = policy.mandatoryCases.flatMap((caseID, index) =>
        saved.has(caseID) ? [] : [{ path: ["mandatoryCases", index], message: `No test case '${caseID}'` }],
      )
      if (errors.length) return { errors }
    }
    await options.agents.saveReleasePolicy(id, policy)
    await recordConfig("config.agent.updated", actor?.id ?? null, id, null, Hash.sha256(policy ?? null))
    return { policy: policy ?? null }
  }

  async function compareReleases(
    id: string,
    input: AgentRelease.CompareInput,
    actor?: Auth.Actor,
  ): Promise<AgentRelease.Report | { errors: FieldError[] } | undefined> {
    if (!specs.has(id)) return undefined
    if (actor) requireAgentMaintainer(id, actor)
    const parsed = AgentRelease.CompareInput.safeParse(input)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const { version, label, model } = parsed.data
    // One moment's binding, policy and cases; the runs themselves do not hold the config lock.
    const facts = await serialize(async () => {
      await reloadAgentReleases(id)
      refresh()
      const [policy, cases, history] = await Promise.all([
        options.agents.releasePolicy(id),
        agentTestStore.listCases(id),
        options.agents.releaseHistory(id),
      ])
      const current = agentLabels.get(id)?.[label]
      return {
        policy,
        cases,
        revision: history.filter((entry) => entry.label === label).length,
        baseline: current === undefined ? undefined : versionRecordOfAgent(id, current),
        candidate: versionRecordOfAgent(id, version),
      }
    })
    const { policy, cases, baseline, candidate } = facts
    const reject = (path: string, message: string) => ({ errors: [{ path: [path], message }] })
    if (!candidate) return reject("version", `The agent has no published version ${version}`)
    if (!candidate.release)
      return reject("version", `Version ${version} was published without a release manifest; publish again`)

    const critical = new Set<string>(policy?.mandatoryCases)
    const compared: AgentRelease.CaseComparison[] = []
    // One at a time: test runs share a queue.
    for (const testCase of cases) {
      const sides: { side: AgentRelease.Side; fixtures?: AgentTest.Run["fixtureRevision"] }[] = []
      for (const record of baseline ? [baseline, candidate] : [candidate]) {
        const run = await queueAgentTest(id, {
          caseID: testCase.id,
          candidate: { agent: { version: record.version } },
          model,
        })
        if (!run || "errors" in run) return reject("cases", `Case '${testCase.name}' changed while comparing; retry`)
        if (run.identity && run.identity.caseHash !== ReleaseGate.caseHash(testCase))
          return reject("cases", `Case '${testCase.name}' changed while comparing; retry`)
        sides.push({ side: ReleaseGate.side(run), fixtures: run.fixtureRevision })
      }
      const after = sides.at(-1)!
      compared.push({
        ...ReleaseGate.compareCase({
          testCase,
          critical: critical.has(testCase.id),
          hasBaseline: !!baseline,
          ...(baseline ? { baseline: sides[0]!.side } : {}),
          candidate: after.side,
        }),
        ...(after.fixtures ? { fixtureRevision: after.fixtures } : {}),
      })
    }
    const saved = new Set<string>(cases.map((testCase) => testCase.id))
    compared.push(...[...critical].filter((caseID) => !saved.has(caseID)).map(ReleaseGate.absentCase))
    const target = (record: AgentStore.VersionRecord) => ({
      version: record.version,
      ...(record.release ? { digest: record.release.digest } : {}),
    })
    const report = AgentRelease.Report.parse({
      id: Id.create("releaseReport"),
      agentID: id,
      label,
      baseline: baseline ? target(baseline) : null,
      candidate: target(candidate),
      revision: facts.revision,
      model,
      compiler: ReleaseContract.COMPILER,
      policy: policy ?? null,
      policyHash: policy ? Hash.sha256(policy) : null,
      cases: compared,
      summary: ReleaseGate.summarize(compared),
      blockers: [
        ...ReleaseGate.blockers(policy ?? null, compared, !!baseline),
        ...(policy?.model && policy.model !== model
          ? [`The policy requires evidence from the ${policy.model} model`]
          : []),
      ],
      createdBy: actor?.id ?? "system",
      createdAt: new Date().toISOString(),
    })
    await options.agents.saveReleaseReport(report)
    return report
  }

  /** Rejects an agent save when the new version would make a dependent that follows a moved label fail to compile. */
  function dependentFailure(
    targetID: string,
    candidate: AgentSpecContract.Info,
    labels: readonly string[],
  ): string | undefined {
    const keyFor = (ref: AgentSpecContract.SubagentRef): string | undefined => {
      if (subagentRefID(ref) !== targetID) return undefined
      const selector = subagentRefSelector(ref)
      if (!("label" in selector) || !labels.includes(selector.label)) return undefined
      return subagentRefKey(ref)
    }
    const candidates = [...specs.values(), ...[...agentVersionRecords.values()].flat().map((record) => record.spec)]
    for (const spec of candidates) {
      if (spec.id === targetID) continue
      const keys = [
        ...new Set(
          spec.subagents.flatMap((ref) => {
            const key = keyFor(ref)
            return key ? [key] : []
          }),
        ),
      ]
      if (!keys.length) continue
      const targets = new Map(keys.map((key) => [key, { spec: candidate }]))
      if ("errors" in compile(spec, undefined, { subagentTargets: targets })) return spec.name
    }
    return undefined
  }

  function agentDetailOf(id: string): AgentSpecContract.Detail | undefined {
    const spec = specs.get(id)
    if (!spec) return undefined
    const key = compileKey(id, "draft")
    const warnings = compiled.get(key)?.warnings ?? []
    return {
      spec,
      errors: broken.get(key) ?? [],
      revision: specRevisions.get(id) ?? 1,
      maintainers: agentMaintainerInfos(id),
      ...(warnings.length ? { warnings } : {}),
    }
  }

  async function agentDraftView(id: string): Promise<AgentSpecContract.Draft | undefined> {
    const record = await options.agents.draft(id)
    if (!record) return undefined
    const routing = await options.agents.routing(id)
    return {
      agentID: record.agentID,
      revision: record.revision,
      hash: record.hash,
      spec: record.spec,
      errors: draftErrors(id),
      labels: { ...record.labels },
      maintainers: agentMaintainerInfos(id),
      ...(Object.keys(routing).length ? { routing } : {}),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    }
  }

  function draftErrors(id: string): FieldError[] {
    const key = compileKey(id, "draft")
    const failures = broken.get(key)
    if (failures) return failures
    const spec = specs.get(id)
    return spec && compiled.has(key) ? subagentCompiledErrors(spec) : []
  }

  /**
   * Imports an agent manifest as a draft by explicit target ID or case-insensitive name, resolving every reference
   * by name. Never publishes or moves a version, even when `registry.autoPromote` is on.
   */
  async function importAgent(value: unknown, actor?: Auth.Actor): Promise<Saved | undefined> {
    const parsed = ManifestImport.parseAgent(value)
    if ("errors" in parsed) return { errors: parsed.errors }
    const { manifest, agentID, expectedDraftRevision, locked } = parsed.input
    const { existing, workspaceID, taken } = importTarget(
      "agent",
      agentID !== undefined
        ? specs.get(agentID)
        : [...specs.values()].find((spec) => spec.name.toLowerCase() === manifest.name.toLowerCase()),
      agentID !== undefined,
      actor,
    )
    if (agentID !== undefined && !existing) return undefined
    if (!existing && actor && workspaces.enforced()) workspaces.creationWorkspace(actor)
    if (taken) return { errors: [{ path: ["name"], message: `An agent named '${manifest.name}' already exists` }] }
    const here = (kind: "agent" | "registry" | "toolbox", id: string) =>
      !workspaces.enforced() || !actor || workspaces.workspaceOf(kind, id) === workspaceID
    if (existing && actor) requireAgentMaintainer(existing.id, actor)
    if (expectedDraftRevision !== undefined) {
      if (!existing)
        return {
          errors: [
            {
              path: ["expectedDraftRevision"],
              message: "expectedDraftRevision is only valid when updating an existing agent",
            },
          ],
        }
      const current = specRevisions.get(existing.id) ?? 0
      if (current !== expectedDraftRevision)
        return {
          conflict: {
            fields: [
              {
                path: ["expectedDraftRevision"],
                message: `Draft is at revision ${current}; expected ${expectedDraftRevision}`,
              },
            ],
            current: structuredClone(existing),
          },
        }
    }
    const lookup: ManifestImport.AgentLookup = {
      findItem: (kind, name) =>
        [...items.values()].find(
          (item) => item.kind === kind && item.name.toLowerCase() === name.toLowerCase() && here("registry", item.id),
        ),
      versions: (itemID) => options.registry.versions(itemID),
      version: (itemID, version) => options.registry.version(itemID, version),
      findAgent: (name) =>
        [...specs.values()].find((spec) => spec.name.toLowerCase() === name.toLowerCase() && here("agent", spec.id)),
      agentVersions: (agentID) => options.agents.versions(agentID),
      agentVersion: (agentID, version) => options.agents.version(agentID, version),
      agentLabels: (agentID) => options.agents.labels(agentID),
      provider: (name) =>
        [...providerRecords.values()].find((record) => record.info.name.toLowerCase() === name.toLowerCase())?.info.id,
      toolbox: (name) =>
        [...toolboxHeads.values()].find(
          (head) => !head.deletedAt && head.name.toLowerCase() === name.toLowerCase() && here("toolbox", head.id),
        )?.id,
    }
    const resolved = await ManifestImport.agentInput(manifest, locked, lookup)
    if ("errors" in resolved) return { errors: resolved.errors }
    return saveAgent(
      // A manifest cannot express transforms or completion rules, so importing over an agent keeps the ones it has.
      {
        ...resolved.input,
        ...(existing?.transforms ? { transforms: existing.transforms } : {}),
        ...(existing?.completion ? { completion: existing.completion } : {}),
      },
      existing ? { id: existing.id, expectedRevision: specRevisions.get(existing.id) ?? 0 } : undefined,
      actor,
      { publish: false },
    )
  }

  async function agentConflict(cause: unknown, id: string): Promise<Saved> {
    if (!(cause instanceof Revision.ConflictError)) throw cause
    const current = cause.current as Revision.Entry<AgentSpecContract.Info> | undefined
    if (current) {
      specs.set(id, current.value)
      specRevisions.set(id, current.revision)
      await reloadAgentReleases(id)
    } else {
      specs.delete(id)
      specRevisions.delete(id)
      agentVersionRecords.delete(id)
      agentLabels.delete(id)
      agentRouting.delete(id)
    }
    refresh()
    return {
      conflict: {
        fields: conflictFields("The agent changed in storage; reload and retry."),
        current: current?.value,
      },
    }
  }

  async function draftConflict(cause: unknown, id: string): Promise<{ conflict: Conflict<AgentSpecContract.Draft> }> {
    if (!(cause instanceof Revision.ConflictError)) throw cause
    const current = cause.current as Revision.Entry<AgentSpecContract.Info> | undefined
    if (current) {
      specs.set(id, current.value)
      specRevisions.set(id, current.revision)
      await reloadAgentReleases(id)
    } else {
      specs.delete(id)
      specRevisions.delete(id)
      agentVersionRecords.delete(id)
      agentLabels.delete(id)
      agentRouting.delete(id)
    }
    refresh()
    return {
      conflict: {
        fields: conflictFields("The agent changed in storage; reload and retry."),
        current: await agentDraftView(id),
      },
    }
  }

  function releaseSummary(release: ReleaseContract.Info | undefined): ReleaseContract.Summary | null {
    if (!release) return null
    return { digest: release.digest, compiler: release.manifest.compiler, revision: release.revision }
  }

  function agentVersionSummary(record: AgentStore.VersionRecord): AgentSpecContract.VersionSummary {
    return {
      agentID: record.agentID,
      version: record.version,
      hash: record.hash,
      changelog: record.changelog,
      author: record.author,
      createdAt: record.createdAt,
      release: releaseSummary(record.release),
    }
  }

  function agentVersion(record: AgentStore.VersionRecord): AgentSpecContract.Version {
    return { ...agentVersionSummary(record), spec: structuredClone(record.spec) }
  }

  function itemVersionSummary(record: RegistryStore.VersionRecord): Registry.VersionSummary {
    return {
      itemID: record.itemID,
      version: record.version,
      hash: record.hash,
      changelog: record.changelog,
      author: record.author,
      createdAt: record.createdAt,
      ...(record.deprecated || record.deprecatedAt ? { deprecated: true } : {}),
    }
  }

  function itemVersion(record: RegistryStore.VersionRecord): Registry.Version {
    return { ...itemVersionSummary(record), spec: structuredClone(record.spec) }
  }

  /**
   * Creates an item, or replaces `previous`. Agents using the item are recompiled; one that no longer compiles reports
   * why through `agents.get`.
   */
  async function saveItem(
    input: Registry.Input & { revision?: number },
    previous?: Registry.Item,
    actor?: Auth.Actor,
  ): Promise<SavedItem> {
    const fail = (path: FieldError["path"], text: string) => ({ errors: [{ path, message: text }] })
    const { changelog, revision: requestedRevision, ...rawFields } = input
    const fields = rawFields as Registry.Input
    if (previous && previous.kind !== fields.kind)
      return fail(["kind"], `Cannot change '${previous.kind}' to '${fields.kind}'`)
    const others = [...items.values()].filter((item) => item.id !== previous?.id && item.kind === fields.kind)
    if (others.some((item) => item.name.toLowerCase() === fields.name.toLowerCase()))
      return fail(["name"], `A ${fields.kind} named '${fields.name}' already exists`)
    requireGuardrailAuthor(fields, actor)
    if (fields.kind === "guardrail") {
      const errors = guardrailReferenceErrors(fields.spec)
      if (errors.length) return { errors }
    }
    const now = new Date().toISOString()
    // The input passed its schema at the boundary, and the ID is made for its kind, so this is an item.
    const item = {
      ...fields,
      // Files change only through uploads, so a skill keeps the ones it has.
      ...(fields.kind === "skill"
        ? {
            spec: {
              ...fields.spec,
              files: previous?.kind === "skill" ? previous.spec.files : [],
              ...(previous?.kind === "skill" ? Registry.skillTerms(previous.spec) : {}),
            },
          }
        : {}),
      id: previous?.id ?? Id.create(fields.kind),
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
      revision: previous?.revision ?? 1,
    } as Registry.Item
    const checkErrors = fieldErrorsFromFindings(itemStaticChecks(item))
    if (checkErrors.length) return { errors: checkErrors }
    const saved = await persistItem(item, previous, {
      changelog,
      author: actor?.id ?? "system",
      ...(requestedRevision === undefined ? {} : { expectedRevision: requestedRevision }),
    })
    if (!saved.ok) return { conflict: saved.conflict }
    if (previous === undefined && actor) {
      await saveItemMaintainers(saved.item.id, [actor.id])
      await workspaces.place("registry", saved.item.id, workspaces.targetWorkspace(actor))
    }
    return { item: itemView(saved.item) }
  }

  function subagentRefID(ref: AgentSpecContract.SubagentRef): string {
    return typeof ref === "string" ? ref : ref.agent
  }

  function subagentRefSelector(ref: AgentSpecContract.SubagentRef): { label: string } | { version: number } {
    if (typeof ref === "string") return { label: "production" }
    return "version" in ref ? { version: ref.version } : { label: ref.label }
  }

  function subagentRefKey(ref: AgentSpecContract.SubagentRef): string {
    const selector = subagentRefSelector(ref)
    return "version" in selector
      ? `${subagentRefID(ref)}|version:${selector.version}`
      : `${subagentRefID(ref)}|label:${selector.label}`
  }

  function resolveSubagentRef(
    ref: AgentSpecContract.SubagentRef,
  ): { spec: AgentSpecContract.Info; version: number } | { error: string } {
    const id = subagentRefID(ref)
    const draft = specs.get(id)
    const versions = agentVersionRecords.get(id) ?? []
    if (!draft && !versions.length) return { error: `Unknown agent '${id}'` }
    const selector = subagentRefSelector(ref)
    if ("version" in selector) {
      const record = versions.find((entry) => entry.version === selector.version)
      if (!record)
        return {
          error: `Agent '${draft?.name ?? id}' has no published version ${selector.version}`,
        }
      return { spec: record.spec, version: record.version }
    }
    const version = agentLabels.get(id)?.[selector.label]
    if (version === undefined)
      return {
        error: `Agent '${draft?.name ?? id}' has no published version at label '${selector.label}'`,
      }
    const record = versions.find((entry) => entry.version === version)
    if (!record)
      return {
        error: `Agent '${draft?.name ?? id}' has no published version ${version} at label '${selector.label}'`,
      }
    return { spec: record.spec, version: record.version }
  }

  type PartKind = "prompt" | "skill" | "policy"
  interface ResolvedPart {
    kind: PartKind
    id: string
    name: string
    version: number
    label?: string
    hash: string
    item: Registry.Item
    deprecated: boolean
  }
  type PartResolution =
    { kind: "ok"; part: ResolvedPart } | { kind: "wrong"; item: Registry.Item } | { kind: "error"; message: string }

  /** Resolves one registry part reference to the item snapshot at its label pointer or exact version. */
  function resolvePartRef(ref: AgentSpecContract.PartRef, kind: PartKind): PartResolution {
    const id = AgentSpec.partID(ref)
    if (typeof ref === "string") return resolvePart(id, kind, { label: Registry.DEFAULT_LABEL })
    if ("label" in ref) return resolvePart(id, kind, { label: ref.label })
    return resolvePart(id, kind, { version: ref.version })
  }

  function resolvePart(id: string, kind: PartKind, target: { label: string } | { version: number }): PartResolution {
    const live = items.get(id)
    if (!live) return { kind: "error", message: `Unknown ${kind} '${id}'` }
    if (live.kind !== kind) return { kind: "wrong", item: live }
    const labels = "labels" in live && live.labels ? live.labels : {}
    const version = "version" in target ? target.version : labels[target.label]
    if (version === undefined)
      return {
        kind: "error",
        message: `The ${kind} '${live.name}' has no label '${"label" in target ? target.label : ""}'`,
      }
    const record = itemHistory.get(id)?.get(version)
    if (!record)
      return {
        kind: "error",
        message:
          "version" in target
            ? `The ${kind} '${live.name}' has no published version ${version}`
            : `The ${kind} '${live.name}' label '${target.label}' points at missing version ${version}`,
      }
    const item = versionItem(kind, id, record.spec, live)
    if (!item) return { kind: "error", message: `The ${kind} '${live.name}' version ${version} cannot be rebuilt` }
    return {
      kind: "ok",
      part: {
        kind,
        id,
        name: live.name,
        version,
        ...("label" in target ? { label: target.label } : {}),
        hash: record.hash,
        item,
        deprecated: Boolean(record.deprecated || record.deprecatedAt),
      },
    }
  }

  function resolveSpecParts(spec: AgentSpecContract.Info, versions?: ReadonlyMap<string, number>) {
    const resolvedItems = new Map<string, Registry.Item>()
    const failedIds = new Set<string>()
    const failures = new Map<string, FieldError>()
    const resolved = new Map<string, ResolvedPart>()
    const pins: ResolvedPart[] = []
    const warnings: FieldError[] = []
    const fail = (path: (string | number)[], message: string, id?: string) => {
      failures.set(path.join("."), { path, message })
      if (id !== undefined) failedIds.add(id)
    }
    const accept = (part: ResolvedPart, path: (string | number)[]) => {
      if (!resolvedItems.has(part.id)) resolvedItems.set(part.id, part.item)
      const existing = resolved.get(part.id)
      if (existing) {
        if (existing.version !== part.version)
          fail(
            path,
            `The ${part.kind} '${part.name}' is referenced at conflicting versions ${existing.version} and ${part.version}`,
            part.id,
          )
        else if (part.deprecated)
          warnings.push({ path, message: `The ${part.kind} '${part.name}' version ${part.version} is deprecated` })
        return
      }
      resolved.set(part.id, part)
      pins.push(part)
      if (part.deprecated)
        warnings.push({ path, message: `The ${part.kind} '${part.name}' version ${part.version} is deprecated` })
    }
    const resolveList = (refs: readonly AgentSpecContract.PartRef[], kind: PartKind, field: string) => {
      refs.forEach((ref, index) => {
        const path = [field, index]
        const id = AgentSpec.partID(ref)
        const version = versions?.get(id)
        const result = version === undefined ? resolvePartRef(ref, kind) : resolvePart(id, kind, { version })
        if (result.kind === "error") return fail(path, result.message, id)
        if (result.kind === "wrong") {
          if (!resolvedItems.has(id)) resolvedItems.set(id, result.item)
          return
        }
        accept(result.part, path)
      })
    }
    resolveList(spec.prompts, "prompt", "prompts")
    resolveList(spec.skills, "skill", "skills")
    resolveList(spec.policies, "policy", "policies")
    let ceilingItem: Registry.Item | null = null
    if (state.ceiling) {
      const version = versions?.get(state.ceiling)
      const result = resolvePart(
        state.ceiling,
        "policy",
        version === undefined ? { label: Registry.DEFAULT_LABEL } : { version },
      )
      if (result.kind === "error") fail(["policies"], result.message, state.ceiling)
      else if (result.kind === "ok") {
        ceilingItem = result.part.item
        accept(result.part, ["policies"])
      }
    }
    return { items: resolvedItems, failedIds, failures, pins, warnings, ceilingItem }
  }

  function resolvedCapabilities(info: Provider.Info) {
    return Object.fromEntries(info.models.map((model) => [model, ModelCapabilities.of(info, model)]))
  }

  type CompiledAgent = Exclude<ReturnType<typeof AgentSpec.compile>, { errors: FieldError[] }>

  /**
   * Imports a skill, prompt or policy manifest as a draft by explicit target ID or case-insensitive name. Import
   * never publishes a version or changes existing history, even when `registry.autoPromote` is on.
   */
  async function importItem(value: unknown, actor?: Auth.Actor): Promise<SavedItem | undefined> {
    const parsed = ManifestImport.parseRegistry(value)
    if ("errors" in parsed) return { errors: parsed.errors }
    const { kind, manifest, itemID, expectedDraftRevision } = parsed.input
    const { existing, workspaceID, taken } = importTarget(
      "registry",
      itemID !== undefined
        ? items.get(itemID)
        : [...items.values()].find(
            (item) => item.kind === kind && item.name.toLowerCase() === manifest.name.toLowerCase(),
          ),
      itemID !== undefined,
      actor,
    )
    if (actor && !workspaces.enforced()) Access.requireRegistryAdmin(actor)
    if (itemID !== undefined && !existing) return undefined
    if (actor) requireImportRole(existing, workspaceID, actor)
    if (taken) return { errors: [{ path: ["name"], message: `A ${kind} named '${manifest.name}' already exists` }] }
    if (existing && actor) requireItemMaintainer(existing.id, actor)
    if (existing && existing.kind !== kind)
      return { errors: [{ path: ["kind"], message: `Cannot change '${existing.kind}' to '${kind}'` }] }
    if (expectedDraftRevision !== undefined) {
      if (!existing)
        return {
          errors: [
            {
              path: ["expectedDraftRevision"],
              message: "expectedDraftRevision is only valid when updating an existing item",
            },
          ],
        }
      const current = itemRevisions.get(existing.id) ?? 0
      if (current !== expectedDraftRevision)
        return {
          conflict: {
            fields: [
              {
                path: ["expectedDraftRevision"],
                message: `Draft is at revision ${current}; expected ${expectedDraftRevision}`,
              },
            ],
            current: structuredClone(existing),
          },
        }
    }
    const others = [...items.values()].filter((item) => item.id !== existing?.id && item.kind === kind)
    if (others.some((item) => item.name.toLowerCase() === manifest.name.toLowerCase()))
      return { errors: [{ path: ["name"], message: `A ${kind} named '${manifest.name}' already exists` }] }
    let files: Registry.SkillFile[] = []
    if (parsed.input.kind === "skill") {
      const stored: { meta: Registry.SkillFile; bytes: Uint8Array<ArrayBuffer>; text: string }[] = []
      const errors: FieldError[] = []
      for (const [index, file] of parsed.input.manifest.files.entries()) {
        const buffer = Buffer.from(file.content, "base64")
        const bytes = new Uint8Array(buffer.byteLength)
        bytes.set(buffer)
        if (bytes.byteLength > Registry.MAX_FILE_BYTES) {
          errors.push({
            path: ["files", index],
            message: `The file '${file.name}' is larger than ${Registry.MAX_FILE_BYTES} bytes`,
          })
          continue
        }
        const text = await Extract.skillFile(bytes, file.name).catch((cause: unknown) => cause as Error)
        if (text instanceof Error) {
          errors.push({ path: ["files", index], message: text.message })
          continue
        }
        const meta: Registry.SkillFile = {
          id: Id.create("file"),
          name: file.name,
          contentType: Bun.file(file.name).type || "application/octet-stream",
          size: bytes.byteLength,
          chars: text.length,
          uploadedAt: new Date().toISOString(),
        }
        stored.push({ meta, bytes, text })
      }
      if (errors.length) return { errors }
      await Promise.all(stored.map(({ meta, bytes, text }) => SkillFiles.put(options.files, meta, bytes, text)))
      files = stored.map(({ meta }) => meta)
    }
    const now = new Date().toISOString()
    const fields =
      parsed.input.kind === "skill"
        ? {
            kind: "skill" as const,
            name: parsed.input.manifest.name,
            description: parsed.input.manifest.description,
            category: parsed.input.manifest.metadata.category,
            spec: { body: parsed.input.manifest.body, files, ...Registry.skillTerms(parsed.input.manifest) },
          }
        : parsed.input.kind === "prompt"
          ? {
              kind: "prompt" as const,
              name: parsed.input.manifest.name,
              description: parsed.input.manifest.description,
              category: parsed.input.manifest.metadata.category,
              spec: { body: parsed.input.manifest.body },
            }
          : {
              kind: "policy" as const,
              name: parsed.input.manifest.name,
              description: parsed.input.manifest.description,
              category: parsed.input.manifest.category,
              spec: { rules: parsed.input.manifest.rules, noRemember: parsed.input.manifest.noRemember },
            }
    const item = {
      ...fields,
      id: existing?.id ?? Id.create(kind),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    } as Registry.Item
    const saved = await persistItem(item, existing, { publish: false, author: actor?.id ?? "system" })
    if (!saved.ok) {
      if (kind === "skill") await releaseUnreferencedFiles(files)
      return { conflict: saved.conflict }
    }
    if (existing === undefined && actor) {
      await saveItemMaintainers(saved.item.id, [actor.id])
      await workspaces.place("registry", saved.item.id, workspaces.targetWorkspace(actor))
    }
    if (kind === "skill" && existing?.kind === "skill")
      await releaseUnreferencedFiles(existing.spec.files.filter((file) => !files.some((entry) => entry.id === file.id)))
    return { item: itemView(saved.item) }
  }

  function requireImportRole(existing: Registry.Item | undefined, workspaceID: string, actor: Auth.Actor): void {
    if (!workspaces.enforced()) return Access.requireRegistryAdmin(actor)
    if (existing) workspaces.requireRole(workspaceID, actor, "builder")
    else workspaces.creationWorkspace(actor)
  }

  /** One published skill for an Agent Plugin export, read as its manifest is for a caller who can read the item. */
  async function pluginExportSkill(
    id: string,
    requested: number | undefined,
    actor: Auth.Actor,
  ): ReturnType<PluginExport.Input["skill"]> {
    const item = items.get(id)
    if (item?.kind !== "skill" || workspaces.hides("registry", id, actor)) return undefined
    const record = (await options.registry.versions(id)).findLast(
      (entry) => requested === undefined || entry.version === requested,
    )
    if (!record) return { name: item.name }
    const built = await ManifestExport.skillManifest(manifestItems, item, record.spec, undefined)
    if ("errors" in built) return { name: item.name, error: built.errors[0]?.message ?? "Cannot be exported" }
    return { name: item.name, version: record.version, manifest: built.manifest }
  }

  /** The skill half of an Agent Plugin import: `importItem`, its permissions, and a dry run of them. */
  function pluginSkills(): PluginImport.Input["skills"] {
    return {
      target(id) {
        const item = items.get(id)
        return item?.kind === "skill"
          ? { name: item.name, category: item.category, revision: itemRevisions.get(id) ?? 0 }
          : undefined
      },
      check(name, targetID, actor) {
        const { existing, workspaceID, taken } = importTarget(
          "registry",
          targetID !== undefined
            ? items.get(targetID)
            : [...items.values()].find(
                (item) => item.kind === "skill" && item.name.toLowerCase() === name.toLowerCase(),
              ),
          targetID !== undefined,
          actor,
        )
        const named = { reason: "name_taken" as const, message: "A skill with this name already exists" }
        // An item of that name which no earlier import of this entry wrote is someone else's.
        if (taken || (targetID === undefined ? existing : !existing)) return named
        const others = [...items.values()].filter((item) => item.id !== targetID && item.kind === "skill")
        if (others.some((item) => item.name.toLowerCase() === name.toLowerCase())) return named
        try {
          requireImportRole(existing, workspaceID, actor)
          if (existing) requireItemMaintainer(existing.id, actor)
        } catch (cause) {
          if (cause instanceof Access.ForbiddenError) return { reason: "not_permitted", message: cause.message }
          throw cause
        }
      },
      async save(manifest, previous, actor) {
        const saved = await serialize(() =>
          importItem(
            {
              kind: "skill",
              manifest,
              ...(previous ? { itemID: previous.id, expectedDraftRevision: previous.revision } : {}),
            },
            actor,
          ),
        )
        if (!saved) return undefined
        if ("item" in saved) return { id: saved.item.id, revision: itemRevisions.get(saved.item.id) ?? 0 }
        return { message: ("errors" in saved ? saved.errors : saved.conflict.fields)[0]?.message ?? "Refused" }
      },
    }
  }

  /** Resolves a Studio provider and model choice through the Model port. */
  function providerModel(providerID: string, requestedModel?: string): Model.Info {
    const record = providerRecords.get(providerID)
    if (!record) throw new Error(`Unknown model provider '${providerID}'.`)
    const apiKey = providerKeys.get(providerID)
    if (apiKey === undefined)
      throw new Error(
        providerKeyErrors.get(providerID) ?? `The API key for model provider '${record.info.name}' is unavailable.`,
      )
    const modelName = requestedModel ?? record.info.models[0]
    if (modelName === undefined) throw new Error(`Model provider '${record.info.name}' has no models.`)
    if (!record.info.models.includes(modelName))
      throw new Error(`Model '${modelName}' is not available in provider '${record.info.name}'.`)
    const key = JSON.stringify([
      providerID,
      apiKey,
      modelName,
      record.info.baseUrl,
      record.info.api,
      state.settings.maxTokens,
      state.settings.retry,
      record.info.capabilities?.[modelName],
    ])
    const cached = classifierModels.get(key)
    if (cached) return cached
    const shared = {
      apiKey,
      model: modelName,
      maxTokens: state.settings.maxTokens,
      capabilities: ModelCapabilities.of(record.info, modelName),
      ...(record.info.baseUrl ? { baseURL: record.info.baseUrl } : {}),
    }
    const base =
      record.info.kind === "anthropic"
        ? AnthropicModel.create(shared)
        : OpenAIModel.create({ ...shared, api: record.info.api })
    const checked: Model.Info = {
      id: base.id,
      async generate(request) {
        const current = await currentProvider(providerID)
        if (current.apiKey === apiKey && current.baseURL === record.info.baseUrl) return base.generate(request)
        return providerModel(providerID, requestedModel).generate(request)
      },
    }
    const built = RetryModel.wrap(checked, state.settings.retry)
    classifierModels.set(key, built)
    return built
  }

  /** Resolves a classifier guardrail's Studio provider and model through the Model port. */
  function classifierModel(target: Guardrail.ClassifierTarget): Model.Info {
    if (options.model) return options.model
    return providerModel(target.provider, target.model)
  }

  /** Posts a guardrail subject through the shared transport, which inspects and pins every hop with Egress. */
  async function guardrailHttp(request: Guardrail.HttpRequest): Promise<Guardrail.HttpResponse> {
    const url = new URL(request.url)
    const response = await HttpRequest.send({
      url,
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: request.body,
      auth: request.credential
        ? [
            {
              hosts: [url.host],
              scheme: url.protocol === "https:" ? "https" : "http",
              in: "header",
              name: request.credential.header,
              value: request.credential.value,
            },
          ]
        : [],
      policy: {
        allowHosts: [url.hostname],
        approvedInternalHosts: state.settings.egress.approvedInternalHosts,
      },
      timeoutMs: 10_000,
      maxBytes: 64 * 1024,
      maxRedirects: 2,
      overflow: "error",
    })
    return { status: response.status, body: response.body }
  }

  async function resolveGuardrailSecret(name: string): Promise<string | undefined> {
    if (!options.resolveSecret) return undefined
    const value = await options.resolveSecret(name)
    if (value === undefined || value.length === 0) guardrailSecrets.delete(name)
    else guardrailSecrets.set(name, value)
    return value
  }

  function compileGuardrail(item: Registry.Of<"guardrail">, version: number): Guard.Guard {
    return Guardrail.compile(item.spec, {
      id: item.id,
      version,
      knownSecrets: () => redactionValues(),
      model: (target) => classifierModel(target),
      http: (request) => guardrailHttp(request),
      ...(options.resolveSecret ? { resolveSecret: resolveGuardrailSecret } : {}),
    })
  }

  /** HTTP guardrails post outside and can send install admins' secrets, so only install admins write them. */
  function requireGuardrailAuthor(input: Registry.Input, actor: Auth.Actor | undefined) {
    if (input.kind !== "guardrail" || input.spec.type !== "http") return
    if (actor && workspaces.enforced()) Access.requireRegistryAdmin(actor)
  }

  function guardrailReferenceErrors(spec: Registry.Of<"guardrail">["spec"]): FieldError[] {
    if (spec.type !== "classifier") return []
    const record = providerRecords.get(spec.provider)
    if (!record) return [{ path: ["spec", "provider"], message: `Unknown model provider '${spec.provider}'` }]
    const keyError = providerKeyErrors.get(spec.provider)
    if (keyError) return [{ path: ["spec", "provider"], message: keyError }]
    if (spec.model !== undefined && !record.info.models.includes(spec.model))
      return [
        {
          path: ["spec", "model"],
          message: `Model '${spec.model}' is not available in provider '${record.info.name}'`,
        },
      ]
    return []
  }

  /** Validates the Studio provider and model references of judges and a simulated user before a case is saved. */
  function agentTestReferenceErrors(testCase: Pick<AgentTest.Case, "assertions" | "conversation">): FieldError[] {
    const referenceErrors = (ref: { provider: string; model?: string }, path: FieldError["path"]): FieldError[] => {
      const record = providerRecords.get(ref.provider)
      if (!record) return [{ path: [...path, "provider"], message: `Unknown model provider '${ref.provider}'` }]
      const keyError = providerKeyErrors.get(ref.provider)
      if (keyError) return [{ path: [...path, "provider"], message: keyError }]
      if (ref.model !== undefined && !record.info.models.includes(ref.model))
        return [
          {
            path: [...path, "model"],
            message: `Model '${ref.model}' is not available in provider '${record.info.name}'`,
          },
        ]
      return []
    }
    return [
      ...testCase.assertions.flatMap((assertion, index) =>
        assertion.type === "judge" ? referenceErrors(assertion, ["assertions", index]) : [],
      ),
      ...(testCase.conversation?.type === "simulated" ? referenceErrors(testCase.conversation, ["conversation"]) : []),
    ]
  }

  /** Resolved tool risk and default permission counts for the agent editor summary. */
  function riskSummary(agent: Agent.Info): AgentContract.RiskSummary {
    const counts = () => ({ allow: 0, ask: 0, deny: 0 })
    const summary: AgentContract.RiskSummary = { read: counts(), write: counts(), destructive: counts() }
    const byName = new Map([...agent.tools, ...(agent.deferred ?? [])].map((tool) => [tool.name, tool]))
    for (const name of host.engine.toolNames(agent)) {
      const tool = byName.get(name)
      const effect = tool ? Tool.effectOf(tool) : name === "tool_search" ? "read" : "unsafe"
      const risk = tool?.risk ?? (effect === "read" ? "read" : "write")
      const action = PermissionPolicy.evaluateAll(agent.permission ?? {}, name, [], effect)
      summary[risk][action] += 1
    }
    return summary
  }

  /**
   * Cheap static checks for skill, prompt, policy and guardrail items before publish. Errors block publish; warnings
   * are returned by `checks` and do not block.
   */
  function itemStaticChecks(item: Registry.Item): StaticFinding[] {
    const findings: StaticFinding[] = []
    if (item.kind === "skill") {
      // Description is what the model uses to decide when to load the skill; missing is a warning so older
      // clients can still publish, but Studio and checks() surface it. An empty body blocks publish.
      if (!item.description.trim())
        findings.push({ level: "warning", path: ["description"], message: "A skill needs a description" })
      if (!item.spec.body.trim()) findings.push({ level: "error", path: ["body"], message: "A skill needs a body" })
    }
    if (item.kind === "prompt") {
      const max = promptMaxChars()
      if (item.spec.body.length > max)
        findings.push({
          level: "error",
          path: ["body"],
          message: `Prompt body is ${item.spec.body.length} characters; the limit is ${max}`,
        })
    }
    if (item.kind === "policy") {
      const parsed = Registry.PolicySpec.safeParse(item.spec)
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          findings.push({
            level: "error",
            path: issue.path.length ? (issue.path as FieldError["path"]) : ["rules"],
            message: issue.message,
          })
        }
      } else if (state.ceiling !== null) {
        // Only when a registry policy is the ceiling: settings permission is the fallback floor and is not used
        // to refuse other policies (agents are still capped at compile time).
        const ceilingRules = ceiling().policy
        if (!policyWithinCeiling(parsed.data.rules, ceilingRules))
          findings.push({
            level: "error",
            path: ["rules"],
            message: "Policy rules exceed the policy ceiling",
          })
      }
    }
    findings.push(...labelDeprecatedFindings(item))
    return findings
  }

  /** Agent static checks: every prompt, skill, policy, tool and subagent ref must resolve. */
  function agentStaticChecks(spec: AgentSpecContract.Info): StaticFinding[] {
    const result = compile(spec)
    if ("errors" in result)
      return result.errors.map((error) => ({ level: "error" as const, path: error.path, message: error.message }))
    const findings: StaticFinding[] = (result.warnings ?? []).map((warning) => ({
      level: "warning" as const,
      path: warning.path,
      message: warning.message,
    }))
    return findings
  }

  /** Prompt size limit from settings when present, otherwise the builder default. */
  function promptMaxChars(): number {
    const configured = (state.settings.registry as { promptMaxChars?: number }).promptMaxChars
    return typeof configured === "number" && configured > 0 ? configured : DEFAULT_PROMPT_MAX_CHARS
  }

  /**
   * A label must not point at a deprecated version. Version records come from the registry store, which carries
   * optional `deprecated` / `deprecatedAt` flags.
   */
  function labelDeprecatedFindings(item: Registry.Item): StaticFinding[] {
    const labels = item.labels
    if (!labels || typeof labels !== "object") return []
    const findings: StaticFinding[] = []
    for (const [label, version] of Object.entries(labels)) {
      if (typeof version !== "number") continue
      const meta = deprecatedVersions.get(`${item.id}:${version}`)
      if (!meta) continue
      findings.push({
        level: "error",
        path: ["labels", label],
        message: `Label '${label}' points to deprecated version ${version}`,
      })
    }
    return findings
  }

  interface CompileOverrides {
    items?: Map<string, Registry.Item>
    versions?: Map<string, number>
    agentVersion?: number
    ceiling?: Registry.Item
    subagentTargets?: Map<string, { spec: AgentSpecContract.Info; version?: number }>
    platformGuardrails?: string[]
    /** Exact ordered guardrail IDs from a paused run's pins; supersedes platform plus agent lists. */
    guardrails?: string[]
    /** Live resolution, except that these items are taken at these versions. */
    partVersions?: ReadonlyMap<string, number>
    /** A release's platform settings and ceiling, instead of today's. */
    platform?: ReleaseContract.Platform
    /** Knowledge base descriptions as a release froze them. */
    knowledge?: ReadonlyMap<string, string>
    /** The exact build each toolbox reference compiles from, instead of resolving its range. */
    toolboxBuilds?: ReadonlyMap<string, number>
    /** The approved switch's alternatives as a release pinned them, instead of today's profiles. */
    alternatives?: ProviderSwitchContract.Alternative[]
    /** A release's completion rules, with the judge's provider and model as it froze them. */
    completion?: CompletionContract.Policy
  }

  /** What completion rules resolve their judge through. The host is built later, and only a call needs it. */
  function judgeProviders(): Completion.Providers {
    return {
      provider: (id) => {
        const record = providerKeys.has(id) ? providerRecords.get(id) : undefined
        return record && { models: record.info.models, pricing: record.info.pricing }
      },
      model: (provider, name) => host.modelFor({ provider }, name),
      maxTokens: () => state.settings.maxTokens,
    }
  }

  function compileOne(
    spec: AgentSpecContract.Info,
    candidate?: AgentSpecContract.Info,
    overrides: CompileOverrides = {},
  ): { errors: FieldError[] } | (CompiledAgent & { ceilingSource: AgentContract.Effective["ceiling"] }) {
    const pinned = overrides.items !== undefined || overrides.versions !== undefined
    const resolveItem = (id: string) => overrides.items?.get(id) ?? items.get(id)
    const resolution = pinned ? undefined : resolveSpecParts(spec, overrides.partVersions)
    const platform = overrides.platform
    const ceilingChosen = platform
      ? (overrides.ceiling ?? null)
      : pinned
        ? (overrides.ceiling ?? (state.ceiling ? resolveItem(state.ceiling) : undefined))
        : (resolution?.ceilingItem ?? null)
    const { source: ceilingSource, ...defaults } = ceiling(ceilingChosen, platform?.permission)
    const catalogItem = (id: string) => {
      if (pinned) return resolveItem(id)
      const found = resolution?.items.get(id)
      if (found) return found
      if (resolution?.failedIds.has(id)) return undefined
      return items.get(id)
    }
    const authModes = authModesOf(spec)
    const subagentErrors: FieldError[] = []
    const validSubagents: AgentSpecContract.SubagentRef[] = []
    const targetsByID = new Map<string, AgentSpecContract.Info>()
    for (const [index, ref] of spec.subagents.entries()) {
      const override = overrides.subagentTargets?.get(subagentRefKey(ref))
      const candidateTarget =
        candidate !== undefined && subagentRefID(ref) === candidate.id ? { spec: candidate } : undefined
      const resolved = override ? { spec: override.spec } : candidateTarget ? candidateTarget : resolveSubagentRef(ref)
      if ("error" in resolved) {
        subagentErrors.push({ path: ["subagents", index], message: resolved.error })
        continue
      }
      if (resolved.spec.mode === "primary") {
        subagentErrors.push({
          path: ["subagents", index],
          message: `'${resolved.spec.name}' has mode 'primary', so it cannot be a subagent`,
        })
        continue
      }
      validSubagents.push(ref)
      targetsByID.set(subagentRefID(ref), resolved.spec)
    }
    const readFile = async (skillID: string, fileID: string) => {
      const file = fileOf(skillID, fileID, resolution?.items.get(skillID) ?? resolveItem(skillID))
      if (!file) throw new Error(`The file ${fileID} is not attached to skill ${skillID}`)
      const blob = await options.files.get(SkillFiles.keys(file)[1])
      if (!blob) throw new Error(`The text of file ${fileID} is missing from the file store`)
      return blob.text()
    }
    const builds = overrides.toolboxBuilds
    const tools = builds
      ? spec.tools.map((ref) => ("toolbox" in ref ? { ...ref, version: builds.get(ref.toolbox) ?? ref.version } : ref))
      : spec.tools
    const result = AgentSpec.compile(
      { ...spec, tools, subagents: validSubagents },
      {
        agent: (id) => targetsByID.get(id) ?? (candidate?.id === id ? candidate : specs.get(id)),
        item: catalogItem,
        knowledge: (id) => {
          const base = knowledgeRecords.get(id)
          return base && { id, name: base.name, description: overrides.knowledge?.get(id) ?? base.description }
        },
        toolbox: (id, version) => toolboxCatalog(id, version, authModes.get(id)),
        toolboxVersions: (id) => toolboxVersionCatalog(id),
        readFile,
        provider: (id) => {
          const record = providerRecords.get(id)
          if (!record) return undefined
          if (!providerKeys.has(id))
            return {
              error: providerKeyErrors.get(id) ?? `The API key for model provider '${record.info.name}' is unavailable`,
            }
          return {
            name: record.info.name,
            models: record.info.models,
            ...(record.info.pricing ? { pricing: record.info.pricing } : {}),
            capabilities: resolvedCapabilities(record.info),
          }
        },
      },
      {
        maxSteps: platform?.maxSteps ?? state.settings.maxSteps,
        maxStepsCeiling: platform?.maxStepsCeiling ?? state.settings.maxStepsCeiling,
        maxTokensCeiling: platform?.maxTokensCeiling ?? state.settings.maxTokensCeiling,
        ...defaults,
      },
    )
    const failures = resolution?.failures ?? new Map<string, FieldError>()
    if ("errors" in result || subagentErrors.length) {
      const errors = [...("errors" in result ? result.errors : []), ...subagentErrors].map((error) => {
        const failure = failures.get(error.path.join("."))
        return failure ? { path: error.path, message: failure.message } : error
      })
      const present = new Set(errors.map((error) => error.path.join(".")))
      for (const [key, failure] of failures) if (!present.has(key)) errors.push(failure)
      return { errors }
    }
    if (failures.size) return { errors: [...failures.values()] }
    if (options.model === undefined && spec.provider === undefined)
      return { errors: [{ path: ["provider"], message: "Select a model provider" }] }
    const platformGuardrailIDs = overrides.platformGuardrails ?? state.settings.guardrails
    const guardrailIDs = overrides.guardrails ?? [...platformGuardrailIDs, ...spec.guardrails]
    const guardrailEntries: { item: Registry.Of<"guardrail">; version: number }[] = []
    const seenGuardrails = new Set<string>()
    const addGuardrail = (id: string) => {
      if (seenGuardrails.has(id)) return
      const item = resolveItem(id)
      if (item?.kind !== "guardrail") return
      seenGuardrails.add(id)
      guardrailEntries.push({ item, version: overrides.versions?.get(id) ?? itemVersions.get(id) ?? 1 })
    }
    guardrailIDs.forEach(addGuardrail)
    const guards = guardrailEntries.map(({ item, version }) => compileGuardrail(item, version))
    const policy = overrides.completion ?? spec.completion
    const judgeErrors = Completion.errors(policy, spec, judgeProviders())
    if (judgeErrors.length) return { errors: judgeErrors }
    const completion = Completion.compile(policy, spec, judgeProviders())
    const parts = pinned
      ? partPins(
          spec,
          resolveItem,
          overrides.versions,
          overrides.agentVersion,
          overrides.ceiling?.id ?? state.ceiling,
          guardrailIDs,
        )
      : [
          ...resolvedPartPins(spec, resolution?.pins ?? [], overrides.agentVersion),
          ...guardrailPins(guardrailIDs, resolveItem, overrides.versions),
        ]
    const warnings = [...result.warnings, ...(resolution?.warnings ?? [])]
    const choice = spec.providerSwitch
    const openui = spec.openui
      ? {
          prompt: `${result.agent.prompt.trim() ? result.agent.prompt : Prompts.DEFAULT_SYSTEM}\n\n${OpenUI.PROMPT}`,
          presentAnswer: OpenUI.present,
        }
      : {}
    return {
      agent: {
        ...result.agent,
        ...openui,
        ...(guards.length ? { guards } : {}),
        ...(completion ? { completion } : {}),
        ...(parts.length ? { parts } : {}),
        ...(choice
          ? {
              approvedSwitch: {
                alternatives: overrides.alternatives ?? ProviderSwitch.alternatives(choice, switchApprovals()),
              },
            }
          : {}),
      },
      sources: result.sources,
      warnings,
      ceilingSource,
    }
  }

  /** How each referenced toolbox's auth schemes resolve for this agent. */
  function authModesOf(spec: AgentSpecContract.Info) {
    const authModes = new Map<string, Record<string, AgentSpecContract.AuthMode>>()
    for (const ref of spec.tools) {
      if (!("toolbox" in ref) || !ref.auth) continue
      authModes.set(ref.toolbox, { ...(authModes.get(ref.toolbox) ?? {}), ...ref.auth })
    }
    return authModes
  }

  function subagentCompiledErrors(spec: AgentSpecContract.Info): FieldError[] {
    return spec.subagents.flatMap((ref, index) => {
      const resolved = resolveSubagentRef(ref)
      if ("error" in resolved) return []
      const id = subagentRefID(ref)
      return compiled.has(compileKey(id, resolved.version))
        ? []
        : [{ path: ["subagents", index], message: `Subagent '${specs.get(id)?.name ?? id}' cannot run` }]
    })
  }

  /**
   * Picks the label routing split for a new session that did not name an explicit label or version, resolving the
   * default (`production`) label. Returns the chosen label and its version, or undefined when routing does not apply.
   */
  function pickSessionRoute(input: Session.CreateInput): { label: string; version: number } | undefined {
    if (input.label !== undefined || input.version !== undefined) return undefined
    const agentID = input.agentID ?? registry.default()?.id
    if (agentID === undefined) return undefined
    if (agentLabels.get(agentID)?.production === undefined) return undefined
    const weights = agentRouting.get(agentID)
    if (!weights || !Object.keys(weights).length) return undefined
    const versions = agentLabels.get(agentID) ?? {}
    const candidates = Object.entries(weights)
      .flatMap(([label, weight]) => {
        if (weight <= 0) return []
        const version = versions[label]
        if (version === undefined) return []
        if (!versionRecordOfAgent(agentID, version)) return []
        if (!compiled.get(compileKey(agentID, version))) return []
        return [{ label, weight, version }]
      })
      .toSorted((left, right) => left.label.localeCompare(right.label))
    if (!candidates.length) return undefined
    const total = candidates.reduce((sum, candidate) => sum + candidate.weight, 0)
    let roll = routingRandom() * total
    let chosen = candidates[candidates.length - 1]!
    for (const candidate of candidates) {
      if (roll < candidate.weight) {
        chosen = candidate
        break
      }
      roll -= candidate.weight
    }
    return { label: chosen.label, version: chosen.version }
  }

  function selectorTarget(id: string, selector?: AgentSelector): number | "draft" | undefined {
    if (selector === undefined) {
      const versions = agentVersionRecords.get(id) ?? []
      if (!versions.length) return "draft"
      return agentLabels.get(id)?.production
    }
    if (typeof selector === "number") return selector
    if (selector === "draft" || selector.draft) return "draft"
    if (selector.version !== undefined) return selector.version
    if (selector.label !== undefined) return agentLabels.get(id)?.[selector.label]
    const versions = agentVersionRecords.get(id) ?? []
    if (!versions.length) return "draft"
    return agentLabels.get(id)?.production
  }

  function pinnedPolicies(selector: AgentSelector | undefined): Run.PartPin[] | undefined {
    if (typeof selector !== "object" || selector === null) return undefined
    const pins = selector.policyPins?.filter((pin) => pin.kind === "policy")
    return pins?.length ? pins : undefined
  }

  function pinnedKey(id: string, target: number | "draft", pins: readonly Run.PartPin[]): string {
    return JSON.stringify([id, target, pins.map((pin) => [pin.kind, pin.id, pin.version, pin.hash])])
  }

  function compiledFor(id: string, selector?: AgentSelector): CompiledInfo | undefined {
    const target = selectorTarget(id, selector)
    if (target === undefined) return undefined
    // A release already fixes its policies; only the other targets are rebuilt from a session's policy pins.
    const pins = releaseOf(id, target) ? undefined : pinnedPolicies(selector)
    if (pins) return pinnedCompiled.get(pinnedKey(id, target, pins)) ?? undefined
    return compiled.get(compileKey(id, target))
  }

  /** A rename changes the display name, not the pinned version's behavior. */
  function agentWithCurrentName(id: string, agent: Agent.Info): Agent.Info {
    const name = specs.get(id)?.name
    return name === undefined || name === agent.name ? agent : { ...agent, name }
  }

  /**
   * Resolves an agent for a run selector. Live parts follow the registry's current version; pinned policies compile
   * from their exact published versions instead, so a promotion cannot change a session's permissions mid-conversation.
   */
  async function resolveAgentFor(id: string, selector?: AgentSelector): Promise<Agent.Info | undefined> {
    const target = selectorTarget(id, selector)
    const pins = pinnedPolicies(selector)
    if (target === undefined) return undefined
    const record =
      target === "draft" ? undefined : (versionRecordOfAgent(id, target) ?? (await options.agents.version(id, target)))
    // The draft is read after every await below, so its spec, revision and parts come from one moment.
    const candidate = (found: CompiledInfo, spec: AgentSpecContract.Info) =>
      withChildren(agentWithCurrentName(id, found.agent), spec)
    const specOf = () => (target === "draft" ? specs.get(id) : record?.spec)
    if (record?.release) {
      const found = compiledFor(id, selector)
      return found && (await withSessionPolicies(agentWithCurrentName(id, found.agent), record.release, pins ?? []))
    }
    if (!pins) {
      const found = compiledFor(id, selector)
      const spec = specOf()
      return found && spec && candidate(found, spec)
    }
    const key = pinnedKey(id, target, pins)
    if (pinnedCompiled.has(key)) {
      const cached = pinnedCompiled.get(key)
      const spec = specOf()
      return cached && spec ? candidate(cached, spec) : undefined
    }
    const pinnedItems = new Map<string, Registry.Item>()
    const pinnedVersions = new Map<string, number>()
    for (const pin of pins) {
      const existing = pinnedVersions.get(pin.id)
      if (existing !== undefined) {
        if (existing !== pin.version) {
          pinnedCompiled.set(key, null)
          return undefined
        }
        continue
      }
      const record = await options.registry.version(pin.id, pin.version)
      if (!record || record.hash !== pin.hash) {
        pinnedCompiled.set(key, null)
        return undefined
      }
      const live = items.get(pin.id)
      if (live && live.kind !== "policy") {
        pinnedCompiled.set(key, null)
        return undefined
      }
      const item = pinnedItem(pin, record.spec, live)
      if (!item) {
        pinnedCompiled.set(key, null)
        return undefined
      }
      pinnedItems.set(pin.id, item)
      pinnedVersions.set(pin.id, pin.version)
    }
    const spec = specOf()
    if (!spec) return undefined
    // A pinned policy the agent does not list is the ceiling policy it ran under.
    const ceilingPin = pins.find((pin) => !spec.policies.some((ref) => AgentSpec.partID(ref) === pin.id))
    const ceilingItem = ceilingPin ? pinnedItems.get(ceilingPin.id) : undefined
    const result = compile(spec, undefined, {
      items: pinnedItems,
      versions: pinnedVersions,
      ...(target === "draft" ? {} : { agentVersion: target }),
      ...(ceilingItem ? { ceiling: ceilingItem } : {}),
    })
    const identity = target === "draft" ? draftTarget(spec) : record && versionTarget(record)
    const resolved = "errors" in result || !identity ? null : identified(result, identity)
    pinnedCompiled.set(key, resolved)
    return resolved ? candidate(resolved, spec) : undefined
  }

  function releaseOf(id: string, target: number | "draft"): ReleaseContract.Info | undefined {
    return target === "draft" ? undefined : versionRecordOfAgent(id, target)?.release
  }

  /** A session's policy pins the release does not share only ever narrow it. */
  async function withSessionPolicies(
    agent: Agent.Info,
    release: ReleaseContract.Info,
    pins: readonly Run.PartPin[],
  ): Promise<Agent.Info | undefined> {
    const node = release.manifest.agent
    const held = [...node.parts, ...(node.platform.ceiling ? [node.platform.ceiling] : [])]
    let narrowed = agent
    for (const pin of pins) {
      if (held.some((part) => part.id === pin.id && part.version === pin.version)) continue
      const record = await options.registry.version(pin.id, pin.version)
      if (!record || record.hash !== pin.hash) return undefined
      const policy = Registry.PolicySpec.safeParse(record.spec)
      if (!policy.success) return undefined
      narrowed = {
        ...narrowed,
        permission: Release.narrow(narrowed.permission ?? {}, AgentSpec.normalizeRules(policy.data.rules)),
      }
    }
    return narrowed
  }

  /**
   * Resolves everything a saved spec would run with into one manifest node. Refuses a missing dependency, a delegation
   * cycle and a resource the publisher may not read.
   */
  function resolveNode(
    spec: AgentSpecContract.Info,
    context: { actor?: Auth.Actor; path?: readonly string[]; partVersions?: ReadonlyMap<string, number> } = {},
  ): { node: ReleaseContract.Node } | { errors: FieldError[] } {
    const path = [...(context.path ?? []), spec.id]
    const errors: FieldError[] = []
    const subagents: ReleaseContract.Node["subagents"] = []
    spec.subagents.forEach((ref, index) => {
      const at = ["subagents", index]
      const id = subagentRefID(ref)
      const cycle = (ids: readonly string[]) => {
        const repeated = ids.find((entry) => path.includes(entry))
        if (repeated === undefined) return false
        const name = specs.get(repeated)?.name ?? repeated
        errors.push({ path: at, message: `Delegation cycle: '${name}' would delegate back to itself` })
        return true
      }
      if (cycle([id])) return
      const target = resolveSubagentRef(ref)
      if ("error" in target) return errors.push({ path: at, message: target.error })
      const frozen = versionRecordOfAgent(id, target.version)?.release?.manifest.agent
      if (frozen) {
        if (!cycle(Release.nodes(frozen).map((node) => node.agentID)))
          subagents.push({ ref: subagentRefKey(ref), node: { ...frozen, version: target.version } })
        return
      }
      const child = resolveNode(target.spec, { ...(context.actor ? { actor: context.actor } : {}), path })
      if ("errors" in child)
        return errors.push(
          ...child.errors.map((error) => ({ path: at, message: `'${target.spec.name}': ${error.message}` })),
        )
      subagents.push({ ref: subagentRefKey(ref), node: { ...child.node, version: target.version } })
    })
    if (errors.length) return { errors }

    const unapproved = ProviderSwitch.errors(spec, switchApprovals())
    if (unapproved.length) return { errors: unapproved }
    const compiled = compile(spec, undefined, { partVersions: context.partVersions })
    if ("errors" in compiled) return compiled
    const resolution = resolveSpecParts(spec, context.partVersions)
    const part = (resolved: ResolvedPart): ReleaseContract.Part => ({
      kind: resolved.kind,
      id: resolved.id,
      version: resolved.version,
      hash: resolved.hash,
      name: resolved.name,
      description: resolved.item.description,
    })
    const listed = new Set([...spec.prompts, ...spec.skills, ...spec.policies].map((ref) => AgentSpec.partID(ref)))
    const ceilingPart = resolution.pins.find((entry) => entry.id === state.ceiling)

    const guardrails: ReleaseContract.Guardrail[] = []
    for (const id of new Set([...state.settings.guardrails, ...spec.guardrails])) {
      const at = spec.guardrails.indexOf(id)
      const fail = (message: string) => errors.push({ path: at < 0 ? ["guardrails"] : ["guardrails", at], message })
      const item = items.get(id)
      if (item?.kind !== "guardrail") {
        fail(item ? `'${item.name}' is a ${item.kind}, not a guardrail` : `Unknown guardrail '${id}'`)
        continue
      }
      const version = context.partVersions?.get(id) ?? itemVersions.get(id)
      const record = version === undefined ? undefined : itemHistory.get(id)?.get(version)
      const parsed = record && versionItem("guardrail", id, record.spec, item)
      if (!record || parsed?.kind !== "guardrail") {
        fail(`The guardrail '${item.name}' has no published version`)
        continue
      }
      const model =
        parsed.spec.type === "classifier"
          ? (parsed.spec.model ?? providerRecords.get(parsed.spec.provider)?.info.models[0])
          : undefined
      guardrails.push({
        id,
        version: record.version,
        hash: record.hash,
        name: item.name,
        ...(model === undefined ? {} : { model }),
      })
    }

    const knowledgeBases = (spec.knowledgeBases ?? []).flatMap((id, index) => {
      const base = knowledgeRecords.get(id)
      if (base && knowledgeCanRead(base, context.actor)) return [{ id, description: base.description }]
      errors.push({ path: ["knowledgeBases", index], message: `Unknown knowledge base '${id}'` })
      return []
    })
    spec.tools.forEach((ref, index) => {
      const head = "toolbox" in ref ? toolboxHeads.get(ref.toolbox) : undefined
      if (head && context.actor && !canReadHead(head, context.actor))
        errors.push({ path: ["tools", index], message: `Unknown toolbox '${head.id}'` })
    })
    if (errors.length) return { errors }

    const routed = spec.routing
      ? choicesOf(spec.routing).map(({ choice }): ReleaseContract.Choice => {
          const model = choice.profile === undefined ? undefined : profileModel(choice.profile)
          const pins = resolveSpecParts(variantSpec(spec, choice), context.partVersions).pins
          const added = new Set(choice.prompts.map((ref) => AgentSpec.partID(ref)))
          return {
            prompts: pins.filter((entry) => added.has(entry.id) && !listed.has(entry.id)).map(part),
            ...(choice.profile === undefined ? {} : { profile: choice.profile }),
            ...(model ? { model } : {}),
          }
        })
      : undefined

    const provider = spec.provider === undefined ? undefined : providerRecords.get(spec.provider)?.info
    return {
      node: {
        agentID: spec.id,
        hash: Hash.agent(spec),
        model: {
          provider: spec.provider ?? null,
          ...(provider ? { kind: provider.kind ?? "openai" } : {}),
          model: spec.provider === undefined ? null : (spec.model ?? provider?.models[0] ?? null),
          fallbacks: spec.fallbacks.map((fallback) => ({ provider: fallback.provider, model: fallback.model })),
          ...(spec.providerSwitch
            ? { alternatives: ProviderSwitch.alternatives(spec.providerSwitch, switchApprovals()) }
            : {}),
        },
        parts: resolution.pins.filter((entry) => listed.has(entry.id)).map(part),
        guardrails,
        tools: toolPinsOf(compiled.agent),
        knowledgeBases,
        platform: platformNow(ceilingPart ? part(ceilingPart) : null),
        subagents,
        ...(spec.transforms?.length ? { transforms: spec.transforms } : {}),
        ...(spec.completion ? { completion: Completion.pin(spec.completion, spec, judgeProviders()) } : {}),
        ...(spec.routing && routed
          ? {
              routing: {
                rules: spec.routing.rules.map((rule, index) => ({ ...routed[index]!, id: rule.id, when: rule.when })),
                default: routed.at(-1)!,
              },
            }
          : {}),
      },
    }
  }

  function platformNow(ceilingPart: ReleaseContract.Part | null): ReleaseContract.Platform {
    const settings = state.settings
    return structuredClone({
      ceiling: ceilingPart,
      permission: settings.permission,
      maxSteps: settings.maxSteps,
      maxStepsCeiling: settings.maxStepsCeiling,
      maxTokens: settings.maxTokens,
      maxTokensCeiling: settings.maxTokensCeiling,
      compaction: settings.compaction,
      toolOutputMaxChars: settings.toolOutputMaxChars,
      repeatLimit: settings.repeatLimit,
    })
  }

  function toolPinsOf(agent: Agent.Info): Toolbox.ToolPin[] {
    return [...agent.tools, ...(agent.deferred ?? [])]
      .flatMap((tool) => (tool.pin ? [tool.pin] : []))
      .toSorted((a, b) => `${a.sourceID}:${a.toolName}`.localeCompare(`${b.sourceID}:${b.toolName}`))
  }

  /**
   * What a release can hold a tool to. A native tool is this server's own code, so its wording follows the build that
   * is running, like the engine's prompts: only its presence is compared.
   */
  function externalPins(pins: readonly Toolbox.ToolPin[]) {
    return pins.map((pin) => {
      const native =
        pin.toolboxID !== undefined &&
        versionsOf(pin.toolboxID).find((entry) => entry.version === pin.toolboxVersion)?.spec.sources[0]?.type ===
          "native"
      return native ? { ...pin, definitionHash: "" } : pin
    })
  }

  /**
   * Builds the agent a manifest node describes, with its delegation targets, from immutable versions only. Today's
   * platform restrictions can narrow it and never loosen it.
   */
  function compileNode(
    node: ReleaseContract.Node,
    spec: AgentSpecContract.Info,
    run: {
      agentVersion?: number
      /** A run already accepted: the parts it recorded, and its delegation targets. Unset admits a new run. */
      accepted?: { parts: readonly Run.PartPin[]; dependencies: readonly Run.Dependency[] }
    } = {},
  ): { errors: FieldError[] } | CompiledInfo {
    const fail = (path: (string | number)[], message: string) => ({ errors: [{ path, message }] })
    if (Hash.agent(spec) !== node.hash) return fail(["hash"], `Agent '${spec.name}' no longer matches its release`)
    const overrideItems = new Map<string, Registry.Item>()
    const versions = new Map<string, number>()
    const load = (
      kind: ResolvedPart["kind"] | "guardrail",
      entry: { id: string; version: number; hash: string; name: string; description?: string },
      intoItems = overrideItems,
      intoVersions = versions,
    ): FieldError | undefined => {
      const record = itemHistory.get(entry.id)?.get(entry.version)
      const live = items.get(entry.id)
      const item =
        record?.hash === entry.hash
          ? versionItem(kind, entry.id, record.spec, {
              ...live,
              name: entry.name,
              description: entry.description ?? live?.description ?? "",
            } as Registry.Item)
          : undefined
      if (!item)
        return { path: ["release"], message: `The ${kind} '${entry.name}' version ${entry.version} is unavailable` }
      intoItems.set(entry.id, item)
      intoVersions.set(entry.id, entry.version)
      return undefined
    }
    for (const part of [...node.parts, ...(node.platform.ceiling ? [node.platform.ceiling] : [])]) {
      const error = load(part.kind, part)
      if (error) return { errors: [error] }
    }
    // Platform guardrails only add: today's for a new run, the recorded ones for a run already accepted.
    const frozen = new Set(node.guardrails.map((guardrail) => guardrail.id))
    const added = run.accepted
      ? run.accepted.parts.filter((pin) => pin.kind === "guardrail" && !frozen.has(pin.id))
      : state.settings.guardrails.flatMap((id): Run.PartPin[] => {
          const version = itemVersions.get(id)
          const hash = version === undefined ? undefined : itemHistory.get(id)?.get(version)?.hash
          return frozen.has(id) || version === undefined || hash === undefined
            ? []
            : [{ kind: "guardrail", id, version, hash }]
        })
    const guardrails = [
      ...node.guardrails,
      ...added.map((pin) => ({ ...pin, name: items.get(pin.id)?.name ?? pin.id, model: undefined })),
    ]
    for (const guardrail of guardrails) {
      const error = load("guardrail", guardrail)
      if (error) return { errors: [error] }
      const item = overrideItems.get(guardrail.id)
      if (item?.kind === "guardrail" && item.spec.type === "classifier" && guardrail.model !== undefined)
        overrideItems.set(guardrail.id, { ...item, spec: { ...item.spec, model: guardrail.model } })
    }

    const subagentTargets = new Map<string, { spec: AgentSpecContract.Info; version: number }>()
    const children: { node: ReleaseContract.Node; spec: AgentSpecContract.Info; version: number }[] = []
    for (const entry of node.subagents) {
      const version = entry.node.version!
      const record = versionRecordOfAgent(entry.node.agentID, version)
      if (!record) return fail(["subagents"], `Subagent version ${version} is unavailable`)
      subagentTargets.set(entry.ref, { spec: record.spec, version })
      children.push({ node: entry.node, spec: record.spec, version })
    }

    const ceilingItem = node.platform.ceiling && overrideItems.get(node.platform.ceiling.id)
    const compileOverrides: CompileOverrides = {
      items: overrideItems,
      versions,
      ...(ceilingItem ? { ceiling: ceilingItem } : {}),
      platform: node.platform,
      guardrails: guardrails.map((guardrail) => guardrail.id),
      knowledge: new Map(node.knowledgeBases.map((base) => [base.id, base.description])),
      ...(node.completion ? { completion: node.completion } : {}),
      toolboxBuilds: new Map(
        node.tools.flatMap((pin) =>
          pin.toolboxID && pin.toolboxVersion !== undefined ? [[pin.toolboxID, pin.toolboxVersion] as const] : [],
        ),
      ),
      subagentTargets,
      ...(node.model.alternatives ? { alternatives: node.model.alternatives } : {}),
    }
    const result = compileOne(spec, undefined, compileOverrides)
    if ("errors" in result) return result
    if (Hash.sha256(externalPins(toolPinsOf(result.agent))) !== Hash.sha256(externalPins(node.tools)))
      return fail(["tools"], `The tool definitions of agent '${spec.name}' changed since it was published`)

    const settings = Release.changed(node.platform.permission, state.settings.permission)
    // The ceiling a new run is admitted under, where someone has published or chosen another since.
    const resolved =
      run.accepted || !state.ceiling
        ? undefined
        : resolvePart(state.ceiling, "policy", { label: Registry.DEFAULT_LABEL })
    const current =
      resolved?.kind === "ok" &&
      (resolved.part.id !== node.platform.ceiling?.id || resolved.part.hash !== node.platform.ceiling.hash)
        ? ceiling(resolved.part.item)
        : undefined
    const sessionPolicies = (run.accepted?.parts ?? []).flatMap((pin) => {
      if (pin.kind !== "policy" || versions.get(pin.id) === pin.version) return []
      const policy = Registry.PolicySpec.safeParse(itemHistory.get(pin.id)?.get(pin.version)?.spec)
      return policy.success ? [AgentSpec.normalizeRules(policy.data.rules)] : []
    })
    const permission = [
      AgentSpec.normalizeRules(settings),
      ...(current ? [current.policy] : []),
      ...sessionPolicies,
    ].reduce((rules, cap) => Release.narrow(rules, cap), result.agent.permission ?? {})
    const noRemember = [...new Set([...(result.agent.noRemember ?? []), ...(current?.noRemember ?? [])])]

    const bound: Agent.Info[] = []
    for (const child of children) {
      const dependency = run.accepted?.dependencies.find(
        (entry) => entry.agentID === child.node.agentID && entry.version === child.version,
      )
      const built = compileNode(child.node, child.spec, {
        agentVersion: child.version,
        ...(run.accepted
          ? { accepted: { parts: dependency?.parts ?? [], dependencies: run.accepted.dependencies } }
          : {}),
      })
      if ("errors" in built) return built
      bound.push({
        ...agentWithCurrentName(child.node.agentID, built.agent),
        target: { kind: "version", version: child.version, hash: child.node.hash },
      })
    }

    const labels = new Map(
      [...AgentSpecContract.promptRefs(spec), ...spec.skills, ...spec.policies].map((ref) => [
        AgentSpec.partID(ref),
        typeof ref === "string" ? Registry.DEFAULT_LABEL : "label" in ref ? ref.label : undefined,
      ]),
    )
    const pin = (kind: Run.PartPin["kind"], entry: { id: string; version: number; hash: string }): Run.PartPin => {
      const label = kind === "guardrail" ? undefined : labels.get(entry.id)
      return { kind, id: entry.id, version: entry.version, ...(label ? { label } : {}), hash: entry.hash }
    }
    const partsWith = (added: readonly ReleaseContract.Part[]) => [
      ...(run.agentVersion === undefined
        ? []
        : [{ kind: "agent" as const, id: spec.id, version: run.agentVersion, hash: node.hash }]),
      ...[...node.parts, ...added].map((part) => pin(part.kind, part)),
      ...(node.platform.ceiling && !node.parts.some((part) => part.id === node.platform.ceiling?.id)
        ? [pin("policy", node.platform.ceiling)]
        : []),
      ...guardrails.map((guardrail) => pin("guardrail", guardrail)),
    ]
    const parts = partsWith([])
    const choices: Routing.Choice[] = []
    if (spec.routing && node.routing) {
      const frozenChoices = [...node.routing.rules, node.routing.default]
      for (const [index, { choice }] of choicesOf(spec.routing).entries()) {
        const held = frozenChoices[index]!
        const items = new Map(overrideItems)
        const chosen = new Map(versions)
        for (const part of held.prompts) {
          const error = load("prompt", part, items, chosen)
          if (error) return { errors: [error] }
        }
        const built = compileOne(variantSpec(spec, choice, held.model), undefined, {
          ...compileOverrides,
          items,
          versions: chosen,
        })
        if ("errors" in built) return built
        choices.push({
          ...(held.profile === undefined ? {} : { profile: held.profile }),
          prompt: built.agent.prompt,
          parts: partsWith(held.prompts),
          ...(held.model?.provider
            ? {
                model: {
                  provider: held.model.provider,
                  model: held.model.model ?? undefined,
                  fallbacks: held.model.fallbacks,
                },
              }
            : {}),
        })
      }
    }
    const { maxTokens, compaction, toolOutputMaxChars, repeatLimit } = node.platform
    const budget = result.agent.budget
    const agent: ReleasedAgent = {
      ...result.agent,
      maxSteps: Math.min(result.agent.maxSteps, state.settings.maxStepsCeiling),
      ...(budget?.maxTokens === undefined
        ? {}
        : { budget: { ...budget, maxTokens: Math.min(budget.maxTokens, state.settings.maxTokensCeiling) } }),
      ...(node.model.provider ? { provider: node.model.provider, model: node.model.model ?? undefined } : {}),
      permission,
      ...(noRemember.length ? { noRemember } : {}),
      ...(parts.length ? { parts } : {}),
      ...(bound.length ? { children: bound } : {}),
      release: { maxTokens, compaction, toolOutputMaxChars, repeatLimit },
    }
    if (!node.routing) return { ...result, agent }
    const table: Routing.Table = {
      revision: Hash.sha256(spec.routing),
      rules: node.routing.rules.map((rule, index) => ({ ...choices[index]!, id: rule.id, when: rule.when })),
      default: choices.at(-1)!,
    }
    return { ...result, agent: routedAgent(agent, table) }
  }

  /** A release's node with some registry versions swapped, for testing them against it. */
  function withPartVersions(node: ReleaseContract.Node, versions: ReadonlyMap<string, number>): ReleaseContract.Node {
    const swap = (part: ReleaseContract.Part): ReleaseContract.Part => {
      const version = versions.get(part.id)
      const record = version === undefined ? undefined : itemHistory.get(part.id)?.get(version)
      return record ? { ...part, version: record.version, hash: record.hash } : part
    }
    const swapChoice = <T extends ReleaseContract.Choice>(choice: T): T => ({
      ...choice,
      prompts: choice.prompts.map(swap),
    })
    return {
      ...node,
      ...(node.routing
        ? { routing: { rules: node.routing.rules.map(swapChoice), default: swapChoice(node.routing.default) } }
        : {}),
      parts: node.parts.map(swap),
      platform: { ...node.platform, ceiling: node.platform.ceiling && swap(node.platform.ceiling) },
    }
  }

  /** The release a publish of this spec would store, checked to run. Nothing is stored. */
  function freeze(
    spec: AgentSpecContract.Info,
    actor?: Auth.Actor,
  ): { release: Pick<ReleaseContract.Info, "digest" | "manifest"> } | { errors: FieldError[] } {
    const resolved = resolveNode(spec, actor ? { actor } : {})
    if ("errors" in resolved) return resolved
    const manifest = ReleaseContract.Manifest.parse({ compiler: ReleaseContract.COMPILER, agent: resolved.node })
    const built = compileNode(manifest.agent, spec)
    if ("errors" in built) return built
    return { release: { digest: Release.digest(manifest), manifest } }
  }

  /** Agents with a published version that needs this resource to run. */
  function releaseUsersOf(id: string) {
    return [...specs.values()].filter((spec) =>
      (agentVersionRecords.get(spec.id) ?? []).some(
        (record) => record.release && Release.references(record.release.manifest).has(id),
      ),
    )
  }

  function resolvedPartPins(
    spec: AgentSpecContract.Info,
    parts: readonly ResolvedPart[],
    agentVersion?: number,
  ): Run.PartPin[] {
    const pins: Run.PartPin[] = []
    if (agentVersion !== undefined) {
      pins.push({ kind: "agent", id: spec.id, version: agentVersion, hash: Hash.agent(spec) })
    }
    for (const part of parts) {
      pins.push({
        kind: part.kind,
        id: part.id,
        version: part.version,
        ...(part.label === undefined ? {} : { label: part.label }),
        hash: part.hash,
      })
    }
    return pins
  }

  function guardrailPins(
    ids: readonly string[],
    resolveItem: (id: string) => Registry.Item | undefined,
    versions?: Map<string, number>,
  ): Run.PartPin[] {
    const pins: Run.PartPin[] = []
    const seen = new Set<string>()
    for (const id of ids) {
      if (seen.has(id)) continue
      const item = resolveItem(id)
      const version = versions?.get(id) ?? itemVersions.get(id)
      if (!item || item.kind !== "guardrail" || version === undefined) continue
      seen.add(id)
      pins.push({ kind: "guardrail", id, version, hash: Hash.item(item) })
    }
    return pins
  }

  /** The exact agent, prompt, skill, policy and guardrail versions this compilation resolved. */
  function partPins(
    spec: AgentSpecContract.Info,
    resolveItem: (id: string) => Registry.Item | undefined,
    versions?: Map<string, number>,
    agentVersion?: number,
    ceilingID: string | null = state.ceiling,
    guardrailIDs: readonly string[] = [...state.settings.guardrails, ...spec.guardrails],
  ): Run.PartPin[] {
    const pins: Run.PartPin[] = []
    const seen = new Set<string>()
    const addItem = (kind: "prompt" | "skill" | "policy" | "guardrail", id: string) => {
      if (seen.has(id)) return
      const item = resolveItem(id)
      const version = versions?.get(id) ?? itemVersions.get(id)
      if (!item || item.kind !== kind || version === undefined) return
      seen.add(id)
      pins.push({ kind, id, version, hash: Hash.item(item) })
    }
    if (agentVersion !== undefined) {
      pins.push({ kind: "agent", id: spec.id, version: agentVersion, hash: Hash.agent(spec) })
    }
    spec.prompts.forEach((ref) => addItem("prompt", AgentSpec.partID(ref)))
    spec.skills.forEach((ref) => addItem("skill", AgentSpec.partID(ref)))
    spec.policies.forEach((ref) => addItem("policy", AgentSpec.partID(ref)))
    if (ceilingID) addItem("policy", ceilingID)
    // Guardrail pins follow evaluation order: platform guardrails first, then the agent's own.
    guardrailIDs.forEach((id) => addItem("guardrail", id))
    return pins
  }

  /**
   * The ruleset that caps every agent, and its tools that are never remembered. A registry ceiling also covers every
   * key of settings `permission`, which the engine layers under each agent: otherwise a key only settings sets would
   * decide calls the ceiling leaves to its `*`.
   */
  function ceiling(
    pinned?: Registry.Item | null,
    permission = state.settings.permission,
  ): {
    policy: Permission.Ruleset
    noRemember: string[]
    source: AgentContract.Effective["ceiling"]
  } {
    const chosen = pinned === null ? undefined : (pinned ?? (state.ceiling ? items.get(state.ceiling) : undefined))
    if (chosen?.kind !== "policy")
      return {
        policy: AgentSpec.normalizeRules(permission),
        noRemember: [],
        source: { source: "server" },
      }
    const rules = AgentSpec.normalizeRules(chosen.spec.rules)
    const settings = AgentSpec.normalizeRules(permission)
    const fallback = rules["*"] ?? "ask"
    const covered = Object.fromEntries(Object.keys(settings).map((key) => [key, rules[key] ?? fallback]))
    return {
      policy: { ...covered, ...rules, "*": fallback },
      noRemember: AgentSpec.normalizeNoRemember(chosen.spec.noRemember),
      source: { source: "registry", name: chosen.name },
    }
  }

  async function putSecret(
    ownerID: string,
    rawName: string,
    rawValue: string,
    requestedRevision?: number,
    actor?: Auth.Actor,
  ): Promise<{ secret: Secret.Metadata } | { errors: Toolbox.FieldError[] } | { conflict: Conflict<Secret.Metadata> }> {
    const parsedName = Secret.Name.safeParse(rawName)
    if (!parsedName.success)
      return { errors: [{ path: ["name"], message: parsedName.error.issues[0]?.message ?? "Invalid secret name" }] }
    const parsedValue = Secret.PutInput.safeParse({ value: rawValue })
    if (!parsedValue.success)
      return { errors: [{ path: ["value"], message: parsedValue.error.issues[0]?.message ?? "Invalid secret value" }] }
    if (!secretBox)
      return {
        errors: [{ path: ["value"], message: "Secret storage is not configured: the server needs a secret keyring" }],
      }
    const now = new Date().toISOString()
    const key = secretKey(ownerID, parsedName.data)
    // Without a revision the write is based on what this server had shown, not on what it reads now.
    const known = secretRevisions.get(key)
    await refreshSecrets()
    const existingRevision = secretRevisions.get(key)
    const expectedRevision =
      existingRevision === undefined ? undefined : (requestedRevision ?? known ?? existingRevision)
    const sealed = await secretBox.seal(ownerID, parsedName.data, parsedValue.data.value, "user-secret")
    const record: SecretStore.Record = {
      ownerID,
      name: parsedName.data,
      sealed,
      createdAt: secretCreated.get(key) ?? now,
      updatedAt: now,
    }
    try {
      const entry =
        expectedRevision === undefined
          ? await secretStore.create(record)
          : await secretStore.update(record, expectedRevision)
      setSecret(entry, { value: parsedValue.data.value })
      secretWrites++
      await recordConfig(
        "config.secret.set",
        actor?.id ?? null,
        secretKey(ownerID, parsedName.data),
        entry.revision,
        Hash.sha256({ ownerID, name: parsedName.data }),
      )
      return {
        secret: { name: parsedName.data, updatedAt: entry.value.updatedAt, revision: entry.revision },
      }
    } catch (cause) {
      if (!(cause instanceof Revision.ConflictError)) throw cause
      const current = cause.current as Revision.Entry<SecretStore.Record> | undefined
      if (current) setSecret(current, await openSecret(current.value))
      else forgetSecret(key)
      secretWrites++
      return {
        conflict: {
          fields: conflictFields("The secret changed in storage; reload and retry."),
          current: current
            ? { name: current.value.name, updatedAt: current.value.updatedAt, revision: current.revision }
            : undefined,
        },
      }
    }
  }

  async function removeSecret(ownerID: string, name: string, actor?: Auth.Actor): Promise<boolean> {
    const key = secretKey(ownerID, name)
    const revision = secretRevisions.get(key) ?? null
    const removed = await secretStore.remove(ownerID, name)
    forgetSecret(key)
    secretWrites++
    if (removed)
      await recordConfig("config.secret.removed", actor?.id ?? null, key, revision, Hash.sha256({ ownerID, name }))
    return removed
  }

  async function purgeOwner(ownerID: string, actor?: Auth.Actor) {
    connections.forgetAttempts(ownerID)
    for (const record of await secretStore.list(ownerID)) await removeSecret(ownerID, record.name, actor)
    for (const record of await connectionStore.list({ scope: "personal", ownerID }))
      await connections.deleteConnection(record, actor?.id ?? null)
    await refreshConnections()
  }

  function recoverNonToolboxPins(
    pins: Toolbox.ToolPin[],
    tools: Tool.Info[],
    agentName: string,
  ): { path: (string | number)[]; message: string }[] {
    const errors: { path: (string | number)[]; message: string }[] = []
    pins.forEach((pin, index) => {
      if (pin.toolboxID) return
      const at = ["pins", index]
      const live = tools.find(
        (candidate) =>
          candidate.name === pin.toolName &&
          candidate.pin?.sourceID === pin.sourceID &&
          candidate.pin?.toolboxID === undefined,
      )
      if (!live) {
        errors.push({
          path: [...at, "toolName"],
          message: `Agent '${agentName}' no longer includes pinned tool '${pin.toolName}'`,
        })
        return
      }
      if (!Native.accepts(live, pin.definitionHash)) {
        errors.push({
          path: [...at, "definitionHash"],
          message: `Tool '${pin.toolName}' is incompatible: its definition hash changed`,
        })
      }
    })
    return errors
  }

  /**
   * Rebuilds what a run was accepted with: its pinned definition, delegation targets and limits. Runs stored without a
   * snapshot recover from their pins alone.
   */
  async function restoreAgent(
    info: Agent.RouteFacts & {
      agentID: string
      pins?: Toolbox.ToolPin[]
      parts?: Run.PartPin[]
      snapshot?: Run.Snapshot
    },
  ): Promise<Agent.Recovery> {
    const snapshot = info.snapshot
    if (!snapshot) return recoverAgent(info)
    const target = snapshot.target
    if (target.kind === "draft")
      return { errors: [{ path: ["snapshot"], message: "The draft this run used was not retained" }] }
    const agentPin = info.parts?.find((pin) => pin.kind === "agent" && pin.id === info.agentID)
    if (agentPin?.version !== target.version || agentPin.hash !== target.hash)
      return { errors: [{ path: ["parts"], message: `The run has no pin for agent version ${target.version}` }] }
    const dependencies = snapshot.dependencies ?? []
    const record = versionRecordOfAgent(info.agentID, target.version)
    if (record?.release) return restoreRelease(info, record, record.release, snapshot)
    const restored = new Map<string, Agent.Info>()
    const errors: Agent.RecoveryErrors = []
    const restore = async (agent: Agent.Info): Promise<Agent.Info> => {
      const refs = dependencies.filter((entry) => entry.parentID === agent.id)
      if (!refs.length) return agent
      const children: Agent.Info[] = []
      for (const ref of refs) {
        const key = compileKey(ref.agentID, ref.version)
        const known = restored.get(key)
        if (known) {
          children.push(known)
          continue
        }
        const found = await recoverAgent(ref, dependencies)
        if ("errors" in found) {
          errors.push(...found.errors)
          continue
        }
        const child = {
          ...agentWithCurrentName(ref.agentID, found),
          model: ref.model,
          target: { kind: "version" as const, version: ref.version, hash: ref.hash },
          children: [] as Agent.Info[],
        }
        restored.set(key, child)
        child.children.push(...((await restore(child)).children ?? []))
        children.push(child)
      }
      return { ...agent, children }
    }
    const root = await recoverAgent(info, dependencies)
    if ("errors" in root) return root
    const agent = await restore(withinLimits(root, snapshot))
    return errors.length ? { errors } : agent
  }

  /** A run of a release is rebuilt from the manifest it was accepted with. */
  async function restoreRelease(
    info: Agent.RouteFacts & { pins?: Toolbox.ToolPin[]; parts?: Run.PartPin[] },
    record: AgentStore.VersionRecord,
    release: ReleaseContract.Info,
    snapshot: Run.Snapshot,
  ): Promise<Agent.Recovery> {
    const errors = recoverPins(info.pins ?? [])
    if (errors.length) return { errors }
    const built = compileNode(release.manifest.agent, record.spec, {
      agentVersion: record.version,
      accepted: { parts: info.parts ?? [], dependencies: snapshot.dependencies ?? [] },
    })
    if ("errors" in built) return built
    const routed = await restoreRoute(built.agent, info, snapshot.route)
    if ("errors" in routed) return routed
    // Every part the run recorded must still be what it compiles from; a session's own policies only narrow.
    const compiled = routed.parts ?? []
    const missing = (info.parts ?? []).find(
      (pin) =>
        pin.kind !== "policy" &&
        !compiled.some((part) => part.id === pin.id && part.version === pin.version && part.hash === pin.hash),
    )
    if (missing) return { errors: [{ path: ["parts"], message: `The run's ${missing.kind} pin does not match` }] }
    return withinLimits(routed, snapshot)
  }

  /**
   * Applies the routing choice a run was accepted with, only while current authority still selects it: a run whose
   * user would now be routed elsewhere, or whose model was revoked, is refused and never moved.
   */
  async function restoreRoute(
    agent: Agent.Info,
    facts: Agent.RouteFacts,
    pinned: Run.Route | undefined,
  ): Promise<Agent.Recovery> {
    if (!agent.route && !pinned) return agent
    const refused = (message: string) => ({ errors: [{ path: ["route"], message }] })
    if (!agent.route || !pinned) return refused("The run's routing choice does not match its release")
    return agent.route(agent, facts).then(
      (routed) =>
        Hash.sha256(routed.routed) === Hash.sha256(pinned)
          ? routed
          : refused("The run's user is no longer routed to the choice it was accepted with"),
      (cause: unknown) => {
        if (cause instanceof Engine.ConflictError) return refused(cause.message)
        throw cause
      },
    )
  }

  /** Limits may have tightened since; they never loosen for an accepted run. */
  function withinLimits(root: Agent.Info, snapshot: Run.Snapshot): Agent.Info {
    const budget = {
      ...root.budget,
      ...(snapshot.limits.maxTokens === undefined
        ? {}
        : { maxTokens: Math.min(snapshot.limits.maxTokens, root.budget?.maxTokens ?? Infinity) }),
      ...(snapshot.limits.maxCost === undefined
        ? {}
        : { maxCost: Math.min(snapshot.limits.maxCost, root.budget?.maxCost ?? Infinity) }),
    }
    return {
      ...root,
      maxSteps: Math.min(root.maxSteps, snapshot.limits.maxSteps),
      ...(Object.keys(budget).length ? { budget } : {}),
    }
  }

  async function recoverAgent(
    info: { agentID: string; pins?: Toolbox.ToolPin[]; parts?: Run.PartPin[] },
    dependencies: readonly Run.Dependency[] = [],
  ) {
    const pins = info.pins ?? []
    const errors = recoverPins(pins)
    if (errors.length) return { errors }
    const resolved = await resolvePartPins(info)
    if ("errors" in resolved) return { errors: resolved.errors }
    const spec = resolved.spec
    const overrides = {
      items: resolved.items,
      versions: resolved.versions,
      ...(resolved.agentVersion === undefined ? {} : { agentVersion: resolved.agentVersion }),
      ...(resolved.ceiling === undefined ? {} : { ceiling: resolved.ceiling }),
      ...(resolved.guardrails === undefined ? {} : { guardrails: resolved.guardrails }),
      ...subagentOverrides(spec, dependencies),
    }
    const base = compile(spec, undefined, overrides)
    if ("errors" in base) return { errors: base.errors }
    const liveTools = [...base.agent.tools, ...(base.agent.deferred ?? [])]
    const nonToolboxErrors = recoverNonToolboxPins(pins, liveTools, spec.name)
    if (nonToolboxErrors.length) return { errors: nonToolboxErrors }
    const pinnedByToolbox = new Map<string, { version: number; operations: string[] }>()
    for (const pin of pins) {
      if (!pin.toolboxID || pin.toolboxVersion === undefined) continue
      const version = versionsOf(pin.toolboxID).find(
        (entry) => entry.version === pin.toolboxVersion && entry.status === "published",
      )
      const operationName = version
        ? operationNameForPin(version.spec, pin.toolName, pin.toolboxID, pin.toolboxVersion)
        : undefined
      if (!version || !operationName) continue
      const existing = pinnedByToolbox.get(pin.toolboxID)
      if (existing) {
        if (existing.version !== pin.toolboxVersion)
          return {
            errors: [
              {
                path: ["pins"],
                message: `Toolbox '${pin.toolboxID}' has conflicting pinned versions`,
              },
            ],
          }
        if (!existing.operations.includes(operationName)) existing.operations.push(operationName)
      } else {
        pinnedByToolbox.set(pin.toolboxID, { version: pin.toolboxVersion, operations: [operationName] })
      }
    }
    if (!pinnedByToolbox.size) return base.agent
    const liveToolNames = new Set(liveTools.map((tool) => tool.name))
    const mismatched = pins
      .map((pin, index) => ({ pin, index }))
      .filter(({ pin }) => pin.toolboxID && !liveToolNames.has(pin.toolName))
    if (mismatched.length)
      return {
        errors: mismatched.map(({ pin, index }) => ({
          path: ["pins", index, "toolName"],
          message: `Agent '${spec.name}' no longer includes pinned tool '${pin.toolName}'`,
        })),
      }
    const seen = new Set<string>()
    const tools = spec.tools.flatMap((ref): AgentSpecContract.ToolRef[] => {
      if (!("toolbox" in ref)) return [ref]
      const pinned = pinnedByToolbox.get(ref.toolbox)
      if (!pinned) return [ref]
      seen.add(ref.toolbox)
      return [
        {
          toolbox: ref.toolbox,
          version: pinned.version,
          tools: pinned.operations,
          ...(ref.discover ? { discover: true } : {}),
          ...(ref.auth ? { auth: ref.auth } : {}),
        },
      ]
    })
    for (const [toolboxID, pinned] of pinnedByToolbox) {
      if (!seen.has(toolboxID)) tools.push({ toolbox: toolboxID, version: pinned.version, tools: pinned.operations })
    }
    const result = compile({ ...spec, tools }, undefined, overrides)
    return "errors" in result ? { errors: result.errors } : result.agent
  }

  /** Checks delegation refs against the versions a run captured, not against where their labels point now. */
  function subagentOverrides(spec: AgentSpecContract.Info, dependencies: readonly Run.Dependency[]) {
    const targets = new Map(
      spec.subagents.flatMap((ref) => {
        const found = dependencies.find((entry) => entry.parentID === spec.id && entry.agentID === subagentRefID(ref))
        const record = found && versionRecordOfAgent(found.agentID, found.version)
        return record ? [[subagentRefKey(ref), { spec: record.spec, version: record.version }] as const] : []
      }),
    )
    return targets.size ? { subagentTargets: targets } : {}
  }

  /** Loads the agent, prompt, skill and ceiling policy versions a run pinned, refusing mismatched content. */
  async function resolvePartPins(info: { agentID: string; parts?: Run.PartPin[] }): Promise<
    | {
        spec: AgentSpecContract.Info
        items: Map<string, Registry.Item>
        versions: Map<string, number>
        agentVersion?: number
        ceiling?: Registry.Item
        guardrails?: string[]
      }
    | { errors: { path: (string | number)[]; message: string }[] }
  > {
    const pins = info.parts ?? []
    const pinnedItems = new Map<string, Registry.Item>()
    const versions = new Map<string, number>()
    const errors: { path: (string | number)[]; message: string }[] = []
    let spec: AgentSpecContract.Info | undefined
    let agentVersion: number | undefined
    for (const [index, pin] of pins.entries()) {
      const at = ["parts", index]
      if (pin.kind === "agent") {
        if (pin.id !== info.agentID) {
          errors.push({
            path: [...at, "id"],
            message: `Agent pin '${pin.id}' does not match the run's agent '${info.agentID}'`,
          })
          continue
        }
        if (agentVersion !== undefined) {
          if (agentVersion !== pin.version)
            errors.push({ path: [...at, "version"], message: `Agent '${pin.id}' has conflicting pinned versions` })
          continue
        }
        const record = await options.agents.version(pin.id, pin.version)
        if (!record) {
          errors.push({
            path: [...at, "version"],
            message: `Agent '${pin.id}' has no published version ${pin.version}`,
          })
          continue
        }
        if (record.hash !== pin.hash) {
          errors.push({
            path: [...at, "hash"],
            message: `Agent '${pin.id}' is incompatible: its content hash changed`,
          })
          continue
        }
        spec = record.spec
        agentVersion = record.version
        continue
      }
      const live = items.get(pin.id)
      if (live && live.kind !== pin.kind) {
        errors.push({
          path: [...at, "kind"],
          message: `Item '${live.name}' is a ${live.kind}, not a ${pin.kind}`,
        })
        continue
      }
      const existing = versions.get(pin.id)
      if (existing !== undefined) {
        if (existing !== pin.version)
          errors.push({
            path: [...at, "version"],
            message: `Registry item '${pin.id}' has conflicting pinned versions`,
          })
        continue
      }
      const record = await options.registry.version(pin.id, pin.version)
      if (!record) {
        errors.push({
          path: [...at, "version"],
          message: `Registry item '${live?.name ?? pin.id}' has no published version ${pin.version}`,
        })
        continue
      }
      if (record.hash !== pin.hash) {
        errors.push({
          path: [...at, "hash"],
          message: `Item '${live?.name ?? pin.id}' is incompatible: its content hash changed`,
        })
        continue
      }
      const item = pinnedItem(pin, record.spec, live)
      if (!item) {
        errors.push({
          path: [...at, "kind"],
          message: `Registry item '${live?.name ?? pin.id}' cannot be rebuilt as a ${pin.kind}`,
        })
        continue
      }
      pinnedItems.set(pin.id, item)
      versions.set(pin.id, record.version)
    }
    if (errors.length) return { errors }
    if (!spec) {
      spec = specs.get(info.agentID)
      if (!spec) return { errors: [{ path: ["agentID"], message: `Agent '${info.agentID}' is missing` }] }
    }
    // A pinned policy the agent itself does not list is the ceiling policy it ran under.
    const ceilingPin = pins.find(
      (pin) => pin.kind === "policy" && !spec.policies.some((ref) => AgentSpec.partID(ref) === pin.id),
    )
    const ceiling = ceilingPin ? pinnedItems.get(ceilingPin.id) : undefined
    // Guardrail pins are recorded in evaluation order, so recovery replays exactly that ordered set.
    const guardrails = [...new Set(pins.filter((pin) => pin.kind === "guardrail").map((pin) => pin.id))]
    return {
      spec,
      items: pinnedItems,
      versions,
      ...(agentVersion === undefined ? {} : { agentVersion }),
      ...(ceiling === undefined ? {} : { ceiling }),
      ...(guardrails.length ? { guardrails } : {}),
    }
  }

  /** Rebuilds a registry item from its published version snapshot. */
  function versionItem(
    kind: PartKind | "guardrail",
    id: string,
    snapshot: Record<string, unknown>,
    live: Registry.Item | undefined,
  ): Registry.Item | undefined {
    const base = {
      id,
      name: live?.name ?? id,
      category: live?.category ?? Registry.DEFAULT_CATEGORY,
      description: live?.description ?? "",
      createdAt: live?.createdAt ?? "1970-01-01T00:00:00.000Z",
      updatedAt: live?.updatedAt ?? "1970-01-01T00:00:00.000Z",
    }
    const spec =
      kind === "skill"
        ? {
            body: typeof snapshot.body === "string" ? snapshot.body : "",
            files: snapshot.files ?? [],
            ...Registry.skillTerms(snapshot),
          }
        : snapshot
    const description =
      kind === "skill" && typeof snapshot.description === "string" ? snapshot.description : base.description
    const parsed = Registry.Item.safeParse({ ...base, description, kind, spec })
    return parsed.success ? parsed.data : undefined
  }

  function pinnedItem(
    pin: Run.PartPin,
    snapshot: Record<string, unknown>,
    live: Registry.Item | undefined,
  ): Registry.Item | undefined {
    if (pin.kind === "agent") return undefined
    return versionItem(pin.kind, pin.id, snapshot, live)
  }

  function draftTarget(spec: AgentSpecContract.Info): Run.Target {
    return { kind: "draft", revision: specRevisions.get(spec.id) ?? 1, hash: Hash.agent(spec) }
  }

  function versionTarget(record: AgentStore.VersionRecord): Run.Target {
    return { kind: "version", version: record.version, hash: record.hash }
  }

  /** Stamps a compilation with the saved definition it came from, so both are always read together. */
  function identified(result: CompiledInfo, target: Run.Target): CompiledInfo {
    return { ...result, agent: { ...result.agent, target } }
  }

  /**
   * Binds each delegation ref to the version it names now, down to the last descendant, so a later label move changes
   * only later runs. Undefined when a target cannot run.
   */
  function withChildren(agent: Agent.Info, spec: AgentSpecContract.Info): Agent.Info | undefined {
    const bound = new Map<string, Agent.Info>()
    let missing = false
    const bind = (parent: Agent.Info, refs: readonly AgentSpecContract.SubagentRef[]): Agent.Info => {
      if (!refs.length) return parent
      const children: Agent.Info[] = []
      const node = { ...parent, children }
      for (const ref of refs) {
        const id = subagentRefID(ref)
        const target = resolveSubagentRef(ref)
        const key = "error" in target ? undefined : compileKey(id, target.version)
        const found = key === undefined ? undefined : compiled.get(key)
        if ("error" in target || key === undefined || !found) {
          missing = true
          continue
        }
        const known = bound.get(key)
        if (known) {
          children.push(known)
          continue
        }
        const child = { ...agentWithCurrentName(id, found.agent), children: [] as Agent.Info[] }
        bound.set(key, child)
        child.children.push(...(bind(child, target.spec.subagents).children ?? []))
        children.push(child)
      }
      return node
    }
    const result = bind(agent, spec.subagents)
    return missing ? undefined : result
  }

  /** Compiles one stored agent draft and its published versions, replacing their cached results. */
  function recompileAgent(spec: AgentSpecContract.Info) {
    pinnedCompiled.clear()
    const draftKey = compileKey(spec.id, "draft")
    compiled.delete(draftKey)
    broken.delete(draftKey)
    const result = compile(spec)
    if ("errors" in result) broken.set(draftKey, result.errors)
    else compiled.set(draftKey, identified(result, draftTarget(spec)))
    for (const record of agentVersionRecords.get(spec.id) ?? []) {
      const versionKey = compileKey(spec.id, record.version)
      compiled.delete(versionKey)
      broken.delete(versionKey)
      const versionResult = record.release
        ? compileNode(record.release.manifest.agent, record.spec, { agentVersion: record.version })
        : compile(record.spec, undefined, { agentVersion: record.version })
      if ("errors" in versionResult) broken.set(versionKey, versionResult.errors)
      else compiled.set(versionKey, identified(versionResult, versionTarget(record)))
    }
  }

  /** Recompiles everything: a rename or an item edit changes what agents see. */
  function refresh() {
    compiled.clear()
    pinnedCompiled.clear()
    broken.clear()
    specs.forEach(recompileAgent)
  }

  function refsFollowLabel(refs: readonly AgentSpecContract.PartRef[], id: string, label: string) {
    return refs.some((ref) => {
      if (AgentSpec.partID(ref) !== id) return false
      if (typeof ref === "string") return label === Registry.DEFAULT_LABEL
      return "label" in ref && ref.label === label
    })
  }

  /** Recompiles only the agents that follow one moved label, plus every agent when it is the ceiling policy. */
  function recompileLabelFollowers(id: string, label: string) {
    const followers = [...specs.values()].filter(
      (spec) =>
        (id === state.ceiling && label === Registry.DEFAULT_LABEL) ||
        refsFollowLabel(AgentSpecContract.promptRefs(spec), id, label) ||
        refsFollowLabel(spec.skills, id, label) ||
        refsFollowLabel(spec.policies, id, label),
    )
    followers.forEach(recompileAgent)
  }

  /** Recompiles agents whose parts use an item whose version content or lifecycle state changed. */
  function recompileItemConsumers(id: string) {
    const consumers = [...specs.values()].filter(
      (spec) =>
        id === state.ceiling ||
        AgentSpecContract.promptRefs(spec).some((ref) => AgentSpec.partID(ref) === id) ||
        spec.skills.some((ref) => AgentSpec.partID(ref) === id) ||
        spec.policies.some((ref) => AgentSpec.partID(ref) === id),
    )
    consumers.forEach(recompileAgent)
  }

  /** Who may run which definition of an agent, for a run being admitted and for its preview. */
  function requireRunRights(
    spec: AgentSpecContract.Info,
    person: PersonCaller | undefined,
    draft: boolean | undefined,
  ) {
    const maintainers = agentMaintainers.get(spec.id) ?? []
    if (person && !workspaces.mayRun(spec.id, person.actor))
      throw new Access.ForbiddenError("This agent belongs to another workspace")
    if (person && workspaces.enforced()) workspaces.assertWritable(workspaces.workspaceOf("agent", spec.id))
    const mayRunDraft = !!person && !person.agentKey && Access.canMaintain(maintainers, person.actor)
    if (draft && person) Access.requireAgentRead(maintainers, person.actor)
    // With nothing published, a run that names no draft would still execute the draft.
    if (!mayRunDraft && !agentVersionRecords.get(spec.id)?.length)
      throw new Access.NotPublishedError(
        `Agent '${spec.name}' has nothing published yet. Publish a version to run it: until then only its maintainers and admins can run its draft.`,
      )
  }

  /** The definition a run gets, before its input is looked at. */
  async function selectAgent(
    agentID: string | undefined,
    selector: AgentSelector | undefined,
    expectedDraftRevision: number | undefined,
  ) {
    const agent = agentID === undefined ? undefined : await resolveAgentFor(agentID, selector)
    if (!agent) return undefined
    const revision = agent.target?.kind === "draft" ? agent.target.revision : undefined
    if (expectedDraftRevision !== undefined && expectedDraftRevision !== revision)
      throw new Engine.StaleDraftError(expectedDraftRevision, revision)
    return agent
  }

  /** See `Info.agents.preview`. */
  async function previewAgent(
    id: string,
    actor: Auth.Actor,
    expectedDraftRevision: number | undefined,
    routing: RoutingPreview = {},
  ): Promise<AgentPreview.Info | undefined> {
    const spec = specs.get(id)
    if (!spec) return undefined
    requireRunRights(spec, { transport: "api", actor }, true)
    const revision = specRevisions.get(id) ?? 1
    const selected = await selectAgent(id, "draft", expectedDraftRevision)
    // Routed exactly as a run would be; a region or role asked for stands in for the person's own.
    const routeAs = async (owner: Agent.Info, inputs?: Record<string, unknown>) => {
      const table = owner.route && routingTables.get(owner.route)
      if (!table) return owner
      const facts = await factsOf({ userID: actor.id, origin: routing.origin, inputs })
      return Routing.select(
        owner,
        table,
        { ...facts, region: routing.region ?? facts.region, role: routing.role ?? facts.role },
        approvedModel,
      )
    }
    const refused: AgentPreview.Problem[] = []
    const agent =
      selected &&
      (await routeAs(selected, routing.inputs).catch((cause: unknown) => {
        if (!(cause instanceof Engine.ConflictError)) throw cause
        refused.push({ path: ["routing"], message: cause.message })
        return undefined
      }))
    const hiddenToolbox = (toolboxID: string) => {
      const head = toolboxHeads.get(toolboxID)
      return head !== undefined && !canReadHead(head, actor)
    }
    const hidden = new Set<AgentPreview.Info["hidden"][number]>()
    if (spec.tools.some((ref) => "toolbox" in ref && hiddenToolbox(ref.toolbox))) hidden.add("tools")
    if (
      (spec.knowledgeBases ?? []).some((baseID) => {
        const base = knowledgeRecords.get(baseID)
        return base !== undefined && !knowledgeCanRead(base, actor)
      })
    )
      hidden.add("knowledge")
    const finish = (preview: Omit<AgentPreview.Info, "fingerprint" | "hidden">): AgentPreview.Info => {
      const body = { ...preview, hidden: [...hidden].toSorted() }
      return { ...body, fingerprint: Hash.sha256(body) }
    }

    if (!agent) {
      if (expectedDraftRevision !== undefined && expectedDraftRevision !== revision)
        throw new Engine.StaleDraftError(expectedDraftRevision, revision)
      return finish({
        agentID: id,
        revision,
        state: "blocked",
        problems: refused.length ? refused : previewProblems(spec, hiddenToolbox),
        tools: [],
        builtins: [],
        parts: [],
        knowledge: [],
        children: [],
      })
    }

    // Read what the run would capture now, before anything below waits.
    const base = state.settings
    const model = host.engine.modelFor(agent).id
    const builtinNames = host.engine
      .toolNames(agent)
      .filter((name) => !agent.tools.some((tool) => tool.pin?.toolboxID && tool.name === name))
    const record = agent.provider === undefined ? undefined : providerRecords.get(agent.provider)
    const parts = (agent.parts ?? []).flatMap((pin): AgentPreview.Part[] => {
      const item = items.get(pin.id)
      return pin.kind === "agent" || !item
        ? []
        : [
            {
              kind: pin.kind,
              id: pin.id,
              name: item.name,
              version: pin.version,
              ...(pin.label === undefined ? {} : { label: pin.label }),
              hash: pin.hash,
              status: "available",
            },
          ]
    })

    await refreshConnections()
    const saved = await host.engine.store.savedRules()
    const describeKnowledge = (owner: Agent.Info) =>
      (owner.knowledgeBases ?? []).flatMap((baseID): AgentPreview.Knowledge[] => {
        const found = knowledgeRecords.get(baseID)
        if (!found) return []
        if (!knowledgeCanRead(found, actor)) {
          hidden.add("knowledge")
          return []
        }
        return [
          {
            id: found.id,
            name: found.name,
            updatedAt: found.updatedAt,
            status: readableKnowledge(found, actor.id) ? "available" : "denied",
          },
        ]
      })
    const approvalOf = (owner: Agent.Info, rules: Permission.Ruleset, name: string, effect: Tool.Effect) =>
      owner.noRemember?.includes(name)
        ? PermissionPolicy.evaluateAll(rules, name, [], effect)
        : PermissionPolicy.evaluateSaved(rules, saved, owner.id, name, [], actor.id, effect)
    const describeTools = async (
      owner: Agent.Info,
      ownerSpec: AgentSpecContract.Info,
      rules: Permission.Ruleset,
    ): Promise<AgentPreview.Tool[]> => {
      const authModes = authModesOf(ownerSpec)
      const offered = [
        ...owner.tools.map((tool) => ({ tool, deferred: false })),
        ...(owner.deferred ?? []).map((tool) => ({ tool, deferred: true })),
      ]
      const found: AgentPreview.Tool[] = []
      for (const { tool, deferred } of offered) {
        const pin = tool.pin
        if (!pin?.toolboxID || pin.toolboxVersion === undefined) continue
        const head = toolboxHeads.get(pin.toolboxID)
        const version = versionsOf(pin.toolboxID).find(
          (entry) => entry.version === pin.toolboxVersion && entry.status === "published",
        )
        if (!head || !version || !canReadHead(head, actor)) {
          hidden.add("tools")
          continue
        }
        const requires = await requirementsOf(version, pin.toolboxID, authModes.get(pin.toolboxID), actor)
        const effect = Tool.effectOf(tool)
        const approval = approvalOf(owner, rules, tool.name, effect)
        found.push({
          toolboxID: pin.toolboxID,
          toolboxName: head.name,
          toolboxVersion: pin.toolboxVersion,
          sourceID: pin.sourceID,
          operationID: operationIDOf(version.spec, tool),
          name: tool.name,
          definitionHash: pin.definitionHash,
          deferred,
          effect,
          ...(tool.risk === undefined ? {} : { risk: tool.risk }),
          approval,
          conditional: typeof (rules[tool.name] ?? rules["*"]) === "object",
          requires,
          status:
            approval === "deny"
              ? "denied"
              : requires.every((need) => need.state === "connected" || need.state === "set")
                ? "available"
                : "needs_setup",
        })
      }
      return found
    }

    // A child is never allowed more than the run that started it.
    const rules = PermissionPolicy.merge(base.permission, agent.permission)
    const children: AgentPreview.Child[] = []
    const seen = new Set<string>()
    const describeChildren = async (parent: Agent.Info, parentRules: Permission.Ruleset): Promise<void> => {
      for (const child of parent.children ?? []) {
        const target = child.target
        const key = `${parent.id}:${child.id}`
        if (seen.has(key) || target?.kind !== "version") continue
        seen.add(key)
        const childSpec = versionRecordOfAgent(child.id, target.version)?.spec
        if (!childSpec) continue
        const childRules = PermissionPolicy.strictest(
          parentRules,
          PermissionPolicy.merge(base.permission, child.permission),
        )
        const childModel = host.engine.modelFor(await routeAs(child)).id
        const tools = await describeTools(child, childSpec, childRules)
        children.push({
          parentID: parent.id,
          agentID: child.id,
          name: child.name,
          version: target.version,
          hash: target.hash,
          model: childModel,
          status: tools.some((tool) => tool.status === "needs_setup") ? "needs_setup" : "available",
          tools,
          knowledge: describeKnowledge(child),
        })
        await describeChildren(child, childRules)
      }
    }
    const tools = await describeTools(agent, spec, rules)
    await describeChildren(agent, rules)

    const windowTokens = record && ModelCapabilities.of(record.info, model).contextTokens
    return finish({
      agentID: id,
      revision: agent.target?.kind === "draft" ? agent.target.revision : revision,
      state: "ready",
      problems: [],
      model: {
        id: model,
        ...(record ? { provider: { id: record.info.id, name: record.info.name } } : {}),
        fallbacks: (agent.fallbacks ?? []).map((fallback) => ({
          providerID: fallback.provider,
          model: fallback.model,
          status:
            providerRecords.has(fallback.provider) && providerKeys.has(fallback.provider)
              ? ("available" as const)
              : ("needs_setup" as const),
        })),
        status: "available",
      },
      ...(agent.routed ? { route: agent.routed } : {}),
      tools,
      builtins: builtinNames.map((name) => ({
        name,
        approval: approvalOf(agent, rules, name, name === "tool_search" || name === "load_skill" ? "read" : "unsafe"),
      })),
      parts,
      knowledge: describeKnowledge(agent),
      children,
      limits: {
        maxSteps: agent.maxSteps,
        ...(agent.budget?.maxTokens === undefined ? {} : { maxTokens: agent.budget.maxTokens }),
        ...(agent.budget?.maxCost === undefined ? {} : { maxCost: agent.budget.maxCost }),
        // The configured completion limit is applied by Host's model, not by an injected model.
        ...(options.model ? {} : { completionTokens: agent.maxOutputTokens ?? base.maxTokens }),
      },
      context: {
        ...AgentPreviewEstimate.context(agent),
        ...(base.compaction
          ? {
              compactionTriggerTokens: Compaction.triggerFor(
                base.compaction.triggerTokens,
                windowTokens === undefined ? undefined : windowTokens - (agent.maxOutputTokens ?? base.maxTokens),
              ),
            }
          : {}),
        ...(windowTokens === undefined ? {} : { windowTokens }),
      },
    })
  }

  /** Why the draft cannot run, without the text of errors that may name something the person may not see. */
  function previewProblems(spec: AgentSpecContract.Info, hiddenToolbox: (toolboxID: string) => boolean) {
    const errors = draftErrors(spec.id)
    const withheld = spec.tools.map((ref) => "toolbox" in ref && hiddenToolbox(ref.toolbox))
    return errors.map((error) => {
      const [field, index] = error.path
      const secret =
        field === "tools" && (typeof index === "number" ? withheld[index] : withheld.some((entry) => entry))
      return { path: error.path, message: secret ? "A tool you may not see cannot be used" : error.message }
    })
  }

  /** What every call of a toolbox version sends besides its arguments, and whether it is there. */
  async function requirementsOf(
    version: ToolboxStore.VersionRecord,
    toolboxID: string,
    authModes: Record<string, AgentSpecContract.AuthMode> | undefined,
    actor: Auth.Actor,
  ): Promise<AgentPreview.Requirement[]> {
    const context: Toolboxes.CompileContext = {
      toolboxID,
      userID: actor.id,
      ownerID: version.ownerID,
      envFallback: version.envFallback,
      ...(authModes ? { authModes } : {}),
    }
    const connections: AgentPreview.Requirement[] = []
    for (const scheme of version.spec.auth ?? []) {
      const picked = await pickConnection(scheme, context)
      connections.push({
        kind: "connection",
        authSchemeID: scheme.id,
        mode: (authModes?.[scheme.id] ?? "shared") === "shared" ? "shared" : "per-user",
        state: "record" in picked ? connectionState(picked.record, scheme, context) : picked.state,
      })
    }
    const names = version.spec.sources.flatMap((source) =>
      source.type === "api" || source.type === "openapi" ? source.credentials.map((entry) => entry.secret) : [],
    )
    return [
      ...connections,
      ...[...new Set(names)].map((name) => ({
        kind: "secret" as const,
        name,
        state: secrets.has(version.ownerID, name, effectiveEnvFallback(version.ownerID, version.envFallback))
          ? ("set" as const)
          : ("missing" as const),
      })),
    ]
  }

  function operationIDOf(spec: Toolbox.Spec, tool: Tool.Info) {
    const source = spec.sources[0]
    if (source?.type === "mcp") return tool.remoteName ?? tool.name
    if (source?.type !== "api" && source?.type !== "openapi") return tool.name
    return source.operations.find((entry) => `${spec.prefix}_${entry.name}` === tool.name)?.name ?? tool.name
  }

  /** See `Info.admitRun`. */
  async function admitRun(caller: RunCaller, requested: RunRequest): Promise<Admission> {
    const person = "actor" in caller ? caller : undefined
    const trigger = "runAs" in caller ? caller : undefined
    const key = person?.agentKey
    if (key) {
      if (requested.sessionID !== undefined) throw new Access.ForbiddenError("Agent API keys may only start new runs")
      if (requested.agentID !== undefined && requested.agentID !== key.agentID)
        throw new Access.ForbiddenError("This API key may only start runs of its agent")
      if (requested.draft) throw new Access.ForbiddenError("Agent API keys may not run agent drafts")
    }
    // A bound caller's request is narrowed to its binding here, so no entry point can widen it.
    const bound = await integrations.constrain(caller, requested)
    const request = bound?.request ?? requested
    const { task, inputs, label, version, draft, expectedDraftRevision, sessionID, attachments } = request

    const session = sessionID === undefined ? undefined : await runs.getSession(sessionID)
    if (
      sessionID !== undefined &&
      !(
        session &&
        person &&
        Access.canManage(session.userID ?? null, person.actor) &&
        workspaces.mayRun(session.agentID, person.actor)
      )
    )
      throw new Access.SessionNotFoundError("No session with that ID")
    // A conversation transfer moves a session to another agent, and its latest run says which.
    const previous = session?.lastRunID ? await runs.get(session.lastRunID) : undefined
    const sessionAgentID = previous?.agentID ?? session?.agentID
    const agentID = key?.agentID ?? request.agentID ?? sessionAgentID ?? registry.default()?.id
    if (session && request.agentID !== undefined && request.agentID !== sessionAgentID) {
      const name = specs.get(sessionAgentID ?? session.agentID)?.name ?? session.agent
      throw new Engine.ConflictError(`Session '${session.id}' uses agent '${name}', not '${request.agentID}'`)
    }

    const spec = agentID === undefined ? undefined : specs.get(agentID)
    if (spec) requireRunRights(spec, person, draft)

    // The engine keeps these pins over anything the request names, so a different name is refused, not dropped.
    const held = session && Engine.sessionPin(session, previous)
    if (held && (version !== undefined || label !== undefined)) {
      const labels = agentLabels.get(sessionAgentID!)
      const runsVersion = held.version ?? labels?.production
      const named = version ?? labels?.[label!]
      if (named === undefined || named !== runsVersion)
        throw new Access.SelectorConflictError(
          version !== undefined ? "version" : "label",
          `This session is pinned to ${runsVersion === undefined ? "the configuration it started with" : `version ${runsVersion}`}, not ${version !== undefined ? `version ${version}` : `label '${label}'`}. Start a new session to run another one.`,
        )
    }

    const files: Input.FileInfo[] = []
    if (attachments?.length) {
      if (sessionID === undefined)
        throw new Engine.InputError("Attachments need a session workspace: upload them to a session first")
      for (const artifactID of attachments) {
        const info = await options.artifacts?.sessionInfo(sessionID, artifactID)
        if (!info) throw new Engine.InputError(`Attachment '${artifactID}' is not in this session workspace`)
        files.push({ filename: info.filename, mediaType: info.mediaType })
      }
    }

    // The same selection `engine.start` makes. The engine checks the input again against what it resolves.
    const selector: AgentSelector | undefined = held
      ? {
          ...(draft ? { draft } : held.version === undefined ? {} : { version: held.version }),
          ...(held.policyPins?.length ? { policyPins: held.policyPins } : {}),
        }
      : draft
        ? "draft"
        : version !== undefined
          ? { version }
          : label !== undefined
            ? { label }
            : undefined
    const agent = await selectAgent(agentID, selector, expectedDraftRevision)
    // The engine's own refusal lists every agent of the install.
    if (!agent && person && workspaces.enforced() && !Access.isAdmin(person.actor))
      throw new Engine.UnknownError(
        spec ? "This agent has no runnable configuration for that selection" : `Unknown agent '${agentID ?? ""}'`,
      )
    if (agent) {
      const checked = Input.validate(agent.input, {
        ...(task === undefined ? {} : { task }),
        ...(inputs === undefined ? {} : { inputs }),
        files,
      })
      if ("errors" in checked)
        throw new Engine.InputError(
          checked.errors.map((error) => `${error.path.join(".") || "input"}: ${error.message}`).join("; "),
        )
    }

    // Naming the agent that was checked makes the engine refuse if the session moves to another meanwhile. A message
    // joining a running session is left as sent.
    const startAs = previous?.status === "running" ? request.agentID : agentID
    if (bound) await integrations.assertRepeatable(bound)
    return {
      ...(agent ? { agent } : {}),
      start: {
        ...(task === undefined ? {} : { task }),
        ...(inputs === undefined ? {} : { inputs }),
        ...(startAs === undefined ? {} : { agentID: startAs }),
        ...(label === undefined ? {} : { label }),
        ...(version === undefined ? {} : { version }),
        ...(draft === undefined ? {} : { draft }),
        ...(expectedDraftRevision === undefined ? {} : { expectedDraftRevision }),
        ...(sessionID === undefined ? {} : { sessionID }),
        ...(attachments === undefined ? {} : { attachments }),
        files,
        userID: person ? person.actor.id : trigger!.runAs,
        origin: trigger
          ? { kind: trigger.transport, triggerID: trigger.triggerID }
          : key && (bound || (person!.transport !== "mcp" && person!.transport !== "a2a"))
            ? { kind: "agent_key", keyID: key.id }
            : person!.transport === "a2a" || person!.transport === "mcp"
              ? {
                  kind: person!.transport,
                  ...(person!.transport === "a2a" && key ? { keyID: key.id } : {}),
                  ...(person!.transport === "mcp" && person!.grant
                    ? { grantID: person!.grant.id, clientID: person!.grant.clientID }
                    : {}),
                  ...(person!.canAnswer === undefined ? {} : { canAnswer: person!.canAnswer }),
                  ...(person!.transport === "a2a" && person!.asksWait !== undefined
                    ? { asksWait: person!.asksWait }
                    : {}),
                }
              : { kind: person!.transport },
        ...(trigger ? { triggerID: trigger.triggerID } : {}),
        ...(trigger?.transport === "webhook" ? { tainted: true } : {}),
        ...(bound ? { request: bound.identity } : {}),
      },
    }
  }

  /**
   * Stores a changed item and recompiles, as a save does. Static checks still apply so file uploads cannot publish a
   * skill that fails them.
   */
  async function replaceItem(
    item: Registry.Item,
    actor?: Auth.Actor,
  ): Promise<{ ok: true } | { ok: false; conflict: Conflict<Registry.Item> } | { ok: false; errors: FieldError[] }> {
    const updated = { ...item, updatedAt: new Date().toISOString() }
    const checkErrors = fieldErrorsFromFindings(itemStaticChecks(updated))
    if (checkErrors.length) return { ok: false, errors: checkErrors }
    const saved = await persistItem(updated, items.get(updated.id), { author: actor?.id ?? "system" })
    return saved.ok ? { ok: true } : { ok: false, conflict: saved.conflict }
  }

  /**
   * Stores an item and publishes its immutable version through one path for body saves and file uploads/removals when
   * the content hash differs from the latest one. A publish conflict leaves the cached item at the store's latest
   * state.
   */
  async function persistItem(
    item: Registry.Item,
    previous: Registry.Item | undefined,
    meta: { changelog?: string; author?: string; publish?: boolean; expectedRevision?: number } = {},
  ): Promise<{ ok: true; item: Registry.Item } | { ok: false; conflict: Conflict<Registry.Item> }> {
    const expectedRevision = meta.expectedRevision ?? itemRevisions.get(item.id) ?? 0
    const nextItem = withItemRevision(item, previous ? expectedRevision + 1 : 1)
    let entry: Revision.Entry<Registry.Item>
    try {
      entry = previous
        ? await options.registry.update(nextItem, expectedRevision)
        : await options.registry.create(nextItem)
    } catch (cause) {
      return itemConflict(cause, item.id)
    }
    const stored = withItemRevision(entry.value, entry.revision)
    items.set(item.id, stored)
    if (!previous) await workspaces.place("registry", stored.id, workspaces.defaultID())
    itemRevisions.set(item.id, entry.revision)
    if (meta.publish === false) {
      const versions = await options.registry.versions(stored.id)
      itemHistory.set(stored.id, new Map(versions.map((record) => [record.version, record])))
      const latest = versions.at(-1)
      if (latest) itemVersions.set(stored.id, latest.version)
      else itemVersions.delete(stored.id)
    } else {
      const published = await publishCurrent(stored, {
        author: meta.author ?? "system",
        changelog: meta.changelog ?? null,
      })
      if (!published.ok) return published
    }
    refresh()
    return { ok: true, item: items.get(item.id) ?? stored }
  }

  function rememberItemVersion(record: RegistryStore.VersionRecord) {
    const history = itemHistory.get(record.itemID) ?? new Map<number, RegistryStore.VersionRecord>()
    history.set(record.version, record)
    itemHistory.set(record.itemID, history)
    itemVersions.set(record.itemID, Math.max(0, ...history.keys()))
  }

  type PublishedCurrent =
    | { ok: true; record: RegistryStore.VersionRecord; published: boolean }
    | { ok: false; conflict: Conflict<Registry.Item> }

  /**
   * Publishes the current draft when its content hash differs from the latest version, moving `latest`. With
   * `registry.autoPromote` on, `production` also moves when a version was published (or `forcePromote` is set).
   */
  async function publishCurrent(
    item: Registry.Item,
    meta: { author: string; changelog?: string | null; forcePromote?: boolean },
  ): Promise<PublishedCurrent> {
    const latest = (await options.registry.versions(item.id)).at(-1)
    let record: RegistryStore.VersionRecord
    let published = false
    if (latest && latest.hash === Hash.item(item)) {
      record = latest
    } else {
      try {
        record = await options.registry.publish(item.id, {
          author: meta.author,
          changelog: meta.changelog ?? null,
          expectedRevision: itemRevisions.get(item.id) ?? 0,
        })
        published = true
      } catch (cause) {
        return itemConflict(cause, item.id)
      }
    }
    rememberItemVersion(record)
    const current = items.get(item.id) ?? item
    const previousProduction = current.labels?.[Registry.DEFAULT_LABEL]
    let promotedProduction = false
    if (state.settings.registry.autoPromote !== false && (published || meta.forcePromote)) {
      try {
        const promoted = await options.registry.promote(item.id, Registry.DEFAULT_LABEL, record.version, {
          actor: meta.author,
        })
        items.set(item.id, promoted)
        promotedProduction = previousProduction !== record.version
      } catch (cause) {
        return itemConflict(cause, item.id)
      }
    } else {
      items.set(item.id, {
        ...current,
        labels: { ...(current.labels ?? {}), latest: record.version },
      })
    }
    if (published)
      await emitWebhook({
        event: "registry.published",
        action: "published",
        itemID: item.id,
        kind: item.kind,
        name: item.name,
        version: record.version,
        label: "latest",
        hash: record.hash,
        actor: meta.author,
      })
    if (promotedProduction) {
      const action =
        previousProduction !== undefined && record.version < previousProduction ? "rolled_back" : "promoted"
      await emitWebhook({
        event: `registry.${action}`,
        action,
        itemID: item.id,
        kind: item.kind,
        name: item.name,
        version: record.version,
        label: Registry.DEFAULT_LABEL,
        hash: record.hash,
        actor: meta.author,
        ...(previousProduction === undefined ? {} : { from: previousProduction }),
      })
    }
    return { ok: true, record, published }
  }

  async function itemConflict(cause: unknown, id: string): Promise<{ ok: false; conflict: Conflict<Registry.Item> }> {
    if (!(cause instanceof Revision.ConflictError)) throw cause
    const current = cause.current as Revision.Entry<Registry.Item> | undefined
    const currentItem = current ? withItemRevision(current.value, current.revision) : undefined
    if (current) {
      items.set(id, withItemRevision(current.value, current.revision))
      itemRevisions.set(id, current.revision)
    } else {
      items.delete(id)
      itemRevisions.delete(id)
    }
    if (!currentItem) {
      itemVersions.delete(id)
      itemHistory.delete(id)
    } else {
      const versions = await options.registry.versions(id)
      itemHistory.set(id, new Map(versions.map((record) => [record.version, record])))
      const latest = versions.at(-1)
      if (latest) itemVersions.set(id, latest.version)
      else itemVersions.delete(id)
    }
    refresh()
    return {
      ok: false,
      conflict: {
        fields: conflictFields("The registry item changed in storage; reload and retry."),
        current: currentItem,
      },
    }
  }

  function fileOf(id: string, fileID: string, source: Registry.Item | undefined = items.get(id)) {
    return source?.kind === "skill" ? source.spec.files.find((file) => file.id === fileID) : undefined
  }

  /** Copies legacy skill-scoped blobs to content-addressed keys; version 1 is the first reference checked. */
  async function migrateSkillFiles() {
    for (const item of items.values()) {
      if (item.kind !== "skill") continue
      const versions = await options.registry.versions(item.id)
      const files = [...versions.flatMap((version) => SkillFiles.fromSnapshot(version.spec)), ...item.spec.files]
      await SkillFiles.migrate(options.files, item.id, files)
    }
  }

  /** Deletes content-addressed blobs only when no current item or published version references them. */
  async function releaseUnreferencedFiles(candidates: readonly Registry.SkillFile[]) {
    if (!candidates.length) return
    const referenced = new Set<string>()
    const remember = (files: readonly Registry.SkillFile[]) =>
      files.forEach((file) => referenced.add(SkillFiles.hash(file)))
    for (const item of items.values()) {
      if (item.kind !== "skill") continue
      remember(item.spec.files)
      for (const version of await options.registry.versions(item.id)) remember(SkillFiles.fromSnapshot(version.spec))
    }
    const keys = new Set<string>()
    for (const file of candidates) {
      if (referenced.has(SkillFiles.hash(file))) continue
      for (const key of SkillFiles.keys(file)) keys.add(key)
    }
    if (keys.size) await options.files.remove([...keys])
  }

  function usageRefOf(spec: AgentSpecContract.Info, id: string): Registry.UsageRef {
    const ref = [...AgentSpecContract.promptRefs(spec), ...spec.skills, ...spec.policies].find(
      (candidate) => AgentSpec.partID(candidate) === id,
    )
    if (ref === undefined || typeof ref === "string") return { label: Registry.DEFAULT_LABEL }
    return "label" in ref ? { label: ref.label } : { version: ref.version }
  }

  /** The published version a part ref currently resolves to, or null when its label/version is missing. */
  function resolvedVersionOf(
    item: Registry.Item,
    id: string,
    ref: AgentSpecContract.PartRef | Registry.UsageRef,
  ): number | null {
    const labels = "labels" in item && item.labels ? item.labels : {}
    if (typeof ref === "string") return labels[Registry.DEFAULT_LABEL] ?? null
    if ("label" in ref) return labels[ref.label] ?? null
    return itemHistory.get(id)?.has(ref.version) ? ref.version : null
  }

  /** New agents pin bare policy refs to the version `production` points at now; explicit labels stay labels. */
  function pinNewPolicyRefs(spec: AgentSpecContract.Info): AgentSpecContract.Info {
    if (!spec.policies.some((ref) => typeof ref === "string")) return spec
    return {
      ...spec,
      policies: spec.policies.map((ref) => {
        if (typeof ref !== "string") return ref
        const result = resolvePartRef(ref, "policy")
        return result.kind === "ok" ? { policy: ref, version: result.part.version } : ref
      }),
    }
  }

  /** Builds an updated agent spec with one part ref pinned to a published version newer than its current one. */
  function withUpdatedPin(
    spec: AgentSpecContract.Info,
    itemID: string,
    version: number,
  ): { input: AgentSpecContract.Info } | { errors: FieldError[] } {
    const item = items.get(itemID)
    if (!item) return { errors: [{ path: ["itemID"], message: `Unknown item '${itemID}'` }] }
    if (!itemHistory.get(itemID)?.has(version))
      return {
        errors: [
          {
            path: ["version"],
            message: `The ${item.kind} '${item.name}' has no published version ${version}`,
          },
        ],
      }
    const refs =
      item.kind === "prompt" ? AgentSpecContract.promptRefs(spec) : item.kind === "skill" ? spec.skills : spec.policies
    const current = refs.find((ref) => AgentSpec.partID(ref) === itemID)
    const field = item.kind === "prompt" ? "prompts" : item.kind === "skill" ? "skills" : "policies"
    if (!current)
      return {
        errors: [
          {
            path: [field],
            message: `The agent '${spec.name}' does not reference ${item.kind} '${item.name}'`,
          },
        ],
      }
    const resolved = resolvedVersionOf(item, itemID, current)
    if (resolved !== null && version <= resolved)
      return {
        errors: [
          {
            path: ["version"],
            message: `The ${item.kind} '${item.name}' is already at version ${resolved}`,
          },
        ],
      }
    if (item.kind === "prompt") {
      const pin = (refs: AgentSpecContract.PromptRef[]) =>
        refs.map((ref) => (AgentSpec.partID(ref) === itemID ? { prompt: itemID as typeof spec.id, version } : ref))
      const choice = <T extends AgentSpecContract.RoutingChoice>(found: T): T => ({
        ...found,
        prompts: pin(found.prompts),
      })
      return {
        input: {
          ...spec,
          prompts: pin(spec.prompts),
          ...(spec.routing
            ? { routing: { rules: spec.routing.rules.map(choice), default: choice(spec.routing.default) } }
            : {}),
        },
      }
    }
    if (item.kind === "skill")
      return {
        input: {
          ...spec,
          skills: spec.skills.map((ref) => (AgentSpec.partID(ref) === itemID ? { skill: itemID, version } : ref)),
        },
      }
    return {
      input: {
        ...spec,
        policies: spec.policies.map((ref) => (AgentSpec.partID(ref) === itemID ? { policy: itemID, version } : ref)),
      },
    }
  }

  function usersOf(id: string) {
    return [...specs.values()].filter(
      (spec) =>
        AgentSpecContract.promptRefs(spec).some((ref) => AgentSpec.partID(ref) === id) ||
        spec.skills.some((ref) => AgentSpec.partID(ref) === id) ||
        spec.policies.some((ref) => AgentSpec.partID(ref) === id) ||
        spec.guardrails.includes(id),
    )
  }

  function switchApprovals(): ProviderSwitch.Approvals {
    return {
      platform: state.settings.providerSwitch,
      profiles: state.settings.modelProfiles,
      provider: (id) => (providerKeys.has(id) ? providerRecords.get(id)?.info : undefined),
    }
  }

  /** Only new or changed approvals are checked, like profiles. */
  function settingSwitchErrors(next: Settings.Info["providerSwitch"]): FieldError[] {
    if (!next || Hash.sha256(next) === Hash.sha256(state.settings.providerSwitch ?? null)) return []
    return ProviderSwitch.settingErrors(next, (id) => providerRecords.get(id)?.info)
  }

  /** Only new or changed profiles are checked, so a provider edit never blocks saving other settings. */
  function settingProfileErrors(profiles: Settings.Info["modelProfiles"]): FieldError[] {
    return profiles.flatMap((profile, index) => {
      const before = state.settings.modelProfiles.find((entry) => entry.id === profile.id)
      if (before && Hash.sha256(before) === Hash.sha256(profile)) return []
      return [profile, ...profile.fallbacks].flatMap((target, position) => {
        const at = ["modelProfiles", index, ...(position ? ["fallbacks", position - 1] : [])]
        const info = providerRecords.get(target.provider)?.info
        if (!info) return [{ path: [...at, "provider"], message: `Unknown model provider '${target.provider}'` }]
        if (info.models.includes(target.model)) return []
        return [
          { path: [...at, "model"], message: `Model '${target.model}' is not available in provider '${info.name}'` },
        ]
      })
    })
  }

  function approvedModel(profileID: string, models: readonly ModelChoice.Fallback[]) {
    const profile = state.settings.modelProfiles.find((entry) => entry.id === profileID)
    if (!profile) return false
    const approved = [profile, ...profile.fallbacks]
    return models.every((used) =>
      approved.some((entry) => entry.provider === used.provider && entry.model === used.model),
    )
  }

  async function factsOf(run: Agent.RouteFacts): Promise<Routing.Facts> {
    const user = run.userID === undefined ? undefined : await options.activeUser?.(run.userID)
    return { role: user?.role, region: user?.region, origin: run.origin?.kind, inputs: run.inputs }
  }

  /** Attaches a compiled table to an agent. The engine calls it once per run, before anything is stored. */
  function routedAgent<T extends Agent.Info>(agent: T, table: Routing.Table): T {
    const route = async (base: Agent.Info, run: Agent.RouteFacts) =>
      Routing.select(base, table, await factsOf(run), approvedModel)
    routingTables.set(route, table)
    return { ...agent, route }
  }

  /** An agent's spec with one choice applied: its blocks after the agent's own, and the profile's models. */
  function variantSpec(
    spec: AgentSpecContract.Info,
    choice: AgentSpecContract.RoutingChoice,
    model?: ReleaseContract.Model,
  ): AgentSpecContract.Info {
    const held = new Set(spec.prompts.map((ref) => JSON.stringify(ref)))
    return {
      ...spec,
      prompts: [...spec.prompts, ...choice.prompts.filter((ref) => !held.has(JSON.stringify(ref)))],
      ...(model?.provider
        ? { provider: model.provider, model: model.model ?? undefined, fallbacks: model.fallbacks }
        : {}),
    }
  }

  /** The models a choice's profile approves now, as a release records them. */
  function profileModel(profileID: string): ReleaseContract.Model | undefined {
    const profile = state.settings.modelProfiles.find((entry) => entry.id === profileID)
    if (!profile) return undefined
    const kind = providerRecords.get(profile.provider)?.info.kind ?? "openai"
    return { provider: profile.provider, kind, model: profile.model, fallbacks: profile.fallbacks }
  }

  /** Every routing choice of a spec with its path, rules first and the default last. */
  function choicesOf(routing: AgentSpecContract.Routing) {
    return [
      ...routing.rules.map((choice, index) => ({ choice, at: ["routing", "rules", index] as (string | number)[] })),
      { choice: routing.default, at: ["routing", "default"] as (string | number)[] },
    ]
  }

  /**
   * Compiles an agent and, when it routes, every choice it can make, so an unknown block or profile is found before
   * anything runs.
   */
  function compile(
    spec: AgentSpecContract.Info,
    candidate?: AgentSpecContract.Info,
    overrides: CompileOverrides = {},
  ): ReturnType<typeof compileOne> {
    const base = compileOne(spec, candidate, overrides)
    if ("errors" in base || !spec.routing) return base
    const errors: FieldError[] = []
    const warnings = [...base.warnings]
    const choices = choicesOf(spec.routing).map(({ choice, at }): Routing.Choice => {
      const model = choice.profile === undefined ? undefined : profileModel(choice.profile)
      const empty = { prompt: base.agent.prompt, profile: choice.profile }
      if (choice.profile !== undefined && !model) {
        errors.push({ path: [...at, "profile"], message: `Unknown model profile '${choice.profile}'` })
        return empty
      }
      const built = compileOne(variantSpec(spec, choice, model), candidate, overrides)
      if ("errors" in built) {
        errors.push(
          ...built.errors.map((error) => ({
            path:
              error.path[0] === "prompts"
                ? [...at, "prompts", Math.max(0, Number(error.path[1] ?? 0) - spec.prompts.length)]
                : [...at, "profile"],
            message: error.message,
          })),
        )
        return empty
      }
      warnings.push(...built.warnings.filter((warning) => !warnings.some((seen) => seen.message === warning.message)))
      return {
        ...(choice.profile === undefined ? {} : { profile: choice.profile }),
        prompt: built.agent.prompt,
        ...(built.agent.parts ? { parts: built.agent.parts } : {}),
        ...(model
          ? { model: { provider: built.agent.provider!, model: built.agent.model, fallbacks: built.agent.fallbacks } }
          : {}),
      }
    })
    if (errors.length) return { errors }
    const table: Routing.Table = {
      revision: Hash.sha256(spec.routing),
      rules: spec.routing.rules.map((rule, index) => ({ ...choices[index]!, id: rule.id, when: rule.when })),
      default: choices.at(-1)!,
    }
    return { ...base, warnings, agent: routedAgent(base.agent, table) }
  }

  function settingGuardrailErrors(ids: readonly string[]): FieldError[] {
    const errors: FieldError[] = []
    const seen = new Set<string>()
    ids.forEach((id, index) => {
      const item = items.get(id)
      if (!item || item.kind !== "guardrail") {
        errors.push({
          path: ["guardrails", index],
          message: item ? `'${item.name}' is a ${item.kind}, not a guardrail` : `Unknown guardrail '${id}'`,
        })
        return
      }
      if (seen.has(id))
        errors.push({ path: ["guardrails", index], message: `Guardrail '${item.name}' is listed twice` })
      seen.add(id)
    })
    return errors
  }

  /** Reads every definition again, then swaps them all in at once. */
  async function reload() {
    const [nextAgents, nextRegistry, nextConfig, providerEntries, secretEntries] = await Promise.all([
      Definitions.agents(options.agents),
      Definitions.registry(options.registry),
      options.registry.state(),
      providerStore.entries(),
      secretStore.entries(),
    ])
    const openedProviders = await Promise.all(providerEntries.map((entry) => openProvider(entry.value)))
    const openedSecrets = await Promise.all(secretEntries.map((entry) => openSecret(entry.value)))
    await refreshConnections()
    const applyKnowledge = await knowledge.prepareReload()
    const applyToolboxes = await toolboxes.prepareReload()

    const previous = state.settings
    Definitions.adopt(agentMaps, nextAgents)
    Definitions.adopt(registryMaps, nextRegistry)
    state.ceiling = nextConfig.ceiling.value
    state.ceilingRevision = nextConfig.ceiling.revision
    state.settings = nextConfig.settings.value
    state.settingsRevision = nextConfig.settings.revision
    state.preferences = nextConfig.preferences.value
    state.preferencesRevision = nextConfig.preferences.revision
    for (const map of [providerRecords, providerRevisions, providerKeys, providerKeyErrors]) map.clear()
    providerEntries.forEach((entry, index) => setProvider(entry, openedProviders[index]!))
    providerWrites++
    for (const map of [secretPlaintexts, secretErrors, secretMetadata, secretRevisions, secretCreated]) map.clear()
    secretCiphertexts.clear()
    secretEntries.forEach((entry, index) => setSecret(entry, openedSecrets[index]!))
    secretWrites++
    applyKnowledge()
    applyToolboxes()
    if (mcpSettingsChanged(previous, state.settings)) await reconnectToolboxMcp()
    refresh()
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
      !sameList(before.egress.approvedInternalHosts, after.egress.approvedInternalHosts)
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

/** One static-check finding before it is turned into a `Registry.Check` or field error. */
interface StaticFinding {
  level: "error" | "warning"
  path: FieldError["path"]
  message: string
}

function toRegistryCheck(finding: StaticFinding): Registry.Check {
  return {
    level: finding.level,
    path: finding.path.map(String).join("."),
    message: finding.message,
  }
}

function fieldErrorsFromFindings(findings: StaticFinding[]): FieldError[] {
  return findings
    .filter((finding) => finding.level === "error")
    .map((finding) => ({ path: finding.path, message: finding.message }))
}

const ACTION_RANK: Record<Permission.Action, number> = { allow: 0, ask: 1, deny: 2 }

/**
 * A policy stays within the ceiling when none of its tool rules is looser than the ceiling's rule for the same tool
 * (stricter policies are fine).
 */
function policyWithinCeiling(policy: Permission.Ruleset, ceilingRules: Permission.Ruleset): boolean {
  const normalized = AgentSpec.normalizeRules(policy)
  const floor = AgentSpec.normalizeRules(ceilingRules)
  const keys = new Set([...Object.keys(normalized), ...Object.keys(floor)])
  for (const key of keys) {
    const policyRule = normalized[key] ?? normalized["*"] ?? "ask"
    const ceilingRule = floor[key] ?? floor["*"] ?? "ask"
    if (ruleLooserThan(policyRule, ceilingRule)) return false
  }
  return true
}

function ruleLooserThan(policyRule: Permission.Ruleset[string], ceilingRule: Permission.Ruleset[string]): boolean {
  const patterns = new Set<string>(["*"])
  if (typeof policyRule === "object") Object.keys(policyRule).forEach((pattern) => patterns.add(pattern))
  if (typeof ceilingRule === "object") Object.keys(ceilingRule).forEach((pattern) => patterns.add(pattern))
  for (const pattern of patterns) {
    const resource = pattern === "*" ? undefined : pattern
    const policyAction = PermissionPolicy.evaluate({ tool: policyRule }, "tool", resource)
    const ceilingAction = PermissionPolicy.evaluate({ tool: ceilingRule }, "tool", resource)
    if (ACTION_RANK[policyAction] < ACTION_RANK[ceilingAction]) return true
  }
  return false
}

function sameList(a: readonly string[], b: readonly string[]) {
  const left = new Set(a)
  const right = new Set(b)
  return left.size === right.size && [...left].every((name) => right.has(name))
}

/** Identifies a dataset's content; a case without one has the empty dataset's. */
function datasetHash(dataset: AgentTest.Dataset | undefined) {
  return Hash.sha256(AgentTest.Dataset.parse(dataset ?? {}))
}

function redactValue(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === "string") return redactText(value, secrets)
  if (Array.isArray(value)) return value.map((item) => redactValue(item, secrets))
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, redactValue(item, secrets)]),
    )
  return value
}

function webhookSecretName(target: Webhook.Target) {
  return target.secretRef ?? target.secret ?? target.secretName ?? target.signingSecretRef ?? target.signingSecret
}
