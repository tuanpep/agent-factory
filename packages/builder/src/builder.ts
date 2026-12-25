export * as Builder from "./builder"

import { AsyncLocalStorage } from "node:async_hooks"
import { isIP } from "node:net"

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
import type { Manifest } from "@xone/contracts/manifest"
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
import { Egress } from "@xone/tools/egress"
import { HttpOperation } from "@xone/tools/http-operation"
import { HttpRequest } from "@xone/tools/http-request"
import { Native } from "@xone/tools/native"

import { Access } from "./access"
import { AgentTestAssertions } from "./agent-test-assertions"
import { AgentTestIsolation } from "./agent-test-isolation"
import { AgentTestStore } from "./agent-test-store"
import { AgentStore } from "./agent-store"
import { AgentPreviewEstimate } from "./agent-preview"
import type { Artifacts } from "./artifacts"
import { AuditReport } from "./audit"
import { ConnectionStore } from "./connection-store"
import { AuditStore } from "./audit-store"
import { Extract } from "./extract"
import { FileStore } from "./file-store"
import { SkillFiles } from "./file-store/skill-files"
import { Hash } from "./hash"
import { Latest } from "./latest"
import { KnowledgeFiles } from "./knowledge-files"
import { KnowledgeIndex } from "./knowledge-index"
import { KnowledgeStore } from "./knowledge-store"
import { ManifestExport } from "./manifest-export"
import { ManifestImport } from "./manifest-import"
import { MarketplaceCatalog } from "./marketplace"
import { McpServers } from "./mcp-servers"
import { OAuth } from "./oauth"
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
import { Sampling } from "./sampling"
import { Revision } from "./revision"
import { ScoreStore } from "./score-store"
import { Scoring } from "./scoring"
import { SecretBox } from "./secret-box"
import { SecretStore } from "./secret-store"
import { Secrets } from "./secrets"
import { ToolboxChanges } from "./toolbox-changes"
import { ToolboxChecks } from "./toolbox-checks"
import { ToolboxOpenApi } from "./toolbox-openapi"
import { ToolboxSemver } from "./toolbox-semver"
import { ToolboxStore } from "./toolbox-store"
import { TriggerSignature } from "./trigger-signature"
import { Webhooks } from "./webhooks"
import { Integrations } from "./integrations"
import { TriggerStore } from "./trigger-store"
import { Tokens } from "./trigger-store/tokens"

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
  | { transport: "chat" | "api" | "mcp"; actor: Auth.Actor; agentKey?: { id: string; agentID: string } }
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
    list(): (AgentSpecContract.Detail & { warnings?: FieldError[] })[]
    create(input: AgentSpecContract.Input, actor?: Auth.Actor): Promise<Saved>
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
    list(agentID: string): Promise<Trigger.Info[]>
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
    list(agentID: string): Promise<Integration.Binding[]>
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
    start(caller: RunCaller, request: RunRequest): Promise<Integrations.Started>
    project(run: Run.Info, binding: Integration.Binding): Promise<Run.Info>
    /** Undefined when this caller has no run under that request ID. */
    status(caller: Integration.Caller, requestID: string): Promise<Integration.Status | undefined>
  }
  agentKeys: {
    list(agentID: string): Promise<Trigger.Key[]>
    create(
      agentID: string,
      input: Trigger.KeyCreateInput,
      actor: Auth.Actor,
    ): Promise<{ key: string; info: Trigger.Key } | { errors: Trigger.FieldError[] }>
    /** Undefined when there is no such key on that agent. */
    revoke(agentID: string, keyID: string, actor: Auth.Actor): Promise<Trigger.Key | undefined>
    /** Resolves a live, unexpired key's plaintext token to its agent and run-as user. */
    authenticate(token: string): Promise<{ keyID: string; agentID: string; userID: string } | undefined>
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
  /** Parts agents reuse: policies, guardrails, skills and prompt blocks. */
  registry: {
    list(query?: Registry.ListQuery): Registry.Summary[]
    get(id: string): Registry.Item | undefined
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
    categories(): Registry.CategoryCount[]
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
    get(): Promise<Preferences.Detail>
    update(input: {
      pinnedAgentIDs?: string[]
      revision?: number
    }): Promise<Preferences.Detail | { conflict: Conflict<Preferences.Detail> }>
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
    /** Records the owner's thumbs-up/down feedback on a finished run as a user score. Undefined when missing. */
    feedback(runID: string, input: Score.FeedbackInput): Promise<Score.Info | undefined>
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
  catalogTools(query?: Catalog.Query): Catalog.Tool[]
  catalogCategories(): Catalog.CategoryCount[]
  /** Closes live MCP connections and stores. */
  close(): Promise<void>
}

export async function create(config: Config.Resolved, options: Options): Promise<Info> {
  const auditStore = options.audit ?? AuditStore.memory()
  const recordConfig = (
    type: Audit.ConfigType,
    actor: string | null,
    target: string,
    version: number | null,
    hash: string | null,
  ) => auditStore.appendConfig({ type, actor, target, version, hash })
  const agentEntries = await options.agents.entries()
  const specs = new Map(agentEntries.map((entry) => [entry.value.id, entry.value]))
  const specRevisions = new Map(agentEntries.map((entry) => [entry.value.id, entry.revision]))
  const itemEntries = await options.registry.entries()
  const withItemRevision = (item: Registry.Item, revision: number): Registry.Item =>
    ({ ...item, revision }) as Registry.Item
  const items = new Map(itemEntries.map((entry) => [entry.value.id, withItemRevision(entry.value, entry.revision)]))
  const itemRevisions = new Map(itemEntries.map((entry) => [entry.value.id, entry.revision]))
  const agentMaintainers = new Map<string, string[]>()
  const itemMaintainers = new Map<string, string[]>()
  await Promise.all(
    itemEntries.map(async (entry) => {
      itemMaintainers.set(entry.value.id, await options.registry.maintainers(entry.value.id))
    }),
  )
  const agentVersionRecords = new Map<string, AgentStore.VersionRecord[]>()
  const agentLabels = new Map<string, Record<string, number>>()
  const agentRouting = new Map<string, Record<string, number>>()
  const routingRandom = options.random ?? Math.random
  await Promise.all(
    agentEntries.map(async (entry) => {
      const id = entry.value.id
      const [versions, labels, maintainers, routing] = await Promise.all([
        options.agents.versions(id),
        options.agents.labels(id),
        options.agents.maintainers(id),
        options.agents.routing(id),
      ])
      agentVersionRecords.set(id, versions)
      agentLabels.set(id, labels)
      agentMaintainers.set(id, maintainers)
      agentRouting.set(id, routing)
    }),
  )
  const registryChanges = new Map<string, RegistryStore.ChangeRequestRecord>()
  for (const change of await options.registry.changeRequests()) registryChanges.set(change.id, change)
  const agentChanges = new Map<string, AgentStore.ChangeRequestRecord>()
  for (const change of await options.agents.changeRequests()) agentChanges.set(change.id, change)
  const itemHistory = new Map(
    (
      await Promise.all(
        itemEntries.map(async (entry) => {
          const versions = await options.registry.versions(entry.value.id)
          return [entry.value.id, new Map(versions.map((record) => [record.version, record]))] as const
        }),
      )
    ).filter((entry): entry is readonly [string, Map<number, RegistryStore.VersionRecord>] => entry !== undefined),
  )
  const itemVersions = new Map(
    [...itemHistory].flatMap(([id, versions]) => {
      const latest = Math.max(0, ...versions.keys())
      return latest > 0 ? [[id, latest] as const] : []
    }),
  )
  /** Keys `${itemID}:${version}` for published versions marked deprecated (when the store carries that flag). */
  const deprecatedVersions = new Map<string, true>()
  await Promise.all(
    itemEntries.map(async (entry) => {
      for (const version of await options.registry.versions(entry.value.id)) {
        const record = version as { deprecated?: boolean; deprecatedAt?: string | null }
        if (record.deprecated || record.deprecatedAt)
          deprecatedVersions.set(`${entry.value.id}:${version.version}`, true)
      }
    }),
  )
  /** Promotion gates keyed by `${itemID}\0${label}`. Missing means `{ requireTests: false }`. */
  const labelGates = new Map<string, Registry.LabelGate>()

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
  const toolboxStore = options.toolboxes ?? ToolboxStore.memory()
  const toolboxState = await toolboxStore.load()
  const toolboxHeads = new Map(toolboxState.heads.map((head) => [head.id, head]))
  const toolboxMaintainers = new Map<string, string[]>()
  for (const record of toolboxState.maintainers ?? []) {
    const list = toolboxMaintainers.get(record.toolboxID) ?? []
    list.push(record.userID)
    toolboxMaintainers.set(record.toolboxID, list)
  }
  const toolboxVersions = new Map<string, ToolboxStore.VersionRecord[]>()
  const toolboxSnapshots = new Map<string, ToolboxStore.SnapshotRecord[]>()
  const toolboxTests = [...toolboxState.tests]
  const toolboxReviews = new Map<string, ToolboxReview.Record[]>()
  for (const review of toolboxState.reviews ?? []) {
    const list = toolboxReviews.get(review.toolboxID) ?? []
    list.push(review)
    toolboxReviews.set(review.toolboxID, list)
  }
  const toolboxChangeRequests = new Map<string, ToolboxStore.ChangeRequestRecord>()
  for (const change of toolboxState.changeRequests ?? []) toolboxChangeRequests.set(change.id, change)
  const confirmationTtlMs = options.confirmationTtlMs ?? 5 * 60_000
  const confirmations = new Map<string, { binding: string; expiresAt: number }>()
  const lifecycleAudit: AuditReport.LifecycleEntry[] = []
  const snapshotKey = (id: string, version: number) => `${id}:${version}`
  for (const version of toolboxState.versions) {
    const list = toolboxVersions.get(version.id) ?? []
    list.push(version)
    list.sort((a, b) => a.version - b.version)
    toolboxVersions.set(version.id, list)
  }
  for (const snapshot of toolboxState.snapshots) {
    const key = snapshotKey(snapshot.toolboxID, snapshot.version)
    toolboxSnapshots.set(key, [...(toolboxSnapshots.get(key) ?? []), snapshot])
  }
  const isAdminOwner = options.isAdminOwner ?? (() => true)
  const effectiveEnvFallback = (ownerID: string | null, envFallback: boolean) =>
    Secrets.envFallbackAllowed(ownerID, envFallback, isAdminOwner)
  const authorizeRunAs =
    options.authorizeRunAs ??
    (async (actorID: string, runAs: string) =>
      actorID === runAs ? undefined : "runAs must be yourself, a user who granted you run-as, or a service account")
  const triggerRunAsError = (trigger: Trigger.Info) =>
    trigger.runAsBy === undefined
      ? Promise.resolve("Trigger has no recorded run-as authority; save it again")
      : authorizeRunAs(trigger.runAsBy, trigger.runAs)
  const sessionScoped = new AsyncLocalStorage<{ runID: string }>()
  const connectionStore = options.connections ?? options.connectionStore ?? ConnectionStore.memory()
  const connectionRecords = new Map<string, ConnectionStore.Record>()
  const connectionRevisions = new Map<string, number>()
  const connectionTokens = new Map<string, string>()
  const oauthPending = new Map<string, PendingOAuth>()
  const refreshInFlight = new Map<string, Promise<string>>()
  const oauthPendingTtlMs = options.oauthPendingTtlMs ?? 10 * 60_000
  const oauthRefreshSkewMs = options.oauthRefreshSkewMs ?? 60_000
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
  const secretStore = options.secretStore ?? SecretStore.memory()
  // Every write goes through this: the API, the agent's memory tool and background extraction.
  const memoryStore = MemoryPolicy.guarded(options.memoryStore ?? MemoryStore.memory(), {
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
  const knowledgeStore = options.knowledgeStore ?? KnowledgeStore.memory()
  const knowledgeRecords = new Map<string, Knowledge.Info>()
  for (const base of await knowledgeStore.listBases()) knowledgeRecords.set(base.id, base)
  const readableKnowledge = Access.canRetrieveKnowledge
  const knowledgeCanRead = (base: Knowledge.Info, actor?: Auth.Actor) => !actor || Access.canReadKnowledge(base, actor)
  const requireKnowledgeManage = (base: Knowledge.Info, actor: Auth.Actor) => {
    if (!Access.canManage(base.ownerID, actor))
      throw new Access.ForbiddenError("Only the knowledge base owner or an admin may change it")
  }
  async function ingestKnowledgeDocument(
    base: Knowledge.Info,
    input: { name: string; contentType: string; bytes: Uint8Array<ArrayBuffer>; extractAs?: string },
  ): Promise<SavedKnowledgeDocument> {
    if (input.bytes.byteLength > Knowledge.MAX_DOCUMENT_BYTES)
      return {
        errors: [{ path: ["file"], message: `The document is larger than ${Knowledge.MAX_DOCUMENT_BYTES} bytes` }],
      }
    const documents = await knowledgeStore.listDocuments(base.id)
    if (documents.some((document) => document.name.toLowerCase() === input.name.toLowerCase()))
      return {
        errors: [{ path: ["name"], message: `The knowledge base already has a document named '${input.name}'` }],
      }
    const extracted = await Extract.text(input.bytes, input.extractAs ?? input.name).catch(
      (cause: unknown) => cause as Error,
    )
    if (extracted instanceof Error) return { errors: [{ path: ["file"], message: extracted.message }] }
    const chunks = KnowledgeIndex.chunk(extracted)
    const embedder = configuredEmbedder()
    const embedding = embedder
      ? await embedPassages(embedder, chunks).catch((cause: unknown) => cause as Error)
      : undefined
    if (embedding instanceof Error)
      return {
        errors: [{ path: ["file"], message: `Could not embed the document: ${embedding.message}` }],
      }
    const document: Knowledge.Document = {
      id: Id.create("knowledgeDocument"),
      knowledgeBaseID: base.id,
      name: input.name,
      contentType: input.contentType,
      sizeBytes: input.bytes.byteLength,
      chars: extracted.length,
      chunks: chunks.length,
      uploadedAt: new Date().toISOString(),
      revision: KnowledgeIndex.revision(input.bytes),
    }
    await KnowledgeFiles.put(options.files, document, input.bytes, extracted)
    try {
      await knowledgeStore.addDocument(document, chunks, embedding)
    } catch (cause) {
      await options.files.remove(KnowledgeFiles.keys(document))
      throw cause
    }
    const updated = await knowledgeStore.getBase(base.id)
    if (updated) knowledgeRecords.set(base.id, updated)
    return { document }
  }
  const knowledgeToolStore: NonNullable<Native.Options["knowledge"]> = {
    async list({ baseIDs, userID }) {
      return baseIDs.flatMap((id) => {
        const base = knowledgeRecords.get(id)
        return base && readableKnowledge(base, userID)
          ? [{ id: base.id, name: base.name, description: base.description }]
          : []
      })
    },
    async search({ baseIDs, userID, query, limit }) {
      const allowed = baseIDs.filter((id) => {
        const base = knowledgeRecords.get(id)
        return base !== undefined && readableKnowledge(base, userID)
      })
      if (!allowed.length) return []
      return searchKnowledge(allowed, query, limit)
    },
    async read({ baseIDs, userID, documentID }) {
      const document = await knowledgeStore.getDocument(documentID)
      if (!document || !baseIDs.includes(document.knowledgeBaseID)) return undefined
      const base = knowledgeRecords.get(document.knowledgeBaseID)
      if (!base || !readableKnowledge(base, userID)) return undefined
      return { document, knowledgeBaseName: base.name, chunks: await knowledgeStore.documentChunks(documentID) }
    },
  }
  const secretBox = options.secretKeyring ? await SecretBox.create(options.secretKeyring) : undefined
  const providerStore = options.providers ?? ProviderStore.memory()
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
    try {
      return { key: await secretBox.open(id, "API_KEY", record.sealed, "provider-key") }
    } catch (cause) {
      return { error: `The API key for model provider '${name}' could not be decrypted: ${message(cause)}` }
    }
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
  const embedders = new Map<string, Model.Embedder>()
  const configuredEmbedder = (): Model.Embedder | undefined => {
    if (options.embedder) return options.embedder
    const setting = state.settings.knowledge.embedding
    if (!setting) return undefined
    const record = providerRecords.get(setting.provider)
    const apiKey = providerKeys.get(setting.provider)
    if (!record || apiKey === undefined) return undefined
    const key = JSON.stringify([setting.provider, setting.model, record.info.baseUrl ?? null, apiKey])
    const cached = embedders.get(key)
    if (cached) return cached
    const adapter = OpenAIModel.createEmbedder({
      apiKey,
      ...(record.info.baseUrl === undefined ? {} : { baseURL: record.info.baseUrl }),
      model: setting.model,
    })
    const built: Model.Embedder = {
      id: `${setting.provider}/${setting.model}`,
      embed: async (texts) => {
        const current = await currentProvider(setting.provider)
        if (current.apiKey !== apiKey || current.baseURL !== record.info.baseUrl)
          throw new Error("The embedding provider changed; try again")
        return adapter.embed(texts)
      },
    }
    embedders.set(key, built)
    return built
  }
  const embedPassages = async (
    embedder: Model.Embedder,
    texts: readonly string[],
  ): Promise<KnowledgeStore.ChunkEmbedding> => {
    const vectors = await embedder.embed(texts)
    if (vectors.length !== texts.length || vectors.some((vector) => !vector.length))
      throw new Error(`The embedding model returned ${vectors.length} vectors for ${texts.length} passages`)
    return { model: embedder.id, vectors }
  }
  const embedQuery = async (embedder: Model.Embedder, query: string): Promise<number[] | undefined> => {
    const vector = await embedder
      .embed([query])
      .then((vectors) => vectors[0])
      .catch(() => undefined)
    return vector?.length ? vector : undefined
  }
  const searchKnowledge = async (
    baseIDs: readonly string[],
    query: string,
    limit: number,
    mode: Knowledge.SearchMode = "hybrid",
  ): Promise<Knowledge.Hit[]> => {
    if (!baseIDs.length) return []
    if (mode === "hybrid") {
      const embedder = configuredEmbedder()
      if (embedder) {
        const vector = await embedQuery(embedder, query)
        if (vector)
          return knowledgeStore.search({
            baseIDs,
            query,
            limit,
            queryVector: vector,
            embeddingModel: embedder.id,
          })
      }
    }
    return knowledgeStore.search({ baseIDs, query, limit })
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
    try {
      return { value: await secretBox.open(record.ownerID, record.name, record.sealed, "user-secret") }
    } catch (cause) {
      return { error: message(cause) }
    }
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
  async function refreshConnections() {
    await refreshSecrets()
    const entries = await connectionStore.entries()
    const records = new Map<string, ConnectionStore.Record>()
    const revisions = new Map<string, number>()
    const tokens = new Map<string, string>()
    for (const entry of entries) {
      const record = entry.value
      records.set(record.id, record)
      revisions.set(record.id, entry.revision)
      if (!record.sealed.accessToken || !secretBox) continue
      try {
        tokens.set(record.id, await ConnectionStore.open(secretBox, record, "accessToken", record.sealed.accessToken))
      } catch {
        // An undecryptable token cannot be resolved or redacted; resolution reports the error when it is used.
      }
    }
    connectionRecords.clear()
    connectionRevisions.clear()
    connectionTokens.clear()
    for (const [id, record] of records) connectionRecords.set(id, record)
    for (const [id, revision] of revisions) connectionRevisions.set(id, revision)
    for (const [id, token] of tokens) connectionTokens.set(id, token)
  }
  const unwatchConnections = watchConnectionWrites(connectionStore, refreshConnections)
  await refreshConnections()
  const envResolver = options.secrets ?? Secrets.fromEnv(options.env ?? {}, secretNames)
  const secrets = Secrets.scoped(envResolver, {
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
  })
  const redactionValues = () =>
    [
      ...new Set([
        ...secrets.values(),
        ...providerKeys.values(),
        ...guardrailSecrets.values(),
        ...webhookSecrets.values(),
      ]),
    ]
      .filter((value) => value.length > 0)
      .toSorted((a, b) => b.length - a.length)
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
            headers: Webhooks.headers(target, secret, fact.event, rawBody, timestamp),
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
  )
  await reconnectToolboxMcp()
  const compiled = new Map<string, CompiledInfo>()
  const pinnedCompiled = new Map<string, CompiledInfo | null>()
  /** What each compiled `route` selects from, so a preview can ask it about another region or role. */
  const routingTables = new WeakMap<NonNullable<Agent.Info["route"]>, Routing.Table>()
  const broken = new Map<string, FieldError[]>()
  const compileKey = (id: string, version: number | "draft") => `${id}:${version}`
  // Writes run one at a time, so a name check and its insert cannot interleave with another's.
  let writing: Promise<unknown> = Promise.resolve()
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
  const runSecrets = new Map<string, string[]>()
  const runs: Store.Store = {
    ...options.runs,
    create: async (input) => {
      const values = await secretValuesForPins(input.pins, input.userID ?? null)
      runSecrets.set(input.id, values)
      return options.runs.create(Redact.value(input, values) as Store.CreateInput)
    },
    continueSession: async (input, previousRunID, title) => {
      const values = await secretValuesForPins(input.pins, input.userID ?? null)
      runSecrets.set(input.id, values)
      return options.runs.continueSession(
        Redact.value(input, values) as Parameters<Store.Store["continueSession"]>[0],
        previousRunID,
        title === undefined ? undefined : Redact.text(title, values),
      )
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
    checkpoint: async (runID, snapshot, owner) => {
      const values = await runSecretValues(runID)
      const safe = Redact.value(snapshot, values) as Parameters<Store.Store["checkpoint"]>[1]
      return options.runs.checkpoint(runID, safe, owner)
    },
    createSession: (input) => {
      const values = redactionValues()
      return options.runs.createSession(Redact.value(input, values) as Parameters<Store.Store["createSession"]>[0])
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
      if (run.snapshot?.target.kind === "draft" && user.role !== "admin" && !maintainers.includes(run.userID))
        return "The user of this run may no longer run this agent's draft."
    }
    // Only the run's user or an admin may answer for it.
    if (options.activeUser && approvedBy !== undefined && approvedBy !== run.userID) {
      if ((await options.activeUser(approvedBy))?.role !== "admin")
        return "The person who approved this call may no longer approve it."
    }
    if (run.origin?.kind === "agent_key") {
      const key = await triggerStore.getKey(run.origin.keyID)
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
        maxTokens: (input.agent as ReleasedAgent).release?.maxTokens ?? state.settings.maxTokens,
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
            providerID: fallback.provider,
            model: fallback.model,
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
          providerID: agent.provider,
          model,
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
    const agentVersion = agentVersionFor(run)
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
        const response = await model.generate({ messages: prompt }).catch((cause: unknown) => {
          console.error(`Judge scorer '${scorer.id}' failed for run ${runID}:`, cause)
          return undefined
        })
        if (!response) continue
        judgeSpend = { ...judgeSpend, cost: judgeSpend.cost + (response.usage?.cost ?? 0) }
        const verdict = Scoring.parseVerdict(response.message.content ?? "")
        outcome = verdict ?? { value: 0, reason: "Judge returned an unreadable verdict" }
      } else if (check.type === "output_valid") {
        outcome = Scoring.outputValid(run)
      } else {
        outcome = Scoring.evaluateAssertion(check, run, events)
      }
      const score = Score.Info.parse({
        id: Id.create("score"),
        runID,
        agentID: run.agentID,
        agentVersion,
        scorerID: scorer.id,
        value: outcome.value,
        reason: Scoring.redactReason(outcome.reason, secrets),
        source: "scorer",
        createdAt: new Date().toISOString(),
      })
      await recordScore(score)
    }
  }

  const sampling = Sampling.create({
    store: scoreStore,
    runs: options.runs,
    policies: () => state.settings.scoring.sampling ?? [],
    spec: async (run) =>
      (await options.agents.version(run.agentID, agentVersionFor(run)))?.spec ?? specs.get(run.agentID),
    version: agentVersionFor,
    judge: (spec, policy) => {
      const provider = policy.provider ?? spec?.provider
      // A named provider that cannot be used must not silently become another one.
      const record = provider === undefined || !providerKeys.has(provider) ? undefined : providerRecords.get(provider)
      const name =
        (policy.check.type === "judge" ? policy.check.model : undefined) ??
        (policy.provider === undefined ? spec?.model : undefined) ??
        record?.info.models[0]
      if (!provider || !record || !name) return undefined
      const price = record.info.pricing?.[name]
      // Only the provider and model, so no fallback with another price can answer.
      return { model: host.modelFor({ provider }, name), ...(price ? { price } : {}) }
    },
    secrets: runSecretValues,
    ...(options.activeUser
      ? { active: async (userID: string) => (await options.activeUser?.(userID)) !== undefined }
      : {}),
  })

  const usageReport = async (query?: Usage.Query, actor?: Auth.Actor): Promise<Usage.Report> => {
    const parsed = Usage.Query.parse(query ?? {})
    const { groupBy } = parsed
    const all = actor && !Access.isAdmin(actor) ? await runs.listByUser(actor.id) : await runs.list(10_000)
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

  const baseCreateSession = host.engine.createSession
  host.engine.createSession = async (input = {}, userID) => {
    const route = pickSessionRoute(input)
    if (!route) return baseCreateSession(input, userID)
    const created = await baseCreateSession({ ...input, version: route.version }, userID)
    await options.agents.recordSessionLabel(created.id, route.label)
    return { ...created, label: route.label }
  }

  return {
    ...host,
    scores: {
      listByAgent: (agentID) => scoreStore.listByAgent(agentID),
      listByRun: (runID) => scoreStore.listByRun(runID),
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
      list: async (agentID) => (specs.has(agentID) ? agentTestStore.listCases(agentID) : undefined),
      get: (agentID, caseID) => agentTestStore.getCase(agentID, caseID),
      create: (agentID, input) =>
        serialize(async () => {
          if (!specs.has(agentID)) return undefined
          const parsed = AgentTest.CaseInput.safeParse(input)
          if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
          const referenceErrors = agentTestReferenceErrors(parsed.data.assertions)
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
          const referenceErrors = agentTestReferenceErrors(parsed.data.assertions)
          if (referenceErrors.length) return { errors: referenceErrors }
          // An update replaces the case, so a script, dataset or approval script left out is removed.
          const { script, dataset, approvals, ...kept } = existing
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
    knowledge: {
      list: async (actor) => (await knowledgeStore.listBases()).filter((base) => knowledgeCanRead(base, actor)),
      get: async (id, actor) => {
        const base = await knowledgeStore.getBase(id)
        return base && knowledgeCanRead(base, actor) ? base : undefined
      },
      create: (input, actor) =>
        serialize(async () => {
          const parsed = Knowledge.Input.safeParse(input)
          if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
          const data = parsed.data
          if ([...knowledgeRecords.values()].some((base) => base.name.toLowerCase() === data.name.toLowerCase()))
            return { errors: [{ path: ["name"], message: `A knowledge base named '${data.name}' already exists` }] }
          const now = new Date().toISOString()
          const base: Knowledge.Info = {
            id: Id.create("knowledgeBase"),
            name: data.name,
            description: data.description,
            visibility: data.visibility,
            ownerID: actor.id,
            documentCount: 0,
            createdAt: now,
            updatedAt: now,
          }
          const saved = await knowledgeStore.createBase(base)
          knowledgeRecords.set(saved.id, saved)
          refresh()
          return { base: structuredClone(saved) }
        }),
      update: (id, input, actor) =>
        serialize(async () => {
          const current = await knowledgeStore.getBase(id)
          if (!current) return undefined
          requireKnowledgeManage(current, actor)
          const parsed = Knowledge.Input.safeParse(input)
          if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
          const data = parsed.data
          if (
            [...knowledgeRecords.values()].some(
              (base) => base.id !== id && base.name.toLowerCase() === data.name.toLowerCase(),
            )
          )
            return { errors: [{ path: ["name"], message: `A knowledge base named '${data.name}' already exists` }] }
          const saved = await knowledgeStore.updateBase({
            ...current,
            name: data.name,
            description: data.description,
            visibility: data.visibility,
            updatedAt: new Date().toISOString(),
          })
          knowledgeRecords.set(saved.id, saved)
          refresh()
          return { base: structuredClone(saved) }
        }),
      remove: (id, actor) =>
        serialize(async () => {
          const base = await knowledgeStore.getBase(id)
          if (!base) return false
          requireKnowledgeManage(base, actor)
          const users = [
            ...new Set([
              ...[...specs.values()].filter((spec) => (spec.knowledgeBases ?? []).includes(id)),
              ...releaseUsersOf(id),
            ]),
          ]
          if (users.length) return inUse(["id"], "Used by", users)
          const documents = await knowledgeStore.listDocuments(id)
          await knowledgeStore.removeBase(id)
          await options.files.remove(documents.flatMap((document) => KnowledgeFiles.keys(document)))
          knowledgeRecords.delete(id)
          refresh()
          return true
        }),
      documents: async (id, actor) => {
        const base = await knowledgeStore.getBase(id)
        if (!base || !knowledgeCanRead(base, actor)) return undefined
        return knowledgeStore.listDocuments(id)
      },
      upload: (id, upload, actor) =>
        serialize(async () => {
          const base = await knowledgeStore.getBase(id)
          if (!base) return undefined
          requireKnowledgeManage(base, actor)
          return ingestKnowledgeDocument(base, upload)
        }),
      promote: (id, input, actor) =>
        serialize(async () => {
          const base = await knowledgeStore.getBase(id)
          if (!base) return undefined
          requireKnowledgeManage(base, actor)
          const parsed = Knowledge.PromoteInput.safeParse(input)
          if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
          if (!options.artifacts)
            return { errors: [{ path: ["artifactID"], message: "Artifact promotion is not configured" }] }
          const found = await options.artifacts.lookup(parsed.data.artifactID)
          if (!found) return undefined
          const run = await options.runs.get(found.runID)
          if (!run || !Access.canManage(run.userID ?? null, actor)) return undefined
          const downloaded = await options.artifacts.downloadByID(parsed.data.artifactID)
          if (!downloaded) return undefined
          const bytes = new Uint8Array(await downloaded.blob.arrayBuffer())
          return ingestKnowledgeDocument(base, {
            name: parsed.data.name ?? downloaded.info.filename,
            contentType: downloaded.info.mediaType,
            bytes,
            extractAs: downloaded.info.filename,
          })
        }),
      download: async (id, documentID, actor) => {
        const base = await knowledgeStore.getBase(id)
        if (!base || !knowledgeCanRead(base, actor)) return undefined
        const document = await knowledgeStore.getDocument(documentID)
        if (!document || document.knowledgeBaseID !== id) return undefined
        const blob = await options.files.get(KnowledgeFiles.keys(document)[0])
        return blob ? { document, blob } : undefined
      },
      documentText: async (id, documentID, actor) => {
        const base = await knowledgeStore.getBase(id)
        if (!base || !knowledgeCanRead(base, actor)) return undefined
        const document = await knowledgeStore.getDocument(documentID)
        if (!document || document.knowledgeBaseID !== id) return undefined
        return KnowledgeFiles.text(options.files, document)
      },
      removeDocument: (id, documentID, actor) =>
        serialize(async () => {
          const base = await knowledgeStore.getBase(id)
          if (!base) return false
          requireKnowledgeManage(base, actor)
          const document = await knowledgeStore.getDocument(documentID)
          if (!document || document.knowledgeBaseID !== id) return false
          const removed = await knowledgeStore.removeDocument(id, documentID)
          if (!removed) return false
          await options.files.remove(KnowledgeFiles.keys(document))
          const updated = await knowledgeStore.getBase(id)
          if (updated) knowledgeRecords.set(id, updated)
          return true
        }),
      search: async (query, actor) => {
        const scoped = query.knowledgeBaseID
          ? [await knowledgeStore.getBase(query.knowledgeBaseID)]
          : await knowledgeStore.listBases()
        const allowed = scoped
          .filter((base): base is Knowledge.Info => base !== undefined && knowledgeCanRead(base, actor))
          .map((base) => base.id)
        if (!allowed.length) return []
        return searchKnowledge(allowed, query.q, query.limit ?? 5, query.mode)
      },
      preview: async (query, actor) => {
        const requested =
          query.knowledgeBaseIDs ??
          (await knowledgeStore.listBases()).filter((base) => knowledgeCanRead(base, actor)).map((base) => base.id)
        // The same two calls the knowledge tool makes for a run of this user, so preview and execution cannot differ.
        const available = await knowledgeToolStore.list({ baseIDs: requested, userID: actor.id })
        const searched = new Set(available.map((base) => base.id))
        const hits = searched.size
          ? await knowledgeToolStore.search({
              baseIDs: [...searched],
              userID: actor.id,
              query: query.q,
              limit: query.limit ?? 5,
            })
          : []
        return {
          hits,
          sources: requested.map((id) => {
            const base = knowledgeRecords.get(id)
            return {
              knowledgeBaseID: id as Knowledge.Info["id"],
              ...(base && knowledgeCanRead(base, actor) ? { name: base.name } : {}),
              status: searched.has(id) ? ("searched" as const) : ("unavailable" as const),
            }
          }),
        }
      },
      index: async (id, actor) => {
        const base = await knowledgeStore.getBase(id)
        if (!base || !knowledgeCanRead(base, actor)) return undefined
        const embedder = configuredEmbedder()
        const pending = embedder ? await knowledgeStore.pendingEmbeddings(embedder.id, id) : []
        return KnowledgeIndex.status(
          base.id,
          await knowledgeStore.listDocuments(id),
          embedder && { model: embedder.id, pending: new Set(pending.map((document) => document.id)) },
        )
      },
      resolveCitations: async (citations, actor) => {
        // Read from the store, not the compile cache, and once per ID: a run often cites one document many times.
        const bases = once((id) => knowledgeStore.getBase(id))
        const documents = once((id) => knowledgeStore.getDocument(id))
        return Promise.all(
          citations.map(async (citation) => {
            const { knowledgeBaseID, documentID } = citation
            const base = await bases(knowledgeBaseID)
            if (!base || !knowledgeCanRead(base, actor)) return KnowledgeIndex.unavailable(citation)
            return KnowledgeIndex.holds(citation, await documents(documentID))
              ? citation
              : KnowledgeIndex.unavailable(citation)
          }),
        )
      },
      reindex: (id, actor) =>
        serialize(async () => {
          const base = await knowledgeStore.getBase(id)
          if (!base) return undefined
          requireKnowledgeManage(base, actor)
          const embedder = configuredEmbedder()
          if (!embedder)
            return {
              errors: [
                {
                  path: ["embedding"],
                  message: "No embedding model is configured; set knowledge.embedding in platform settings",
                },
              ],
            }
          const pending = await knowledgeStore.pendingEmbeddings(embedder.id, id)
          let chunks = 0
          for (const document of pending) {
            const textChunks = await knowledgeStore.documentChunks(document.id)
            if (!textChunks.length) continue
            const embedding = await embedPassages(embedder, textChunks).catch((cause: unknown) => cause as Error)
            if (embedding instanceof Error)
              return {
                errors: [
                  { path: ["embedding"], message: `Could not embed document '${document.name}': ${embedding.message}` },
                ],
              }
            await knowledgeStore.setEmbedding(document.id, embedding)
            chunks += textChunks.length
          }
          return { result: { model: embedder.id, documents: pending.length, chunks } }
        }),
    },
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
            ...(options.model ? {} : { completionTokenLimit: { value: state.settings.maxTokens, source: "server" } }),
            ceiling: ceilingSource,
          },
        }
      },
      list: () =>
        [...specs.values()]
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
      create: (input, actor) => serialize(() => saveAgent(input, undefined, actor)),
      update: (id, input, actor) =>
        serialize(async () => {
          if (!specs.has(id)) return undefined
          if (actor) requireAgentMaintainer(id, actor)
          const expectedRevision = input.revision ?? specRevisions.get(id) ?? 0
          return saveAgent(input, { id, expectedRevision }, actor)
        }),
      draft: (id, actor) =>
        serialize(async () => {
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
          }))
          .toSorted((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id)),
      get: (id) => {
        const record = providerRecords.get(id)
        return record ? { ...structuredClone(record.info), revision: providerRevisions.get(id) ?? 1 } : undefined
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
            models: data.models,
            ...(data.baseUrl === undefined ? {} : { baseUrl: data.baseUrl }),
            ...(data.pricing === undefined ? {} : { pricing: data.pricing }),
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
          return { provider: { ...structuredClone(info), revision: entry.revision } }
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
          const info: Provider.Info = {
            id: previous.info.id,
            name: data.name,
            kind,
            models: data.models,
            ...(data.baseUrl === undefined ? {} : { baseUrl: data.baseUrl }),
            ...(data.pricing === undefined ? {} : { pricing: data.pricing }),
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
          await recordConfig(
            "config.provider.updated",
            actor?.id ?? null,
            id,
            entry.revision,
            Hash.sha256({ info, apiKeyUpdated: data.apiKey !== undefined }),
          )
          return { provider: { ...structuredClone(info), revision: entry.revision } }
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
                (await agentTestStore.listCases(agentID)).filter((testCase) =>
                  testCase.assertions.some((assertion) => assertion.type === "judge" && assertion.provider === id),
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
      list: (agentID) => triggerStore.list(agentID),
      create: (agentID, input, actor) =>
        serialize(async () => {
          Access.requireAdmin(actor)
          const parsed = Trigger.Input.safeParse(input)
          if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
          if (!specs.has(agentID)) return { errors: [{ path: ["agentID"], message: `Unknown agent '${agentID}'` }] }
          const data = parsed.data
          const runAsError = await authorizeRunAs(actor.id, data.runAs)
          if (runAsError) return { errors: [{ path: ["runAs"], message: runAsError }] }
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
          Access.requireAdmin(actor)
          const current = await triggerStore.record(triggerID)
          if (!current || current.value.trigger.agentID !== agentID) return undefined
          const parsed = Trigger.Input.safeParse(input)
          if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
          const data = parsed.data
          const runAsError = await authorizeRunAs(actor.id, data.runAs)
          if (runAsError) return { errors: [{ path: ["runAs"], message: runAsError }] }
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
          Access.requireAdmin(actor)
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
          Access.requireAdmin(actor)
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
      list: (agentID) => triggerStore.listBindings(agentID),
      create: (agentID, input, actor) =>
        serialize(async () => {
          Access.requireAdmin(actor)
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
          await recordConfig("config.binding.created", actor.id, binding.id, version, Hash.sha256(binding))
          return { binding }
        }),
      revoke: (agentID, bindingID, actor) =>
        serialize(async () => {
          Access.requireAdmin(actor)
          const at = new Date().toISOString()
          const revoked = await triggerStore.revokeBinding(agentID, bindingID, at)
          if (revoked && revoked.revokedAt === at)
            await recordConfig("config.binding.revoked", actor.id, revoked.id, revoked.version, Hash.sha256(revoked))
          return revoked
        }),
      authorize: integrations.authorize,
      start: (caller, request) => integrations.start(caller, request, admitRun),
      project: integrations.project,
      status: integrations.status,
    },
    agentKeys: {
      list: (agentID) => triggerStore.listKeys(agentID),
      create: (agentID, input, actor) =>
        serialize(async () => {
          Access.requireAdmin(actor)
          const parsed = Trigger.KeyCreateInput.safeParse(input)
          if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
          if (!specs.has(agentID)) return { errors: [{ path: ["agentID"], message: `Unknown agent '${agentID}'` }] }
          const runAs = parsed.data.runAs ?? actor.id
          const runAsError = await authorizeRunAs(actor.id, runAs)
          if (runAsError) return { errors: [{ path: ["runAs"], message: runAsError }] }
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
          await recordConfig("config.key.created", actor.id, info.id, null, Hash.sha256(info))
          return { key, info }
        }),
      revoke: (agentID, keyID, actor) =>
        serialize(async () => {
          Access.requireAdmin(actor)
          const at = new Date().toISOString()
          const revoked = await triggerStore.revokeKey(agentID, keyID, at)
          if (revoked && revoked.revokedAt === at)
            await recordConfig("config.key.revoked", actor.id, revoked.id, null, Hash.sha256(revoked))
          return revoked
        }),
      authenticate: async (token) => {
        if (!token.startsWith("xak_")) return undefined
        const found = await triggerStore.keyByHash(Tokens.digest(token))
        if (!found || found.revokedAt !== null) return undefined
        const now = new Date()
        if (found.expiresAt !== null && Date.parse(found.expiresAt) <= now.getTime()) return undefined
        if (await authorizeRunAs(found.createdBy, found.runAs)) return undefined
        await triggerStore.touchKey(found.id, now.toISOString())
        return { keyID: found.id, agentID: found.agentID, userID: found.runAs }
      },
    },
    registry: {
      list: (query = {}) =>
        [...items.values()]
          .filter(
            (item) =>
              (!query.kind || item.kind === query.kind) && (!query.category || item.category === query.category),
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
      get: (id) => {
        const item = items.get(id)
        return item ? itemView(item) : undefined
      },
      create: (input, actor) =>
        serialize(async () => {
          if (actor) Access.requireRegistryAdmin(actor)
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
      categories() {
        const grouped = Map.groupBy(items.values(), (item) => item.category)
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
      get: async () => ({ ...(await options.registry.preferences()), revision: state.preferencesRevision }),
      update: (input) =>
        serialize(async () => {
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
          if (!sameAllowEnv(previous.registry.allowEnv, entry.value.registry.allowEnv)) {
            await reconnectToolboxMcp()
          }
          refresh()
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
    connections: {
      list: (actor) => listConnections(actor),
      get: (id, actor) => getConnection(id, actor),
      create: (input, actor) => serialize(() => createConnection(input, actor)),
      update: (id, input, actor) => serialize(() => updateConnection(id, input, actor)),
      remove: (id, actor) => serialize(() => removeConnection(id, actor)),
      oauthStart: (input, actor) => serialize(() => startOAuth(input, actor)),
      oauthCallback: (query) => serialize(() => finishOAuth(query)),
    },
    marketplace: {
      list: () => MarketplaceCatalog.list(),
      get: (id) => MarketplaceCatalog.get(id),
      add: (id, actor) => serialize(() => addMarketplace(id, actor)),
      custom: (input, actor) => serialize(() => createCustomConnection(input, actor)),
    },
    toolboxes: {
      list: (actor) =>
        [...toolboxHeads.values()]
          .filter((head) => !head.deletedAt && (!actor || canReadHead(head, actor)))
          .map(summarizeToolbox)
          .toSorted((a, b) => a.name.localeCompare(b.name)),
      get: (id, actor) => {
        const head = activeHead(id)
        return head && (!actor || canReadHead(head, actor)) ? detailOf(head) : undefined
      },
      create: (input, actor) => serialize(() => saveToolbox(input, undefined, actor)),
      update: (id, input, actor) =>
        serialize(async () => {
          const head = activeHead(id)
          if (!head) return undefined
          Access.requireMaintain(maintainersOf(head), actor)
          return saveToolbox(input, head, actor)
        }),
      fork: (id, input, actor) =>
        serialize(async () => {
          const head = activeHead(id)
          if (!head || !canReadHead(head, actor)) return undefined
          return forkToolbox(head, input, actor)
        }),
      maintainers: (id, input, actor) =>
        serialize(async () => {
          const head = activeHead(id)
          if (!head) return undefined
          Access.requireMaintain(maintainersOf(head), actor)
          const parsed = Toolbox.MaintainersInput.safeParse(input)
          if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
          const maintainers = [...new Set(parsed.data.maintainers)]
          const next: ToolboxStore.HeadRecord = {
            ...head,
            visibility: parsed.data.visibility,
            updatedAt: new Date().toISOString(),
          }
          await toolboxStore.saveMaintainers(next, maintainers)
          toolboxHeads.set(id, next)
          toolboxMaintainers.set(id, maintainers)
          return { detail: detailOf(next) }
        }),
      remove: (id, actor) =>
        serialize(async () => {
          const head = activeHead(id)
          if (!head) return false
          Access.requireMaintain(maintainersOf(head), actor)
          const users = [
            ...new Set([
              ...[...specs.values()].filter((spec) => spec.tools.some((ref) => "toolbox" in ref && ref.toolbox === id)),
              ...releaseUsersOf(id),
            ]),
          ]
          if (users.length) return inUse(["id"], "Used by", users)
          const now = new Date().toISOString()
          const removed = { ...head, deletedAt: now, updatedAt: now }
          await toolboxStore.remove(removed)
          toolboxHeads.set(id, removed)
          for (const record of await connectionStore.list({ toolboxID: id })) await deleteConnection(record, actor.id)
          await refreshConnections()
          await closeToolboxMcp(id)
          refresh()
          return true
        }),
      validate: (id) => {
        const head = activeHead(id)
        return head && validateToolbox(head)
      },
      test: async (id, input, actor) => {
        const head = activeHead(id)
        if (!head) return undefined
        Access.requireMaintain(maintainersOf(head), actor)
        return testToolbox(head, input, actor)
      },
      testSource: async (id, input, actor) => {
        const head = activeHead(id)
        if (!head) return undefined
        Access.requireMaintain(maintainersOf(head), actor)
        return testMcpSource(head, input, actor)
      },
      publish: (id, input, actor) =>
        serialize(async () => {
          const head = activeHead(id)
          if (!head) return undefined
          Access.requireAdmin(actor)
          if (!Access.canDirectPublish(head.ownerID, actor))
            return {
              errors: [{ path: ["review"], message: "Submit this toolbox for admin review before publishing" }],
            }
          return publishToolbox(head, input, actor)
        }),
      versions: (id, actor) => {
        const head = activeHead(id)
        return head && (!actor || canReadHead(head, actor)) ? versionsOf(id).map(toVersionSummary) : undefined
      },
      version: (id, version, actor) => {
        const head = activeHead(id)
        if (!head || (actor && !canReadHead(head, actor))) return undefined
        const record = versionsOf(id).find((entry) => entry.version === version)
        return record && versionDetail(record)
      },
      reviews: (id, actor) => {
        const head = activeHead(id)
        return head && (!actor || canReadHead(head, actor)) ? summariesOfReviews(id) : undefined
      },
      rollback: (id, input, actor) =>
        serialize(async () => {
          const head = activeHead(id)
          if (!head) return undefined
          Access.requireAdmin(actor)
          if (!Access.canDirectPublish(head.ownerID, actor))
            return {
              errors: [
                {
                  path: ["review"],
                  message:
                    "Only an admin acting on a legacy or own toolbox may roll back; contributor-owned toolboxes require review",
                },
              ],
            }
          return rollbackToolbox(head, input)
        }),
      deprecate: (id, version, actor) => serialize(() => changeLifecycle(id, version, "deprecate", actor)),
      yank: (id, version, actor) => serialize(() => changeLifecycle(id, version, "yank", actor)),
      undeprecate: (id, version, actor) => serialize(() => changeLifecycle(id, version, "undeprecate", actor)),
      import: (id, input, actor) =>
        serialize(async () => {
          const head = activeHead(id)
          if (!head) return undefined
          Access.requireMaintain(maintainersOf(head), actor)
          return importToolbox(head, input, actor)
        }),
      sync: syncToolbox,
      syncSource: (id, sourceID, input, actor) =>
        serialize(async () => {
          const head = activeHead(id)
          if (!head) return undefined
          Access.requireMaintain(maintainersOf(head), actor)
          return syncSourceToolbox(head, sourceID, input, actor)
        }),
      submit: (id, input, actor) =>
        serialize(async () => {
          const head = activeHead(id)
          if (!head) return undefined
          Access.requireMaintain(maintainersOf(head), actor)
          return submitToolbox(head, input, actor)
        }),
      approve: (id, reviewID, input, actor) =>
        serialize(async () => {
          const head = activeHead(id)
          if (!head) return undefined
          Access.requireAdmin(actor)
          return approveToolbox(head, reviewID, input, actor)
        }),
      reject: (id, reviewID, input, actor) =>
        serialize(async () => {
          const head = activeHead(id)
          if (!head) return undefined
          Access.requireAdmin(actor)
          return rejectToolbox(head, reviewID, input, actor)
        }),
      reviewQueue: async (query, actor) => {
        Access.requireAdmin(actor)
        return [...toolboxReviews.values()]
          .flat()
          .filter((record) => !query.state || record.state === query.state)
          .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
      },
      changes: (id, query = {}, actor) => {
        const head = activeHead(id)
        if (!head || (actor && !canReadHead(head, actor))) return undefined
        return changesOf(id)
          .filter((change) => !query.state || change.state === query.state)
          .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id))
          .map((change) => toChangeRequest(change, actor))
      },
      change: (id, changeID, actor) => {
        const head = activeHead(id)
        if (!head || (actor && !canReadHead(head, actor))) return undefined
        const change = changeByID(id, changeID)
        return change && toChangeRequest(change, actor)
      },
      openChange: (id, input, actor) =>
        serialize(async () => {
          const head = activeHead(id)
          if (!head) return undefined
          return openChangeRequest(head, input, actor)
        }),
      updateChange: (id, changeID, input, actor) =>
        serialize(async () => {
          const head = activeHead(id)
          if (!head) return undefined
          return updateChangeRequest(head, changeID, input, actor)
        }),
      submitChange: (id, changeID, input, actor) =>
        serialize(async () => {
          const head = activeHead(id)
          if (!head) return undefined
          return submitChangeRequest(head, changeID, input, actor)
        }),
      approveChange: (id, changeID, input, actor) =>
        serialize(async () => {
          const head = activeHead(id)
          if (!head) return undefined
          return approveChangeRequest(head, changeID, input, actor)
        }),
      rejectChange: (id, changeID, input, actor) =>
        serialize(async () => {
          const head = activeHead(id)
          if (!head) return undefined
          return rejectChangeRequest(head, changeID, input, actor)
        }),
      rebaseChange: (id, changeID, input, actor) =>
        serialize(async () => {
          const head = activeHead(id)
          if (!head) return undefined
          return rebaseChangeRequest(head, changeID, input, actor)
        }),
      runChecks: (id, changeID, input, actor) =>
        serialize(async () => {
          const head = activeHead(id)
          if (!head || !canReadHead(head, actor)) return undefined
          Access.requirePropose(maintainersOf(head), visibilityOf(head), actor)
          const change = changeByID(id, changeID)
          if (!change) return undefined
          const parsed = Toolbox.CheckInput.safeParse(input)
          if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
          // Write and destructive saved tests run only when a maintainer confirms the previewed token.
          if (parsed.data.confirm || parsed.data.confirmationToken !== undefined)
            Access.requireMaintain(maintainersOf(head), actor)
          const base = versionsOf(head.id).find((entry) => entry.version === change.baseVersion)
          const baseSource = base?.spec.sources.find((source): source is Toolbox.ApiSource => source.type === "api")
          const baseSecrets = new Set(baseSource?.credentials.map((credential) => credential.secret) ?? [])
          const scope = changeScope(head.id, [head.ownerID, change.authorID, actor.id])
          const spec = redactSpec(change.spec, head.ownerID, head.envFallback, scope)
          const values = knownSecrets(change.spec, head.ownerID, head.envFallback, scope)
          const testUserID = actor.role === "admin" ? null : actor.id
          const testAuthModes = Object.fromEntries(
            (spec.auth ?? []).map((scheme) => [
              scheme.id,
              actor.role === "admin" ? ("shared" as const) : ("per-user" as const),
            ]),
          )
          const checks = await ToolboxChecks.runChecks(spec, {
            revision: change.revision,
            hash: change.hash,
            confirm: parsed.data.confirm,
            ...(parsed.data.confirmationToken === undefined
              ? {}
              : { confirmationToken: parsed.data.confirmationToken }),
            actorID: actor.id,
            confirmations,
            confirmationTtlMs,
            knownSecrets: values,
            resolveSecret: (name) => {
              if (!baseSecrets.has(name))
                throw new Tool.Error(
                  `Secret '${name}' is not part of the base published version; change checks only resolve its secrets.`,
                )
              return resolveSecretValue(name, head.ownerID, head.envFallback)
            },
            ...(spec.auth?.length
              ? {
                  resolveAuth: (scheme: Toolbox.AuthScheme) =>
                    resolveAuthValue(scheme, {
                      toolboxID: head.id,
                      toolboxVersion: change.baseVersion,
                      ownerID: head.ownerID,
                      envFallback: head.envFallback,
                      authModes: testAuthModes,
                      userID: testUserID,
                    }),
                }
              : {}),
            approvedOrigin: baseSource ? urlOrigin(baseSource.baseUrl) : null,
            approvedInternalHosts: approvedInternalHosts(),
          })
          return redactData(checks, change.spec, head.ownerID, head.envFallback, scope)
        }),
    },
    catalogTools: (query = {}) => filterCatalogTools(buildCatalogTools(), query),
    catalogCategories: () => {
      const grouped = Map.groupBy(buildCatalogTools(), (tool) => tool.category)
      return [...grouped]
        .map(([name, tools]) => ({ name, count: tools.length }))
        .toSorted((left, right) => left.name.localeCompare(right.name))
    },
    auditRun: (runID, actor) =>
      RunAudit.read(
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
        actor,
      ),
    auditToolboxCalls: async (query = {}) => {
      await refreshConnections()
      const runUsers = new Map<string, string | null>()
      for (const run of await options.runs.list(10_000)) runUsers.set(run.id, run.userID ?? null)
      return AuditReport.toolboxCalls(options.runs, query, (call) => {
        if (!call.toolboxID || call.toolboxVersion === undefined) return redactionValues()
        const version = versionsOf(call.toolboxID).find(
          (entry) => entry.version === call.toolboxVersion && entry.status === "published",
        )
        return version
          ? knownSecrets(version.spec, version.ownerID, version.envFallback, {
              toolboxID: call.toolboxID,
              users: [runUsers.get(call.runID)],
            })
          : redactionValues()
      })
    },
    auditToolboxLifecycle: () => structuredClone(lifecycleAudit),
    auditAuth: (query = {}) => AuditReport.auth(auditStore, query),
    auditConfig: (query = {}) => AuditReport.config(auditStore, query),
    close: async () => {
      unwatchConnections()
      // Waiting calls stop here and stay stored, for the next process to continue.
      host.engine.close()
      await mcp.closeAll()
      await agentTestStore.close()
    },
  }

  /** One test run at a time. */
  function queueAgentTest(agentID: string, input: Parameters<typeof runAgentTestCase>[1]) {
    const next = agentTestQueue.then(() => runAgentTestCase(agentID, input))
    agentTestQueue = next.catch(() => undefined)
    return next
  }

  /**
   * Compiles a candidate (draft or published agent version plus optional part pins), runs the saved case once, evaluates
   * assertions over the run's events, and stores a redacted record. Does not publish agents or registry items, and does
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
    const isolation = AgentTestIsolation.create({
      testCase,
      model: input.model,
      nativeSource: nativeSourceOf,
      guardrail: (id) => {
        const item = items.get(id)
        return item?.kind === "guardrail" ? { name: item.name, type: item.spec.type } : undefined
      },
    })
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

    const candidate = isolation.agent(compiled.agent)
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
      ...(input.model === "scripted" ? { model: scripted() } : {}),
      settings: (agent?: Host.Choice): Host.Settings => {
        const base = {
          ...state.settings,
          ...(agent as ReleasedAgent | undefined)?.release,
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
            model,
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

    try {
      const started = performance.now()
      const outcome = await testHost.engine.run({ task: testCase.task, agentID: agentSpec.id })
      const latencyMs = Math.round(performance.now() - started)
      const runs = await testRuns(testStore, outcome.runID)
      const files = await Promise.all(runs.map((run) => isolation.artifacts.list(run.info.id)))
      const secrets = redactionValues()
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
          redact: (text) => redactText(text, secrets),
          skipJudge: isolation.strict && isolation.unmatched.length > 0,
        },
      )
      const unmatched = [...new Set(isolation.unmatched)]
      const incomplete = isolation.strict && unmatched.length > 0
      const status: AgentTest.RunStatus = !incomplete && results.every((result) => result.passed) ? "passed" : "failed"
      const finished = AgentTest.Run.parse(
        redactValue(
          {
            ...baseRun(),
            status,
            results,
            usage: {
              latencyMs,
              tokens: outcome.usage.total,
              // Tokens that cost nothing have no configured price, so their cost is unknown.
              ...(outcome.usage.cost > 0 || outcome.usage.total === 0 ? { cost: outcome.usage.cost } : {}),
            },
            ...(unmatched.length ? { unmatched } : {}),
            ...(incomplete ? { error: `Nothing in the case answers ${unmatched.join(", ")}` } : {}),
            finishedAt: new Date().toISOString(),
          },
          secrets,
        ),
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
        spec: { body: input.spec.body, files: base.kind === "skill" ? base.spec.files : [] },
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
    Access.requireAgentMaintainer(agentMaintainers.get(agentID) ?? [], actor)
  }

  function requireAgentRead(agentID: string, actor: Auth.Actor): void {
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
          spec: { body, files: SkillFiles.fromSnapshot(record.spec) },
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

  async function saveAgent(
    input: AgentSpecContract.Input & { revision?: number },
    existing: { id: string; expectedRevision: number } | undefined,
    actor?: Auth.Actor,
    options_: { publish?: boolean } = {},
  ): Promise<Saved> {
    await refreshConnections()
    const { changelog, revision: _revision, ...fields } = input
    const rawSpec = { ...fields, id: existing?.id ?? Id.agent() } as AgentSpecContract.Info
    const spec = existing === undefined ? pinNewPolicyRefs(rawSpec) : rawSpec
    const boundErrors = AgentSpecContract.boundViolations(spec)
    if (boundErrors.length) return { errors: boundErrors }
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
    const existing =
      agentID !== undefined
        ? specs.get(agentID)
        : [...specs.values()].find((spec) => spec.name.toLowerCase() === manifest.name.toLowerCase())
    if (agentID !== undefined && !existing) return undefined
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
        [...items.values()].find((item) => item.kind === kind && item.name.toLowerCase() === name.toLowerCase()),
      versions: (itemID) => options.registry.versions(itemID),
      version: (itemID, version) => options.registry.version(itemID, version),
      findAgent: (name) => [...specs.values()].find((spec) => spec.name.toLowerCase() === name.toLowerCase()),
      agentVersions: (agentID) => options.agents.versions(agentID),
      agentVersion: (agentID, version) => options.agents.version(agentID, version),
      agentLabels: (agentID) => options.agents.labels(agentID),
      provider: (name) =>
        [...providerRecords.values()].find((record) => record.info.name.toLowerCase() === name.toLowerCase())?.info.id,
      toolbox: (name) =>
        [...toolboxHeads.values()].find((head) => !head.deletedAt && head.name.toLowerCase() === name.toLowerCase())
          ?.id,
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
        ? { spec: { ...fields.spec, files: previous?.kind === "skill" ? previous.spec.files : [] } }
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
    if (previous === undefined && actor) await saveItemMaintainers(saved.item.id, [actor.id])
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

  type CompiledAgent = Exclude<ReturnType<typeof AgentSpec.compile>, { errors: FieldError[] }>

  /**
   * Imports a skill, prompt or policy manifest as a draft by explicit target ID or case-insensitive name. Import
   * never publishes a version or changes existing history, even when `registry.autoPromote` is on.
   */
  async function importItem(value: unknown, actor?: Auth.Actor): Promise<SavedItem | undefined> {
    const parsed = ManifestImport.parseRegistry(value)
    if ("errors" in parsed) return { errors: parsed.errors }
    const { kind, manifest, itemID, expectedDraftRevision } = parsed.input
    const existing =
      itemID !== undefined
        ? items.get(itemID)
        : [...items.values()].find(
            (item) => item.kind === kind && item.name.toLowerCase() === manifest.name.toLowerCase(),
          )
    if (itemID !== undefined && !existing) return undefined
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
        const text = await Extract.text(bytes, file.name).catch((cause: unknown) => cause as Error)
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
            spec: { body: parsed.input.manifest.body, files },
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
    if (existing === undefined && actor) await saveItemMaintainers(saved.item.id, [actor.id])
    if (kind === "skill" && existing?.kind === "skill")
      await releaseUnreferencedFiles(existing.spec.files.filter((file) => !files.some((entry) => entry.id === file.id)))
    return { item: itemView(saved.item) }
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
      state.settings.maxTokens,
      state.settings.retry,
    ])
    const cached = classifierModels.get(key)
    if (cached) return cached
    const base = OpenAIModel.create({
      apiKey,
      model: modelName,
      maxTokens: state.settings.maxTokens,
      ...(record.info.baseUrl ? { baseURL: record.info.baseUrl } : {}),
    })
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

  /** Validates judge assertions' Studio provider and model references before a test case is saved. */
  function agentTestReferenceErrors(assertions: readonly AgentTest.Assertion[]): FieldError[] {
    return assertions.flatMap((assertion, index) => {
      if (assertion.type !== "judge") return []
      const record = providerRecords.get(assertion.provider)
      if (!record)
        return [{ path: ["assertions", index, "provider"], message: `Unknown model provider '${assertion.provider}'` }]
      const keyError = providerKeyErrors.get(assertion.provider)
      if (keyError) return [{ path: ["assertions", index, "provider"], message: keyError }]
      if (assertion.model !== undefined && !record.info.models.includes(assertion.model))
        return [
          {
            path: ["assertions", index, "model"],
            message: `Model '${assertion.model}' is not available in provider '${record.info.name}'`,
          },
        ]
      return []
    })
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
      compaction: { triggerTokens: settings.compaction.triggerTokens, keepRecent: settings.compaction.keepRecent },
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

  function versionsOf(id: string) {
    return toolboxVersions.get(id) ?? []
  }

  /** Replaces the cached toolbox state with what the store holds, after another writer changed it. */
  async function reloadToolboxState() {
    const fresh = await toolboxStore.load()
    toolboxHeads.clear()
    for (const head of fresh.heads) toolboxHeads.set(head.id, head)
    toolboxMaintainers.clear()
    for (const record of fresh.maintainers ?? []) {
      const list = toolboxMaintainers.get(record.toolboxID) ?? []
      list.push(record.userID)
      toolboxMaintainers.set(record.toolboxID, list)
    }
    toolboxVersions.clear()
    for (const version of fresh.versions) {
      const list = toolboxVersions.get(version.id) ?? []
      list.push(version)
      list.sort((a, b) => a.version - b.version)
      toolboxVersions.set(version.id, list)
    }
    toolboxSnapshots.clear()
    for (const snapshot of fresh.snapshots) {
      const key = snapshotKey(snapshot.toolboxID, snapshot.version)
      toolboxSnapshots.set(key, [...(toolboxSnapshots.get(key) ?? []), snapshot])
    }
    toolboxTests.splice(0, toolboxTests.length, ...fresh.tests)
    toolboxReviews.clear()
    for (const review of fresh.reviews ?? []) {
      const list = toolboxReviews.get(review.toolboxID) ?? []
      list.push(review)
      toolboxReviews.set(review.toolboxID, list)
    }
    toolboxChangeRequests.clear()
    for (const change of fresh.changeRequests ?? []) toolboxChangeRequests.set(change.id, change)
    refresh()
  }

  function conflictAfterReload(
    id: string,
    fields: Toolbox.FieldError[],
  ): { conflict: Toolbox.Conflict } | { errors: Toolbox.FieldError[] } {
    const latest = activeHead(id)
    return latest
      ? { conflict: { fields, current: detailOf(latest) } }
      : { errors: [{ path: ["id"], message: "The toolbox changed or was removed in storage; reload." }] }
  }

  function draftOf(head: ToolboxStore.HeadRecord) {
    return versionsOf(head.id).find((version) => version.version === head.draftVersion)
  }

  function publishedOf(head: ToolboxStore.HeadRecord) {
    return head.publishedVersion === null
      ? undefined
      : versionsOf(head.id).find((version) => version.version === head.publishedVersion)
  }

  function activeHead(id: string) {
    const head = toolboxHeads.get(id)
    return head && !head.deletedAt ? head : undefined
  }

  /** Stored maintainers; a toolbox that predates them keeps its owner as the first maintainer. */
  function maintainersOf(head: ToolboxStore.HeadRecord): string[] {
    const stored = toolboxMaintainers.get(head.id)
    if (stored) return stored
    return head.ownerID === null ? [] : [head.ownerID]
  }

  function visibilityOf(head: ToolboxStore.HeadRecord): Toolbox.Visibility {
    return head.visibility ?? "private"
  }

  function canReadHead(head: ToolboxStore.HeadRecord, actor: Auth.Actor): boolean {
    return Access.canRead(maintainersOf(head), visibilityOf(head), actor)
  }

  function maintainerInfos(head: ToolboxStore.HeadRecord): Toolbox.Maintainer[] {
    return maintainersOf(head).map((id) => ({ id: id as Toolbox.Maintainer["id"], name: ownerNameOf(id) ?? id }))
  }

  /** The head always materializes name and enabled from the active version's spec. */
  function withActiveSpec(
    head: ToolboxStore.HeadRecord,
    spec: Toolbox.Spec,
    patch: Partial<ToolboxStore.HeadRecord> = {},
  ): ToolboxStore.HeadRecord {
    return { ...head, ...patch, name: spec.name, enabled: spec.enabled }
  }

  function summariesOfReviews(id: string) {
    return [...(toolboxReviews.get(id) ?? [])].toSorted(
      (a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
    )
  }

  function draftReviewsOf(id: string) {
    return summariesOfReviews(id).filter((entry) => entry.changeID === undefined)
  }

  function changeReviewsOf(id: string, changeID: string) {
    return summariesOfReviews(id).filter((entry) => entry.changeID === changeID)
  }

  function latestReviewOf(id: string): ToolboxReview.Record | null {
    return draftReviewsOf(id)[0] ?? null
  }

  function latestChangeReviewOf(id: string, changeID: string): ToolboxReview.Record | null {
    return changeReviewsOf(id, changeID)[0] ?? null
  }

  function rememberReview(record: ToolboxReview.Record) {
    const list = toolboxReviews.get(record.toolboxID) ?? []
    const index = list.findIndex((entry) => entry.id === record.id)
    if (index >= 0) list[index] = record
    else list.push(record)
    toolboxReviews.set(record.toolboxID, list)
  }

  async function supersedeReviews(reviews: readonly ToolboxReview.Record[], now: string) {
    for (const review of reviews) {
      const next: ToolboxReview.Record = { ...review, state: "superseded", decidedAt: now }
      await toolboxStore.saveReview(next)
      rememberReview(next)
    }
  }

  async function supersedePendingReviews(toolboxID: string, now: string) {
    await supersedeReviews(
      draftReviewsOf(toolboxID).filter((entry) => entry.state === "pending"),
      now,
    )
  }

  async function supersedeChangePendingReviews(toolboxID: string, changeID: string, now: string) {
    await supersedeReviews(
      changeReviewsOf(toolboxID, changeID).filter((entry) => entry.state === "pending"),
      now,
    )
  }

  function changesOf(id: string) {
    return [...toolboxChangeRequests.values()].filter((entry) => entry.toolboxID === id)
  }

  function changeByID(id: string, changeID: string) {
    const change = toolboxChangeRequests.get(changeID)
    return change && change.toolboxID === id ? change : undefined
  }

  function toChangeRequest(change: ToolboxStore.ChangeRequestRecord, actor?: Auth.Actor): Toolbox.ChangeRequest {
    const head = toolboxHeads.get(change.toolboxID)
    const ownerID = head?.ownerID ?? null
    const envFallback = head?.envFallback ?? false
    const scope = changeScope(change.toolboxID, [ownerID, change.authorID, actor?.id])
    const values = knownSecrets(change.spec, ownerID, envFallback, scope)
    const review = latestChangeReviewOf(change.toolboxID, change.id)
    return {
      id: change.id as Toolbox.ChangeRequest["id"],
      toolboxID: change.toolboxID as Toolbox.ChangeRequest["toolboxID"],
      baseVersion: change.baseVersion,
      revision: change.revision,
      state: change.state,
      title: Redact.text(change.title, values),
      description: Redact.text(change.description, values),
      spec: redactSpec(structuredClone(change.spec), ownerID, envFallback, scope),
      hash: change.hash,
      authorID: change.authorID as Toolbox.ChangeRequest["authorID"],
      authorName: change.authorName,
      review: review ? structuredClone(review) : null,
      ...(change.conflicts === undefined ? {} : { conflicts: structuredClone(change.conflicts) }),
      createdAt: change.createdAt,
      updatedAt: change.updatedAt,
    }
  }

  function expectedChangeConflict(
    change: ToolboxStore.ChangeRequestRecord,
    expectedRevision: number,
    actor?: Auth.Actor,
  ): SavedChange | undefined {
    if (change.revision === expectedRevision) return undefined
    return {
      conflict: {
        fields: [
          {
            path: ["expectedRevision"],
            message: `Change request is at revision ${change.revision}; expected ${expectedRevision}`,
          },
        ],
        current: toChangeRequest(change, actor),
      },
    }
  }

  function changeConflictAfterReload(
    id: string,
    changeID: string,
    expectedRevision: number,
    actor?: Auth.Actor,
  ): SavedChange {
    const latest = changeByID(id, changeID)
    if (!latest) return { errors: [{ path: ["changeID"], message: `Unknown change request '${changeID}'` }] }
    return {
      conflict: {
        fields: [
          {
            path: ["expectedRevision"],
            message: `Change request is at revision ${latest.revision}; expected ${expectedRevision}`,
          },
        ],
        current: toChangeRequest(latest, actor),
      },
    }
  }

  async function persistChange(
    record: ToolboxStore.ChangeRequestRecord,
    expectedRevision?: number,
  ): Promise<ToolboxStore.ChangeRequestRecord | undefined> {
    const failed = await toolboxStore.saveChangeRequest(record, expectedRevision).then(
      () => false,
      (cause: unknown) => {
        if (cause instanceof ToolboxStore.ConflictError) return true
        throw cause
      },
    )
    if (!failed) {
      toolboxChangeRequests.set(record.id, record)
      return record
    }
    await reloadToolboxState()
    return undefined
  }

  function ownerNameOf(ownerID: string | null) {
    return options.userName?.(ownerID) ?? null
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
    for (const [state, pending] of oauthPending) if (pending.userID === ownerID) oauthPending.delete(state)
    for (const record of await secretStore.list(ownerID)) await removeSecret(ownerID, record.name, actor)
    for (const record of await connectionStore.list({ scope: "personal", ownerID }))
      await deleteConnection(record, actor?.id ?? null)
    await refreshConnections()
  }

  function publishedOperations(version: ToolboxStore.VersionRecord): string[] {
    const source = version.spec.sources[0]
    if (!source) return []
    if (source.type === "native") return [...source.tools]
    if (source.type === "mcp")
      return (toolboxSnapshots.get(snapshotKey(version.id, version.version)) ?? []).map(
        (snapshot) => snapshot.definition.remoteName ?? snapshot.toolName,
      )
    return source.operations.map((operation) => operation.name)
  }

  /**
   * The stored semver of a published version. Legacy rows and drafts without a stored semver fall back to the old
   * build-number mapping so responses remain valid shapes.
   */
  function semverOf(record: ToolboxStore.VersionRecord): Toolbox.SemVer {
    if (record.semver) return record.semver
    if (record.status === "draft") return `1.${Math.max(0, record.version - 1)}.0`
    const published = versionsOf(record.id)
      .filter((entry) => entry.status === "published")
      .toSorted((a, b) => a.version - b.version)
    const position = published.findIndex((entry) => entry.version === record.version)
    return `1.${Math.max(0, position >= 0 ? position : record.version - 1)}.0`
  }

  function latestPublishedOf(head: ToolboxStore.HeadRecord): ToolboxStore.VersionRecord | undefined {
    return (
      publishedOf(head) ??
      versionsOf(head.id)
        .filter((entry) => entry.status === "published")
        .toSorted((a, b) => b.version - a.version)[0]
    )
  }

  function snapshotsOfRecord(record: ToolboxStore.VersionRecord): readonly Toolbox.Snapshot[] {
    const stored = toolboxSnapshots.get(snapshotKey(record.id, record.version))
    if (stored && stored.length) return stored
    return snapshotsOf(record.spec, record.id, record.version, record.ownerID, record.envFallback)
  }

  function nextSemver(
    head: ToolboxStore.HeadRecord,
    targetSpec: Toolbox.Spec,
    targetSnapshots: readonly Toolbox.Snapshot[],
    release: { requestedBump?: Toolbox.Bump; rollback?: boolean },
  ): Toolbox.SemVer {
    const latest = latestPublishedOf(head)
    if (!latest) return "0.1.0"
    const current = semverOf(latest)
    if (release.rollback) return bumpSemver(current, "patch")
    const computed = ToolboxSemver.diff(
      { spec: latest.spec, tools: snapshotsOfRecord(latest) },
      { spec: targetSpec, tools: targetSnapshots },
    ).bump
    return bumpSemver(current, higherBump(computed, release.requestedBump))
  }

  function summarizeToolbox(head: ToolboxStore.HeadRecord): Toolbox.Summary {
    const draft = draftOf(head)
    const safe = draft
      ? redactSpec(draft.spec, head.ownerID, head.envFallback, {
          toolboxID: head.id,
          users: [head.ownerID],
        })
      : undefined
    const published = publishedOf(head)
    const latest = latestReviewOf(head.id)
    return {
      id: head.id as Toolbox.Summary["id"],
      name: safe?.name ?? head.name,
      description: safe?.description ?? "",
      category: safe?.category ?? "common",
      prefix: safe?.prefix ?? "",
      enabled: head.enabled,
      draftVersion: head.draftVersion,
      publishedVersion: head.publishedVersion,
      semver: published ? semverOf(published) : null,
      build: published?.version ?? null,
      deprecatedAt: published?.deprecatedAt ?? null,
      yankedAt: published?.yankedAt ?? null,
      publishedOperations: published ? publishedOperations(published) : [],
      ownerID: head.ownerID,
      ownerName: ownerNameOf(head.ownerID),
      visibility: visibilityOf(head),
      maintainers: maintainerInfos(head),
      reviewState: latest?.state ?? null,
      updatedAt: head.updatedAt,
    }
  }

  function detailOf(head: ToolboxStore.HeadRecord): Toolbox.Detail {
    const draft = draftOf(head)
    if (!draft) throw new Error(`Toolbox ${head.id} has no draft version ${head.draftVersion}`)
    const published = publishedOf(head)
    const foundTest =
      toolboxTests
        .filter((test) => test.toolboxID === head.id && test.version === head.draftVersion)
        .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
        .at(-1) ?? null
    const scope = { toolboxID: head.id, users: [head.ownerID] }
    const lastTest = foundTest ? redactData(foundTest, draft.spec, head.ownerID, head.envFallback, scope) : null
    const latest = latestReviewOf(head.id)
    return {
      id: head.id as Toolbox.Detail["id"],
      spec: redactSpec(draft.spec, head.ownerID, head.envFallback, scope),
      draftVersion: draft.version,
      draftHash: draft.hash,
      publishedVersion: published?.version ?? null,
      publishedHash: published?.hash ?? null,
      publishedAt: published?.publishedAt ?? null,
      lastTest,
      ownerID: head.ownerID,
      ownerName: ownerNameOf(head.ownerID),
      visibility: visibilityOf(head),
      maintainers: maintainerInfos(head),
      reviewState: latest?.state ?? null,
      review: latest,
      createdAt: head.createdAt,
      updatedAt: head.updatedAt,
    }
  }

  function toVersionSummary(record: ToolboxStore.VersionRecord): Toolbox.VersionSummary {
    return {
      id: record.id as Toolbox.VersionSummary["id"],
      version: record.version,
      semver: semverOf(record),
      build: record.version,
      status: record.status,
      hash: record.hash,
      note:
        record.note === null
          ? null
          : redactData(record.note, record.spec, record.ownerID, record.envFallback, {
              toolboxID: record.id,
              users: [record.ownerID],
            }),
      revertedFrom: record.revertedFrom,
      deprecatedAt: record.deprecatedAt ?? null,
      yankedAt: record.yankedAt ?? null,
      createdAt: record.createdAt,
      publishedAt: record.publishedAt,
    }
  }

  function versionDetail(record: ToolboxStore.VersionRecord): Toolbox.VersionDetail {
    const snapshots = toolboxSnapshots.get(snapshotKey(record.id, record.version)) ?? []
    const scope = { toolboxID: record.id, users: [record.ownerID] }
    const spec = redactSpec(record.spec, record.ownerID, record.envFallback, scope)
    return {
      ...toVersionSummary(record),
      spec,
      tools: snapshots.map((snapshot) => ({
        toolName: snapshot.toolName,
        definition: redactData(snapshot.definition, record.spec, record.ownerID, record.envFallback, scope),
        hash: snapshot.hash,
      })),
      tests: toolboxTests
        .filter(
          (test) =>
            test.toolboxID === record.id &&
            versionsOf(record.id).some((entry) => entry.version === test.version && entry.hash === record.hash),
        )
        .map((test) => redactData(test, record.spec, record.ownerID, record.envFallback, scope))
        .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)),
      references: toolboxReferences(record.id),
    }
  }

  function toolboxReferences(id: string): Toolbox.Reference[] {
    const catalog = toolboxVersionCatalog(id)
    return [...specs.values()]
      .flatMap((spec) =>
        spec.tools.flatMap((ref) =>
          "toolbox" in ref && ref.toolbox === id
            ? [
                {
                  agentID: spec.id,
                  agentName: spec.name,
                  version: referenceVersion(catalog, ref.version),
                  tools: ref.tools ?? [],
                },
              ]
            : [],
        ),
      )
      .toSorted(
        (a, b) =>
          a.agentName.localeCompare(b.agentName) ||
          (typeof a.version === "number" && typeof b.version === "number"
            ? a.version - b.version
            : String(a.version).localeCompare(String(b.version))),
      )
  }

  /** Range refs appear in references as the build they resolve to; broken refs keep their stored selector. */
  function referenceVersion(
    catalog: ReturnType<typeof toolboxVersionCatalog>,
    selector: number | Toolbox.VersionRange,
  ): number | Toolbox.VersionRange {
    if (typeof selector === "number" || "error" in catalog) return selector
    const resolved = AgentSpec.resolveToolboxVersion(catalog.name, selector, catalog.versions, catalog.channels)
    return "error" in resolved ? selector : resolved.build
  }

  function expectedOf(head: ToolboxStore.HeadRecord): ToolboxStore.Expected {
    return { draftVersion: head.draftVersion, publishedVersion: head.publishedVersion, deletedAt: head.deletedAt }
  }

  interface RedactionScope {
    toolboxID?: string
    /** Personal connection owners whose values are included; shared connections of the toolbox are always included. */
    users?: (string | null | undefined)[]
  }

  function connectionValue(
    record: ConnectionStore.Record,
    ownerID: string | null,
    envFallback: boolean,
  ): string | undefined {
    if (record.scope === "personal" && record.ownerID === null) return undefined
    if (record.fingerprint.type === "oauth2") return connectionTokens.get(record.id)
    if (!record.secret) return undefined
    if (record.scope === "personal" && record.secretOwnerID !== record.ownerID) return undefined
    const fallback = effectiveEnvFallback(ownerID, envFallback) && record.envFallback
    if (!secrets.has(record.secretOwnerID, record.secret, fallback)) return undefined
    try {
      return secrets.resolve(record.secretOwnerID, record.secret, fallback)
    } catch {
      return undefined
    }
  }

  /**
   * Environment plaintexts plus the credentials referenced by `spec` itself and its auth connections, resolved for
   * that toolbox owner and effective environment fallback. Legacy credentials stay owner-bound; connections resolve
   * through their recorded secret owner, and personal connections only for the requested user unless a record/export
   * explicitly redacts every personal value of the toolbox.
   */
  function knownSecrets(
    spec?: Toolbox.Spec,
    ownerID: string | null = null,
    envFallback = true,
    scope: RedactionScope = {},
  ): string[] {
    const fallback = effectiveEnvFallback(ownerID, envFallback)
    const values = new Set(redactionValues())
    for (const source of spec?.sources ?? []) {
      if (source.type === "native" || source.type === "mcp") continue
      for (const credential of source.credentials) {
        if (!secrets.has(ownerID, credential.secret, fallback)) continue
        try {
          values.add(secrets.resolve(ownerID, credential.secret, fallback))
        } catch {
          // An unresolved reference stays a name only; nothing to redact.
        }
      }
    }
    if (spec?.auth?.length && scope.toolboxID) {
      const schemes = new Set(spec.auth.map((scheme) => scheme.id))
      const personalOwners = new Set(
        (scope.users ?? []).filter((id): id is string => typeof id === "string" && id.length > 0),
      )
      for (const record of connectionRecords.values()) {
        if (record.toolboxID !== scope.toolboxID || !schemes.has(record.authSchemeID)) continue
        if (record.scope === "personal" && (record.ownerID === null || !personalOwners.has(record.ownerID))) continue
        const value = connectionValue(record, ownerID, envFallback)
        if (value) values.add(value)
      }
    }
    return [...values].filter((value) => value.length > 0).toSorted((a, b) => b.length - a.length)
  }

  /**
   * Change requests are shared records, so every personal connection value of the toolbox is redacted alongside the
   * named users; edits and returns never persist or expose another user's connection secret.
   */
  function changeScope(toolboxID: string, users: (string | null | undefined)[] = []): RedactionScope {
    const personalOwners = new Set<string>()
    for (const record of connectionRecords.values()) {
      if (record.toolboxID !== toolboxID || record.scope !== "personal" || record.ownerID === null) continue
      personalOwners.add(record.ownerID)
    }
    return { toolboxID, users: [...users, ...personalOwners] }
  }

  async function secretValuesForPins(pins: Toolbox.ToolPin[] | undefined, userID: string | null): Promise<string[]> {
    await refreshConnections()
    const values = new Set(redactionValues())
    for (const pin of pins ?? []) {
      if (!pin.toolboxID || pin.toolboxVersion === undefined) continue
      const version = versionsOf(pin.toolboxID).find(
        (entry) => entry.version === pin.toolboxVersion && entry.status === "published",
      )
      if (!version) continue
      for (const value of knownSecrets(version.spec, version.ownerID, version.envFallback, {
        toolboxID: pin.toolboxID,
        users: [userID],
      }))
        values.add(value)
    }
    return [...values].filter((value) => value.length > 0).toSorted((a, b) => b.length - a.length)
  }

  async function runSecretValues(runID: string): Promise<string[]> {
    const cached = runSecrets.get(runID)
    if (cached) {
      return [...new Set([...cached, ...guardrailSecrets.values()])]
        .filter((value) => value.length > 0)
        .toSorted((a, b) => b.length - a.length)
    }
    const run = await options.runs.get(runID)
    const values = await secretValuesForPins(run?.pins, run?.userID ?? null)
    if (run?.status === "running") runSecrets.set(runID, values)
    return values
  }

  function redactData<T>(
    value: T,
    spec?: Toolbox.Spec,
    ownerID: string | null = null,
    envFallback = true,
    scope: RedactionScope = {},
  ): T {
    const values = knownSecrets(spec, ownerID, envFallback, scope)
    return values.length ? (Redact.value(value, values) as T) : value
  }

  function redactSpec(
    spec: Toolbox.Spec,
    ownerID: string | null = null,
    envFallback = true,
    scope: RedactionScope = {},
  ): Toolbox.Spec {
    return redactData(spec, spec, ownerID, envFallback, scope)
  }

  function urlOrigin(value: string): string | null {
    try {
      return new URL(value).origin
    } catch {
      return null
    }
  }

  async function resolveSecretValue(name: string, ownerID: string | null, envFallback: boolean) {
    await syncSecret(ownerID, name)
    try {
      return secrets.resolve(ownerID, name, effectiveEnvFallback(ownerID, envFallback))
    } catch (cause) {
      throw new Tool.Error(message(cause))
    }
  }

  function matchesFingerprint(
    record: ConnectionStore.Record,
    toolboxID: string,
    scheme: Toolbox.AuthScheme,
    clientRegistrationID: string | null,
  ) {
    return matchesSchemeFingerprint(record.fingerprint, toolboxID, scheme, clientRegistrationID)
  }

  function matchesSchemeFingerprint(
    fingerprint: Connection.Fingerprint,
    toolboxID: string,
    scheme: Toolbox.AuthScheme,
    clientRegistrationID: string | null,
  ) {
    const expected = {
      flow: scheme.type === "oauth2" ? scheme.flow : null,
      authorizationUrl: scheme.type === "oauth2" ? (scheme.authorizationUrl ?? null) : null,
      tokenUrl: scheme.type === "oauth2" ? scheme.tokenUrl : null,
      scopes: scheme.type === "oauth2" ? scheme.scopes : [],
      clientRegistrationID: scheme.type === "oauth2" ? clientRegistrationID : null,
    }
    const sameList = (left: readonly string[], right: readonly string[]) =>
      left.length === right.length && left.every((value, index) => value === right[index])
    return (
      fingerprint.toolboxID === toolboxID &&
      fingerprint.authSchemeID === scheme.id &&
      fingerprint.type === scheme.type &&
      fingerprint.scheme === scheme.scheme &&
      sameList(fingerprint.hosts, scheme.hosts) &&
      fingerprint.flow === expected.flow &&
      fingerprint.authorizationUrl === expected.authorizationUrl &&
      fingerprint.tokenUrl === expected.tokenUrl &&
      sameList(fingerprint.scopes, expected.scopes) &&
      fingerprint.clientRegistrationID === expected.clientRegistrationID
    )
  }

  function fingerprintFor(
    toolboxID: string,
    scheme: Toolbox.AuthScheme,
    clientRegistrationID: string | null,
  ): Connection.Fingerprint {
    return {
      toolboxID,
      authSchemeID: scheme.id,
      type: scheme.type,
      hosts: [...scheme.hosts],
      scheme: scheme.scheme,
      flow: scheme.type === "oauth2" ? scheme.flow : null,
      authorizationUrl: scheme.type === "oauth2" ? (scheme.authorizationUrl ?? null) : null,
      tokenUrl: scheme.type === "oauth2" ? scheme.tokenUrl : null,
      scopes: scheme.type === "oauth2" ? [...scheme.scopes] : [],
      clientRegistrationID: scheme.type === "oauth2" ? clientRegistrationID : null,
    }
  }

  async function connectionEntry(id: string): Promise<Revision.Entry<ConnectionStore.Record> | undefined> {
    return (await connectionStore.entries()).find((entry) => entry.value.id === id)
  }

  function needsRefresh(record: ConnectionStore.Record) {
    if (!record.sealed.accessToken) return true
    if (record.tokenExpiresAt === null) return false
    const expiresAt = Date.parse(record.tokenExpiresAt)
    return !Number.isFinite(expiresAt) || expiresAt <= Date.now() + oauthRefreshSkewMs
  }

  async function openAccessToken(record: ConnectionStore.Record, scheme: Toolbox.AuthScheme): Promise<string> {
    if (!secretBox)
      throw new Tool.Error(
        `Connection '${record.id}' for auth scheme '${scheme.id}' cannot be decrypted: no secret keyring is configured`,
      )
    if (!record.sealed.accessToken)
      throw new Tool.Error(`Connection '${record.id}' for auth scheme '${scheme.id}' has no access token`)
    try {
      return await ConnectionStore.open(secretBox, record, "accessToken", record.sealed.accessToken)
    } catch (cause) {
      throw new Tool.Error(
        `Connection '${record.id}' for auth scheme '${scheme.id}' could not be decrypted: ${message(cause)}`,
      )
    }
  }

  /** Adds freshly resolved token values to the active run's redaction set before they can reach any output. */
  function rememberRunTokens(values: readonly string[]) {
    const runID = sessionScoped.getStore()?.runID
    if (!runID) return
    const cached = runSecrets.get(runID)
    if (!cached) return
    const next = [...new Set([...cached, ...values])]
      .filter((value) => value.length > 0)
      .toSorted((a, b) => b.length - a.length)
    runSecrets.set(runID, next)
  }

  async function markNeedsAuthorization(id: string) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const entry = await connectionEntry(id)
      if (!entry) break
      if (
        entry.value.status === "needs_authorization" &&
        !entry.value.sealed.accessToken &&
        !entry.value.sealed.refreshToken
      )
        break
      const next: ConnectionStore.Record = {
        ...entry.value,
        status: "needs_authorization",
        sealed: { ...entry.value.sealed, accessToken: null, refreshToken: null },
        tokenExpiresAt: null,
        updatedAt: new Date().toISOString(),
      }
      try {
        await connectionStore.update(next, entry.revision)
        break
      } catch (cause) {
        if (!(cause instanceof Revision.ConflictError)) throw cause
      }
    }
    await refreshConnections()
  }

  async function refreshOAuthToken(record: ConnectionStore.Record, scheme: Toolbox.AuthScheme): Promise<string> {
    const running = refreshInFlight.get(record.id)
    if (running) return running
    const work = performTokenRefresh(record, scheme)
    refreshInFlight.set(record.id, work)
    try {
      return await work
    } finally {
      if (refreshInFlight.get(record.id) === work) refreshInFlight.delete(record.id)
    }
  }

  async function performTokenRefresh(record: ConnectionStore.Record, scheme: Toolbox.AuthScheme): Promise<string> {
    if (!secretBox)
      throw new Tool.Error(
        `Connection '${record.id}' for auth scheme '${scheme.id}' cannot be refreshed: no secret keyring is configured`,
      )
    const entries = await connectionStore.entries()
    const entry = entries.find((candidate) => candidate.value.id === record.id)
    if (!entry) throw new Tool.Error(`Connection '${record.id}' for auth scheme '${scheme.id}' no longer exists`)
    const fresh = entry.value
    if (fresh.disabled) throw new Tool.Error(`Connection '${record.id}' for auth scheme '${scheme.id}' is disabled`)
    if (fresh.status !== "authorized")
      throw new Tool.Error(`Connection '${record.id}' for auth scheme '${scheme.id}' needs authorization`)
    if (!needsRefresh(fresh)) return openAccessToken(fresh, scheme)
    const personal = fresh.scope === "personal"
    const registration =
      scheme.type === "oauth2" && personal
        ? entries.find(
            (candidate) =>
              candidate.value.toolboxID === fresh.toolboxID &&
              candidate.value.authSchemeID === scheme.id &&
              candidate.value.scope === "shared",
          )?.value
        : fresh
    const clientID = scheme.type === "oauth2" && personal ? (registration?.clientID ?? null) : (fresh.clientID ?? null)
    if (!registration || !clientID)
      throw new Tool.Error(
        `Connection '${record.id}' for auth scheme '${scheme.id}' has no OAuth client registration to refresh with`,
      )
    if (registration.disabled)
      throw new Tool.Error(`The OAuth client registration for auth scheme '${scheme.id}' is disabled`)
    if (fresh.fingerprint.clientRegistrationID !== clientID)
      throw new Tool.Error(`Connection '${record.id}' no longer matches auth scheme '${scheme.id}'; authorize it again`)
    if (!registration.sealed.clientSecret)
      throw new Tool.Error(`The OAuth client registration for auth scheme '${scheme.id}' has no client secret`)
    let clientSecret: string
    try {
      clientSecret = await ConnectionStore.open(
        secretBox,
        registration,
        "clientSecret",
        registration.sealed.clientSecret,
      )
    } catch (cause) {
      throw new Tool.Error(
        `The OAuth client registration for auth scheme '${scheme.id}' could not be decrypted: ${message(cause)}`,
      )
    }
    const params: Record<string, string> =
      scheme.type === "oauth2" && scheme.flow === "authorizationCode"
        ? await (async () => {
            if (!fresh.sealed.refreshToken) {
              await markNeedsAuthorization(record.id)
              throw new Tool.Error(
                `Connection '${record.id}' for auth scheme '${scheme.id}' needs authorization: no refresh token is stored`,
              )
            }
            let refreshToken: string
            try {
              refreshToken = await ConnectionStore.open(secretBox, fresh, "refreshToken", fresh.sealed.refreshToken)
            } catch (cause) {
              throw new Tool.Error(
                `Connection '${record.id}' for auth scheme '${scheme.id}' could not be decrypted: ${message(cause)}`,
              )
            }
            return {
              grant_type: "refresh_token",
              refresh_token: refreshToken,
              client_id: clientID,
              client_secret: clientSecret,
            }
          })()
        : {
            grant_type: "client_credentials",
            client_id: clientID,
            client_secret: clientSecret,
            ...(scheme.type === "oauth2" && scheme.scopes.length ? { scope: scheme.scopes.join(" ") } : {}),
          }
    let token: OAuth.TokenResponse
    try {
      token = await OAuth.requestToken({
        tokenUrl: scheme.type === "oauth2" ? scheme.tokenUrl : "",
        params,
        approvedInternalHosts: approvedInternalHosts(),
      })
    } catch (cause) {
      if (cause instanceof OAuth.TokenError && cause.rejected) {
        // A second process may have rotated the refresh token first: use its newer access token if still valid.
        const latest = await connectionEntry(record.id)
        if (
          latest &&
          JSON.stringify(latest.value.sealed.accessToken) !== JSON.stringify(fresh.sealed.accessToken) &&
          latest.value.status === "authorized" &&
          latest.value.sealed.accessToken &&
          !needsRefresh(latest.value)
        ) {
          await refreshConnections()
          return openAccessToken(latest.value, scheme)
        }
        await markNeedsAuthorization(record.id)
        throw new Tool.Error(
          `Connection '${record.id}' for auth scheme '${scheme.id}' needs authorization: token refresh was rejected`,
        )
      }
      const detail = cause instanceof Error ? cause.message : "token endpoint request failed"
      throw new Tool.Error(`Connection '${record.id}' for auth scheme '${scheme.id}' token refresh failed: ${detail}`)
    }
    const sealedAccess = await ConnectionStore.seal(secretBox, fresh, "accessToken", token.accessToken)
    const sealedRefresh =
      token.refreshToken === undefined
        ? fresh.sealed.refreshToken
        : await ConnectionStore.seal(secretBox, fresh, "refreshToken", token.refreshToken)
    /** The refreshed record on top of `base`, which holds the tokens the refresh started from. */
    const refreshed = (base: ConnectionStore.Record): ConnectionStore.Record => ({
      ...base,
      status: "authorized",
      sealed: {
        clientSecret: base.sealed.clientSecret,
        accessToken: sealedAccess,
        refreshToken: token.refreshToken === undefined ? base.sealed.refreshToken : sealedRefresh,
      },
      scopes: token.scopes ?? base.scopes,
      tokenExpiresAt:
        token.expiresInSeconds === undefined
          ? null
          : new Date(Date.now() + token.expiresInSeconds * 1000).toISOString(),
      updatedAt: new Date().toISOString(),
    })
    // A re-wrap or another edit may save the record meanwhile. While it still holds the same tokens, the new ones go on
    // top of it: the provider may already have retired the old refresh token.
    let target = entry
    for (let attempt = 0; ; attempt++) {
      try {
        await connectionStore.update(refreshed(target.value), target.revision)
        break
      } catch (cause) {
        if (!(cause instanceof Revision.ConflictError)) throw cause
        const latest = await connectionEntry(record.id)
        if (latest && attempt < 3 && (await sameTokens(latest.value, fresh))) {
          target = latest
          continue
        }
        if (
          latest &&
          latest.value.status === "authorized" &&
          latest.value.sealed.accessToken &&
          !needsRefresh(latest.value)
        ) {
          await refreshConnections()
          return openAccessToken(latest.value, scheme)
        }
        throw new Tool.Error(
          `Connection '${record.id}' for auth scheme '${scheme.id}' changed while refreshing its token; try again`,
        )
      }
    }
    await refreshConnections()
    rememberRunTokens([token.accessToken, ...(token.refreshToken === undefined ? [] : [token.refreshToken])])
    return token.accessToken
  }

  /** Whether two versions of a connection are still authorized with the same tokens, however they are sealed. */
  async function sameTokens(latest: ConnectionStore.Record, used: ConnectionStore.Record): Promise<boolean> {
    if (!secretBox || latest.disabled || latest.status !== "authorized" || latest.clientID !== used.clientID)
      return false
    const field = used.sealed.refreshToken ? "refreshToken" : "accessToken"
    const [before, after] = [used.sealed[field], latest.sealed[field]]
    if (!before || !after) return false
    return Promise.all([
      ConnectionStore.open(secretBox, used, field, before),
      ConnectionStore.open(secretBox, latest, field, after),
    ]).then(
      ([first, second]) => first === second,
      () => false,
    )
  }

  async function resolveOAuthValue(record: ConnectionStore.Record, scheme: Toolbox.AuthScheme): Promise<string> {
    if (!secretBox)
      throw new Tool.Error(
        `Connection '${record.id}' for auth scheme '${scheme.id}' cannot be decrypted: no secret keyring is configured`,
      )
    if (needsRefresh(record)) return refreshOAuthToken(record, scheme)
    return openAccessToken(record, scheme)
  }

  async function resolveConnectionValue(
    record: ConnectionStore.Record,
    scheme: Toolbox.AuthScheme,
    context: CompileContext,
  ): Promise<string> {
    if (record.scope === "personal") {
      if (record.ownerID === null || (context.userID != null && context.userID !== record.ownerID))
        throw new Tool.Error(`Connection '${record.id}' for auth scheme '${scheme.id}' does not belong to its user`)
    }
    if (scheme.type === "oauth2") return resolveOAuthValue(record, scheme)
    if (!record.secret)
      throw new Tool.Error(`Connection '${record.id}' for auth scheme '${scheme.id}' has no secret reference`)
    if (record.scope === "personal" && record.secretOwnerID !== record.ownerID)
      throw new Tool.Error(`Connection '${record.id}' for auth scheme '${scheme.id}' does not belong to its user`)
    const fallback = effectiveEnvFallback(context.ownerID ?? null, context.envFallback ?? true) && record.envFallback
    await syncSecret(record.secretOwnerID, record.secret)
    try {
      return secrets.resolve(record.secretOwnerID, record.secret, fallback)
    } catch (cause) {
      throw new Tool.Error(message(cause))
    }
  }

  type ConnectionState = "missing" | "disabled" | "unauthorized" | "outdated"
  /** The connection a call would use, or why it has none. Reads stored records only: nothing is decrypted or sent. */
  type PickedConnection = { record: ConnectionStore.Record } | { state: ConnectionState; error: string }

  function usableConnection(
    record: ConnectionStore.Record | undefined,
    scheme: Toolbox.AuthScheme,
    toolboxID: string,
    shared: boolean,
  ): PickedConnection {
    if (!record)
      return {
        state: "missing",
        error: shared
          ? `No shared connection is configured for auth scheme '${scheme.id}'`
          : `No connection is configured for auth scheme '${scheme.id}'`,
      }
    if (record.disabled)
      return { state: "disabled", error: `Connection '${record.id}' for auth scheme '${scheme.id}' is disabled` }
    const clientRegistrationID = scheme.type === "oauth2" ? (record.clientID ?? null) : null
    if (!matchesFingerprint(record, toolboxID, scheme, clientRegistrationID))
      return {
        state: "outdated",
        error: `Connection '${record.id}' no longer matches auth scheme '${scheme.id}'; authorize it again`,
      }
    if (record.status !== "authorized")
      return {
        state: "unauthorized",
        error: `Connection '${record.id}' for auth scheme '${scheme.id}' needs authorization`,
      }
    return { record }
  }

  async function pickSharedConnection(scheme: Toolbox.AuthScheme, toolboxID: string): Promise<PickedConnection> {
    const shared = await connectionStore.find({ toolboxID, authSchemeID: scheme.id, scope: "shared" })
    return usableConnection(shared, scheme, toolboxID, true)
  }

  async function pickConnection(scheme: Toolbox.AuthScheme, context: CompileContext): Promise<PickedConnection> {
    const toolboxID = context.toolboxID
    if (!toolboxID) throw new Tool.Error(`Auth scheme '${scheme.id}' is not bound to a toolbox`)
    const mode = context.authModes?.[scheme.id] ?? "shared"
    const perUser = mode !== "shared"
    const allowShared = typeof mode === "object" && mode.allowShared
    if (!perUser) return pickSharedConnection(scheme, toolboxID)
    if (scheme.type === "oauth2" && scheme.flow === "clientCredentials")
      return {
        state: "missing",
        error: `Auth scheme '${scheme.id}' uses client credentials and cannot resolve a per-user connection`,
      }
    let userID = context.userID
    if (userID === undefined) {
      const runID = sessionScoped.getStore()?.runID
      const run = runID ? await options.runs.get(runID) : undefined
      userID = run?.userID ?? null
    }
    if (userID !== null) {
      const personal = await connectionStore.find({
        toolboxID,
        authSchemeID: scheme.id,
        scope: "personal",
        ownerID: userID,
      })
      if (personal) {
        if (personal.disabled)
          return { state: "disabled", error: `Connection '${personal.id}' for auth scheme '${scheme.id}' is disabled` }
        let registrationClientID: string | null = null
        if (scheme.type === "oauth2") {
          const registration = await connectionStore.find({
            toolboxID,
            authSchemeID: scheme.id,
            scope: "shared",
          })
          if (!registration?.clientID)
            return {
              state: "missing",
              error: `No OAuth client registration is configured for auth scheme '${scheme.id}'`,
            }
          if (registration.disabled)
            return {
              state: "disabled",
              error: `The OAuth client registration for auth scheme '${scheme.id}' is disabled`,
            }
          registrationClientID = registration.clientID
        }
        if (!matchesFingerprint(personal, toolboxID, scheme, registrationClientID))
          return {
            state: "outdated",
            error: `Connection '${personal.id}' no longer matches auth scheme '${scheme.id}'; authorize it again`,
          }
        if (personal.status === "authorized") return { record: personal }
        return {
          state: "unauthorized",
          error: `Connection '${personal.id}' for auth scheme '${scheme.id}' needs authorization`,
        }
      }
    }
    if (userID === null) {
      if (allowShared) return pickSharedConnection(scheme, toolboxID)
      return {
        state: "missing",
        error: `Auth scheme '${scheme.id}' requires a per-user connection, but the run has no signed-in user`,
      }
    }
    return {
      state: "missing",
      error: allowShared
        ? `Auth scheme '${scheme.id}' requires the signed-in user's personal connection; shared fallback is only for runs without a signed-in user`
        : `No connection is configured for auth scheme '${scheme.id}' and user '${userID}'`,
    }
  }

  async function resolveAuthValue(scheme: Toolbox.AuthScheme, context: CompileContext): Promise<string> {
    const picked = await pickConnection(scheme, context)
    if ("error" in picked) throw new Tool.Error(picked.error)
    const mode = context.authModes?.[scheme.id] ?? "shared"
    // A personal connection resolves for its user even when the call itself named none.
    return resolveConnectionValue(
      picked.record,
      scheme,
      mode !== "shared" && picked.record.scope === "personal" ? { ...context, userID: picked.record.ownerID } : context,
    )
  }

  /** Whether the picked connection holds what a call would need, judged without reading any credential. */
  function connectionState(
    record: ConnectionStore.Record,
    scheme: Toolbox.AuthScheme,
    context: CompileContext,
  ): ConnectionState | "connected" {
    if (scheme.type === "oauth2") {
      if (!secretBox) return "unauthorized"
      // Client credentials fetch a token when a call needs one; a consented token can only be refreshed.
      if (scheme.flow === "authorizationCode" && needsRefresh(record) && !record.sealed.refreshToken)
        return "unauthorized"
      return "connected"
    }
    if (!record.secret) return "missing"
    if (record.scope === "personal" && record.secretOwnerID !== record.ownerID) return "unauthorized"
    const fallback = effectiveEnvFallback(context.ownerID ?? null, context.envFallback ?? true) && record.envFallback
    return secrets.has(record.secretOwnerID, record.secret, fallback) ? "connected" : "missing"
  }

  /** The `connect` mark of a target the run's user can fix by saving their own connection. */
  async function connectable(
    scheme: Toolbox.AuthScheme,
    context: CompileContext,
    state: ConnectionState | "connected",
    toolbox: string,
  ): Promise<Pick<Tool.Target, "connect">> {
    if ((context.authModes?.[scheme.id] ?? "shared") === "shared" || context.userID == null) return {}
    if (state === "connected" || state === "disabled") return {}
    // Saving a key again does not move a key connection to a changed scheme; signing in again does for OAuth.
    if (scheme.type !== "oauth2") return state === "outdated" ? {} : { connect: { toolbox } }
    if (scheme.flow !== "authorizationCode") return {}
    const registration = await connectionStore.find({
      toolboxID: context.toolboxID!,
      authSchemeID: scheme.id,
      scope: "shared",
    })
    return registration?.clientID && !registration.disabled ? { connect: { toolbox } } : {}
  }

  function connectionMetadata(record: ConnectionStore.Record): Connection.Metadata {
    return {
      id: record.id,
      toolboxID: record.toolboxID,
      authSchemeID: record.authSchemeID,
      scope: record.scope,
      status: record.status,
      ownerID: record.ownerID,
      ownerName: record.ownerID === null ? null : (options.userName?.(record.ownerID) ?? null),
      scopes: record.scopes,
      tokenExpiresAt: record.tokenExpiresAt,
      fingerprint: record.fingerprint,
      disabled: record.disabled,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    }
  }

  function schemeOf(
    toolboxID: string,
    authSchemeID: string,
    source: "draft" | "published" = "draft",
  ): { scheme: Toolbox.AuthScheme } | { error: string } {
    const head = activeHead(toolboxID)
    if (!head) return { error: `Unknown toolbox '${toolboxID}'` }
    const spec =
      source === "published" ? publishedOf(head)?.spec : (draftOf(head)?.spec ?? versionsOf(toolboxID).at(-1)?.spec)
    if (!spec)
      return {
        error:
          source === "published"
            ? `Toolbox '${head.name}' has no published version`
            : `Toolbox '${head.name}' has no auth scheme '${authSchemeID}'`,
      }
    const scheme = spec.auth?.find((entry) => entry.id === authSchemeID)
    if (!scheme) return { error: `Toolbox '${head.name}' has no auth scheme '${authSchemeID}'` }
    return { scheme }
  }

  function expiresAtFrom(seconds: number | undefined): string | null {
    return seconds === undefined ? null : new Date(Date.now() + seconds * 1000).toISOString()
  }

  async function requestClientCredentials(
    scheme: Toolbox.OAuth2Scheme,
    clientID: string,
    clientSecret: string,
  ): Promise<OAuth.TokenResponse> {
    return OAuth.requestToken({
      tokenUrl: scheme.tokenUrl,
      params: {
        grant_type: "client_credentials",
        client_id: clientID,
        client_secret: clientSecret,
        ...(scheme.scopes.length ? { scope: scheme.scopes.join(" ") } : {}),
      },
      approvedInternalHosts: approvedInternalHosts(),
    })
  }

  async function listConnections(actor: Auth.Actor): Promise<Connection.Metadata[]> {
    await refreshConnections()
    return [...connectionRecords.values()]
      .filter((record) => (Access.isAdmin(actor) ? true : record.scope === "personal" && record.ownerID === actor.id))
      .map(connectionMetadata)
      .toSorted((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
  }

  async function getConnection(id: string, actor: Auth.Actor): Promise<Connection.Metadata | undefined> {
    const record = await connectionStore.get(id)
    if (!record || !Access.canManage(record.ownerID, actor)) return undefined
    return connectionMetadata(record)
  }

  async function createConnection(input: Connection.CreateInput, actor: Auth.Actor): Promise<SavedConnection> {
    await refreshConnections()
    if (!secretBox)
      return { errors: [{ path: ["scope"], message: "No secret keyring is configured for connection writes" }] }
    const found = schemeOf(input.toolboxID, input.authSchemeID)
    if ("error" in found) return { errors: [{ path: ["toolboxID"], message: found.error }] }
    const scheme = found.scheme
    if (input.scope === "shared") Access.requireAdmin(actor)
    const ownerID = input.scope === "personal" ? actor.id : null
    const existing = await connectionStore.find({
      toolboxID: input.toolboxID,
      authSchemeID: input.authSchemeID,
      scope: input.scope,
      ownerID,
    })
    if (existing)
      return {
        errors: [{ path: ["authSchemeID"], message: `A ${input.scope} connection for this scheme already exists` }],
      }
    const id = Id.create("connection")
    const now = new Date().toISOString()
    const base = { id, ownerID }
    let status: Connection.Status = "authorized"
    let clientID: string | null = null
    let fingerprintClientID: string | null = null
    let clientSecretSealed: SecretBox.Sealed | null = null
    let accessSealed: SecretBox.Sealed | null = null
    let refreshSealed: SecretBox.Sealed | null = null
    let scopes: string[] = []
    let tokenExpiresAt: string | null = null
    let secretName: string | null = null
    let secretOwnerID: string | null = ownerID
    if (scheme.type === "oauth2") {
      if (input.secret !== undefined)
        return { errors: [{ path: ["secret"], message: "OAuth connections do not use a stored secret name" }] }
      if (input.scope === "personal") {
        if (input.clientID !== undefined || input.clientSecret !== undefined)
          return {
            errors: [
              { path: ["clientID"], message: "Only shared OAuth connections manage the org client registration" },
            ],
          }
        if (scheme.flow === "clientCredentials")
          return { errors: [{ path: ["scope"], message: "Client-credentials connections must be shared" }] }
        const registration = await connectionStore.find({
          toolboxID: input.toolboxID,
          authSchemeID: input.authSchemeID,
          scope: "shared",
        })
        if (!registration?.clientID)
          return {
            errors: [
              {
                path: ["authSchemeID"],
                message: "An admin must configure the shared OAuth client registration first",
              },
            ],
          }
        if (registration.disabled)
          return {
            errors: [{ path: ["authSchemeID"], message: "The shared OAuth client registration is disabled" }],
          }
        if (!registration.sealed.clientSecret)
          return {
            errors: [{ path: ["authSchemeID"], message: "The shared OAuth client registration has no client secret" }],
          }
        try {
          await ConnectionStore.open(secretBox, registration, "clientSecret", registration.sealed.clientSecret)
        } catch (cause) {
          return {
            errors: [
              {
                path: ["authSchemeID"],
                message: `The shared OAuth client registration could not be decrypted: ${message(cause)}`,
              },
            ],
          }
        }
        fingerprintClientID = registration.clientID
        status = "needs_authorization"
      } else {
        if (!input.clientID)
          return { errors: [{ path: ["clientID"], message: "Shared OAuth connections need a client ID" }] }
        if (!input.clientSecret)
          return { errors: [{ path: ["clientSecret"], message: "Shared OAuth connections need a client secret" }] }
        clientID = input.clientID
        fingerprintClientID = input.clientID
        clientSecretSealed = await ConnectionStore.seal(secretBox, base, "clientSecret", input.clientSecret)
        if (scheme.flow === "clientCredentials") {
          try {
            const token = await requestClientCredentials(scheme, clientID, input.clientSecret)
            accessSealed = await ConnectionStore.seal(secretBox, base, "accessToken", token.accessToken)
            refreshSealed =
              token.refreshToken === undefined
                ? null
                : await ConnectionStore.seal(secretBox, base, "refreshToken", token.refreshToken)
            scopes = token.scopes ?? scheme.scopes
            tokenExpiresAt = expiresAtFrom(token.expiresInSeconds)
            status = "authorized"
          } catch (cause) {
            const detail = cause instanceof Error ? cause.message : "token request failed"
            return { errors: [{ path: ["clientSecret"], message: `Token request failed: ${detail}` }] }
          }
        } else {
          status = "needs_authorization"
        }
      }
      secretOwnerID = ownerID
    } else {
      if (input.clientID !== undefined || input.clientSecret !== undefined)
        return {
          errors: [{ path: ["clientID"], message: "Client registration applies only to OAuth connections" }],
        }
      if (!input.secret)
        return { errors: [{ path: ["secret"], message: "Choose a stored secret for this connection" }] }
      secretName = input.secret
      secretOwnerID = input.scope === "personal" ? ownerID : actor.id
      if (secretOwnerID === null || !secrets.has(secretOwnerID, input.secret, false))
        return { errors: [{ path: ["secret"], message: `Secret '${input.secret}' is not set` }] }
    }
    const record: ConnectionStore.Record = {
      id,
      toolboxID: input.toolboxID,
      authSchemeID: input.authSchemeID,
      scope: input.scope,
      status,
      ownerID,
      secretOwnerID,
      envFallback: false,
      secret: secretName,
      clientID,
      sealed: { clientSecret: clientSecretSealed, accessToken: accessSealed, refreshToken: refreshSealed },
      scopes,
      tokenExpiresAt,
      fingerprint: fingerprintFor(input.toolboxID, scheme, fingerprintClientID),
      disabled: false,
      createdAt: now,
      updatedAt: now,
    }
    try {
      await connectionStore.create(record)
    } catch (cause) {
      // Another server stored one between the check above and this write.
      if (!(cause instanceof Revision.ConflictError)) throw cause
      return {
        errors: [{ path: ["authSchemeID"], message: `A ${input.scope} connection for this scheme already exists` }],
      }
    }
    await refreshConnections()
    await recordConnection("config.connection.created", record, actor.id)
    return { connection: connectionMetadata(record) }
  }

  async function updateConnection(
    id: string,
    input: Connection.UpdateInput,
    actor: Auth.Actor,
  ): Promise<SavedConnection | undefined> {
    await refreshConnections()
    if (!secretBox)
      return { errors: [{ path: ["disabled"], message: "No secret keyring is configured for connection writes" }] }
    const entry = await connectionEntry(id)
    if (!entry) return undefined
    const record = entry.value
    if (!Access.canManage(record.ownerID, actor)) return undefined
    if (record.disabled && input.disabled === false && !Access.isAdmin(actor))
      throw new Access.ForbiddenError("Only an admin may re-enable a disabled connection")
    const found = schemeOf(record.toolboxID, record.authSchemeID)
    if ("error" in found) return { errors: [{ path: ["authSchemeID"], message: found.error }] }
    const scheme = found.scheme
    let next: ConnectionStore.Record = { ...record, updatedAt: new Date().toISOString() }
    if (input.disabled !== undefined) next.disabled = input.disabled
    if (scheme.type === "oauth2") {
      if (input.secret !== undefined)
        return { errors: [{ path: ["secret"], message: "OAuth connections do not use a stored secret name" }] }
      if (record.scope === "personal") {
        if (input.clientID !== undefined || input.clientSecret !== undefined)
          return {
            errors: [
              { path: ["clientID"], message: "Only shared OAuth connections manage the org client registration" },
            ],
          }
      } else {
        const clientID = input.clientID ?? record.clientID
        if (!clientID) return { errors: [{ path: ["clientID"], message: "Shared OAuth connections need a client ID" }] }
        const clientIDChanged = input.clientID !== undefined && input.clientID !== record.clientID
        const sealedClientSecret =
          input.clientSecret === undefined
            ? record.sealed.clientSecret
            : await ConnectionStore.seal(
                secretBox,
                { id: record.id, ownerID: null },
                "clientSecret",
                input.clientSecret,
              )
        const clientSecretPlain = input.clientSecret
        // The stored secret belongs to the previous client and token endpoint; the draft may name another one now.
        if (clientIDChanged && clientSecretPlain === undefined)
          return {
            errors: [{ path: ["clientSecret"], message: "Enter the client secret again when the client ID changes" }],
          }
        next.clientID = clientID
        next.sealed = { ...next.sealed, clientSecret: sealedClientSecret }
        if (clientIDChanged) {
          next.fingerprint = fingerprintFor(record.toolboxID, scheme, clientID)
          if (scheme.flow === "authorizationCode") {
            next.status = "needs_authorization"
            next.sealed = { ...next.sealed, accessToken: null, refreshToken: null }
            next.tokenExpiresAt = null
          }
        }
        if (scheme.flow === "clientCredentials" && (clientIDChanged || input.clientSecret !== undefined)) {
          if (!clientSecretPlain)
            return { errors: [{ path: ["clientSecret"], message: "Shared OAuth connections need a client secret" }] }
          try {
            const token = await requestClientCredentials(scheme, clientID, clientSecretPlain)
            next.sealed = {
              ...next.sealed,
              accessToken: await ConnectionStore.seal(secretBox, next, "accessToken", token.accessToken),
              refreshToken:
                token.refreshToken === undefined
                  ? null
                  : await ConnectionStore.seal(secretBox, next, "refreshToken", token.refreshToken),
            }
            next.status = "authorized"
            next.scopes = token.scopes ?? scheme.scopes
            next.tokenExpiresAt = expiresAtFrom(token.expiresInSeconds)
          } catch (cause) {
            const detail = cause instanceof Error ? cause.message : "token request failed"
            return { errors: [{ path: ["clientSecret"], message: `Token request failed: ${detail}` }] }
          }
        }
      }
    } else {
      if (input.clientID !== undefined || input.clientSecret !== undefined)
        return {
          errors: [{ path: ["clientID"], message: "Client registration applies only to OAuth connections" }],
        }
      if (input.secret !== undefined) {
        const secretOwnerID = record.scope === "personal" ? record.ownerID : actor.id
        if (secretOwnerID === null || !secrets.has(secretOwnerID, input.secret, false))
          return { errors: [{ path: ["secret"], message: `Secret '${input.secret}' is not set` }] }
        next.secret = input.secret
        next.secretOwnerID = secretOwnerID
      }
    }
    try {
      await connectionStore.update(next, entry.revision)
    } catch (cause) {
      if (!(cause instanceof Revision.ConflictError)) throw cause
      const current = cause.current as Revision.Entry<ConnectionStore.Record> | undefined
      return {
        conflict: {
          fields: conflictFields("The connection changed in storage; reload and retry."),
          current: current ? connectionMetadata(current.value) : undefined,
        },
      }
    }
    await refreshConnections()
    await recordConnection("config.connection.updated", next, actor.id)
    return { connection: connectionMetadata(next) }
  }

  /** Which connection changed and how it is set up, never a token, client secret or digest of one. */
  function recordConnection(
    type: Extract<Audit.ConfigType, `config.connection.${string}`>,
    record: ConnectionStore.Record,
    actorID: string | null,
  ) {
    const { id, toolboxID, authSchemeID, scope, ownerID, clientID, secret, disabled } = record
    const state = { id, toolboxID, authSchemeID, scope, ownerID, clientID, secret, disabled }
    return recordConfig(type, actorID, id, null, Hash.sha256(state))
  }

  async function deleteConnection(record: ConnectionStore.Record, actorID: string | null) {
    const removed = await connectionStore.remove(record.id)
    if (removed) await recordConnection("config.connection.removed", record, actorID)
    return removed
  }

  async function removeConnection(id: string, actor: Auth.Actor): Promise<boolean> {
    const record = await connectionStore.get(id)
    if (!record || !Access.canManage(record.ownerID, actor)) return false
    const removed = await deleteConnection(record, actor.id)
    if (removed) await refreshConnections()
    return removed
  }

  async function startOAuth(input: Connection.OAuthStartInput, actor: Auth.Actor): Promise<OAuthStartResult> {
    await refreshConnections()
    if (!secretBox)
      return { errors: [{ path: ["authSchemeID"], message: "No secret keyring is configured for OAuth attempts" }] }
    const approvedOnly = !Access.isAdmin(actor) && input.scope === "personal"
    const found = schemeOf(input.toolboxID, input.authSchemeID, approvedOnly ? "published" : "draft")
    if ("error" in found) return { errors: [{ path: ["toolboxID"], message: found.error }] }
    const scheme = found.scheme
    if (scheme.type !== "oauth2" || scheme.flow !== "authorizationCode")
      return {
        errors: [{ path: ["authSchemeID"], message: "OAuth start needs an authorization-code auth scheme" }],
      }
    if (input.scope === "shared") Access.requireAdmin(actor)
    const configuredOrigin = options.env?.XONE_PUBLIC_ORIGIN?.trim()
    if (!configuredOrigin)
      return {
        errors: [
          {
            path: ["toolboxID"],
            message: "Set XONE_PUBLIC_ORIGIN to the configured server origin to build the OAuth redirect URI",
          },
        ],
      }
    let origin: URL
    try {
      origin = new URL(configuredOrigin)
    } catch {
      return { errors: [{ path: ["toolboxID"], message: "XONE_PUBLIC_ORIGIN is not a valid URL" }] }
    }
    if (
      (origin.protocol !== "http:" && origin.protocol !== "https:") ||
      !origin.host ||
      origin.username !== "" ||
      origin.password !== "" ||
      origin.search !== "" ||
      origin.hash !== ""
    )
      return {
        errors: [
          { path: ["toolboxID"], message: "XONE_PUBLIC_ORIGIN must be an absolute http or https server origin" },
        ],
      }
    const redirectURI = `${origin.origin}${Api.routes.connection.oauthCallback.path}`
    const ownerID = input.scope === "personal" ? actor.id : null
    let target: ConnectionStore.Record | undefined
    let registration: ConnectionStore.Record | undefined
    let targetOwnerID: string | null = null
    if (input.scope === "personal") {
      if (input.connectionID) {
        target = await connectionStore.get(input.connectionID)
        if (
          !target ||
          target.scope !== "personal" ||
          target.toolboxID !== input.toolboxID ||
          target.authSchemeID !== input.authSchemeID ||
          target.ownerID === null ||
          !Access.canManage(target.ownerID, actor)
        )
          return { errors: [{ path: ["connectionID"], message: "No matching personal connection to authorize" }] }
        targetOwnerID = target.ownerID
      } else {
        target = await connectionStore.find({
          toolboxID: input.toolboxID,
          authSchemeID: input.authSchemeID,
          scope: "personal",
          ownerID: ownerID!,
        })
        targetOwnerID = ownerID
      }
      registration = await connectionStore.find({
        toolboxID: input.toolboxID,
        authSchemeID: input.authSchemeID,
        scope: "shared",
      })
    } else {
      const shared = input.connectionID
        ? await connectionStore.get(input.connectionID)
        : await connectionStore.find({
            toolboxID: input.toolboxID,
            authSchemeID: input.authSchemeID,
            scope: "shared",
          })
      if (
        !shared ||
        shared.scope !== "shared" ||
        shared.toolboxID !== input.toolboxID ||
        shared.authSchemeID !== input.authSchemeID
      )
        return {
          errors: [
            {
              path: ["connectionID"],
              message: "Create the shared OAuth connection with its client registration first",
            },
          ],
        }
      target = shared
      registration = shared
      targetOwnerID = null
    }
    if (target?.disabled) return { errors: [{ path: ["connectionID"], message: "This connection is disabled" }] }
    if (!registration?.clientID || !registration.sealed.clientSecret)
      return {
        errors: [
          {
            path: ["authSchemeID"],
            message: "An admin must configure the shared OAuth client registration first",
          },
        ],
      }
    if (registration.disabled)
      return {
        errors: [{ path: ["authSchemeID"], message: "The OAuth client registration is disabled" }],
      }
    if (!matchesSchemeFingerprint(registration.fingerprint, input.toolboxID, scheme, registration.clientID))
      return {
        errors: [
          {
            path: ["authSchemeID"],
            message: `The OAuth client registration no longer matches auth scheme '${input.authSchemeID}'`,
          },
        ],
      }
    try {
      await ConnectionStore.open(secretBox, registration, "clientSecret", registration.sealed.clientSecret)
    } catch (cause) {
      return {
        errors: [
          {
            path: ["authSchemeID"],
            message: `The OAuth client registration could not be decrypted: ${message(cause)}`,
          },
        ],
      }
    }
    const fresh = OAuth.attempt()
    const stateHash = OAuth.hashState(fresh.state)
    const sealedVerifier = await secretBox.seal(stateHash, "oauth:verifier", fresh.verifier, "oauth-attempt")
    const now = Date.now()
    const pending: PendingOAuth = {
      stateHash,
      userID: targetOwnerID,
      actorID: actor.id,
      toolboxID: input.toolboxID,
      authSchemeID: input.authSchemeID,
      scope: input.scope,
      approvedOnly,
      connectionID: target?.id ?? null,
      fingerprint: fingerprintFor(input.toolboxID, scheme, registration.clientID),
      redirectURI,
      clientID: registration.clientID,
      clientConnectionID: registration.id,
      sealedVerifier,
      expiresAt: new Date(now + oauthPendingTtlMs).toISOString(),
      createdAt: new Date(now).toISOString(),
    }
    oauthPending.set(stateHash, pending)
    for (const [key, entry] of oauthPending) if (Date.parse(entry.expiresAt) <= now) oauthPending.delete(key)
    return {
      authorizationUrl: OAuth.authorizationUrl(scheme, {
        clientID: registration.clientID,
        redirectURI,
        state: fresh.state,
        codeChallenge: fresh.challenge,
      }),
    }
  }

  async function finishOAuth(
    query: Connection.OAuthCallbackQuery,
  ): Promise<{ ok: boolean; connection?: Connection.Metadata }> {
    const stateHash = OAuth.hashState(query.state)
    const pending = oauthPending.get(stateHash)
    if (!pending) return { ok: false }
    oauthPending.delete(stateHash)
    if (Date.parse(pending.expiresAt) <= Date.now()) return { ok: false }
    if (query.error || !query.code) return { ok: false }
    await refreshConnections()
    if (!secretBox) return { ok: false }
    const found = schemeOf(pending.toolboxID, pending.authSchemeID, pending.approvedOnly ? "published" : "draft")
    if ("error" in found) return { ok: false }
    const scheme = found.scheme
    if (scheme.type !== "oauth2" || scheme.flow !== "authorizationCode") return { ok: false }
    if (
      !matchesSchemeFingerprint(
        pending.fingerprint,
        pending.toolboxID,
        scheme,
        pending.fingerprint.clientRegistrationID,
      )
    )
      return { ok: false }
    const registration = await connectionStore.get(pending.clientConnectionID)
    if (
      !registration ||
      registration.clientID !== pending.clientID ||
      !registration.sealed.clientSecret ||
      registration.disabled ||
      !matchesSchemeFingerprint(registration.fingerprint, pending.toolboxID, scheme, registration.clientID)
    )
      return { ok: false }
    let clientSecret: string
    try {
      clientSecret = await ConnectionStore.open(
        secretBox,
        registration,
        "clientSecret",
        registration.sealed.clientSecret,
      )
    } catch {
      return { ok: false }
    }
    let verifier: string
    try {
      verifier = await secretBox.open(stateHash, "oauth:verifier", pending.sealedVerifier, "oauth-attempt")
    } catch {
      return { ok: false }
    }
    let token: OAuth.TokenResponse
    try {
      token = await OAuth.requestToken({
        tokenUrl: scheme.tokenUrl,
        params: {
          grant_type: "authorization_code",
          code: query.code,
          redirect_uri: pending.redirectURI,
          client_id: pending.clientID,
          client_secret: clientSecret,
          code_verifier: verifier,
        },
        approvedInternalHosts: approvedInternalHosts(),
      })
    } catch {
      return { ok: false }
    }
    const ownerID = pending.scope === "personal" ? pending.userID : null
    if (pending.scope === "personal" && ownerID === null) return { ok: false }
    let entry = pending.connectionID ? await connectionEntry(pending.connectionID) : undefined
    if (!entry && pending.scope === "personal" && ownerID) {
      const existing = await connectionStore.find({
        toolboxID: pending.toolboxID,
        authSchemeID: pending.authSchemeID,
        scope: "personal",
        ownerID,
      })
      if (existing) entry = await connectionEntry(existing.id)
    }
    if (
      entry &&
      (entry.value.disabled ||
        entry.value.scope !== pending.scope ||
        entry.value.ownerID !== ownerID ||
        entry.value.toolboxID !== pending.toolboxID ||
        entry.value.authSchemeID !== pending.authSchemeID)
    )
      return { ok: false }
    const now = new Date().toISOString()
    const base: ConnectionStore.Record = entry?.value ?? {
      id: Id.create("connection"),
      toolboxID: pending.toolboxID,
      authSchemeID: pending.authSchemeID,
      scope: pending.scope,
      status: "needs_authorization",
      ownerID,
      secretOwnerID: ownerID,
      envFallback: false,
      secret: null,
      clientID: null,
      sealed: { clientSecret: null, accessToken: null, refreshToken: null },
      scopes: [],
      tokenExpiresAt: null,
      fingerprint: pending.fingerprint,
      disabled: false,
      createdAt: now,
      updatedAt: now,
    }
    const sealedAccess = await ConnectionStore.seal(secretBox, base, "accessToken", token.accessToken)
    const sealedRefresh =
      token.refreshToken === undefined
        ? null
        : await ConnectionStore.seal(secretBox, base, "refreshToken", token.refreshToken)
    const next: ConnectionStore.Record = {
      ...base,
      status: "authorized",
      sealed: { clientSecret: base.sealed.clientSecret, accessToken: sealedAccess, refreshToken: sealedRefresh },
      scopes: token.scopes ?? scheme.scopes,
      tokenExpiresAt: expiresAtFrom(token.expiresInSeconds),
      fingerprint: pending.fingerprint,
      updatedAt: now,
    }
    try {
      if (entry) await connectionStore.update(next, entry.revision)
      else await connectionStore.create(next)
    } catch {
      return { ok: false }
    }
    await refreshConnections()
    await recordConnection("config.connection.authorized", next, pending.actorID)
    return { ok: true, connection: connectionMetadata(next) }
  }

  interface CompileContext {
    toolboxID?: string
    toolboxVersion?: number
    ownerID?: string | null
    envFallback?: boolean
    authModes?: Record<string, AgentSpecContract.AuthMode>
    /** Explicit resolving user for toolbox tests, instead of looking up the active run. */
    userID?: string | null
  }

  function scopeTool(tool: Tool.Info): Tool.Info {
    const { lookup } = tool
    return {
      ...tool,
      execute: (input, context) => sessionScoped.run({ runID: context.runID }, () => tool.execute(input, context)),
      ...(lookup
        ? { lookup: (key, options) => sessionScoped.run({ runID: options.runID }, () => lookup(key, options)) }
        : {}),
    }
  }

  function mcpSourceOf(spec: Toolbox.Spec) {
    const index = spec.sources.findIndex((source) => source.type === "mcp")
    const source = spec.sources[index]
    return source?.type === "mcp" ? { index, source } : undefined
  }

  function mcpSourceKey(toolboxID: string, version: number, sourceID: string) {
    return `toolbox:${toolboxID}:${version}:${sourceID}`
  }

  function mcpTargetOf(
    spec: Toolbox.Spec,
    source: Toolbox.McpSource,
    head: Pick<ToolboxStore.HeadRecord, "id" | "ownerID" | "envFallback">,
    version: number,
  ) {
    return {
      id: mcpSourceKey(head.id, version, source.id),
      prefix: spec.prefix,
      transport: source.transport,
      mayUseEnv: () => effectiveEnvFallback(head.ownerID, head.envFallback),
    } satisfies McpServers.Target
  }

  function selectedMcpTools(source: Toolbox.McpSource, tools: Tool.Info[]) {
    if (source.tools === undefined) return tools
    const allowed = new Set(source.tools)
    return tools.filter((tool) => allowed.has(tool.remoteName ?? tool.name) || allowed.has(tool.name))
  }

  function mcpToolFromSnapshot(live: Tool.Info, definition: Toolbox.Definition): Tool.Info {
    const next: Tool.Info = {
      ...live,
      name: definition.name,
      description: definition.description,
      parameters: definition.parameters,
      strict: definition.strict,
    }
    if (definition.outputSchema === undefined) delete next.outputSchema
    else next.outputSchema = definition.outputSchema
    if (definition.annotations === undefined) delete next.annotations
    else next.annotations = definition.annotations
    if (definition.remoteName === undefined) delete next.remoteName
    else next.remoteName = definition.remoteName
    return next
  }

  function withMcpPin(
    tool: Tool.Info,
    spec: Toolbox.Spec,
    source: Toolbox.McpSource,
    context: CompileContext,
  ): Tool.Info {
    const pin: Toolbox.ToolPin = {
      ...(context.toolboxID === undefined ? {} : { toolboxID: context.toolboxID }),
      ...(context.toolboxVersion === undefined ? {} : { toolboxVersion: context.toolboxVersion }),
      sourceID: source.id,
      toolName: tool.name,
      definitionHash: Tool.hash(tool),
    }
    return { ...tool, pin }
  }

  function compileMcpTools(
    spec: Toolbox.Spec,
    source: Toolbox.McpSource,
    context: CompileContext,
    liveTools: Tool.Info[],
  ): Tool.Info[] {
    if (context.toolboxID === undefined || context.toolboxVersion === undefined)
      throw new Error("An MCP toolbox source needs a toolbox version to compile")
    const selected = selectedMcpTools(source, liveTools)
    const key = snapshotKey(context.toolboxID, context.toolboxVersion)
    const published = versionsOf(context.toolboxID).some(
      (version) => version.version === context.toolboxVersion && version.status === "published",
    )
    if (!published) return selected.map((tool) => withMcpPin(tool, spec, source, context))
    return (toolboxSnapshots.get(key) ?? []).map((snapshot) => {
      const definition = snapshot.definition
      const live =
        selected.find(
          (tool) =>
            tool.name === definition.name &&
            (definition.remoteName === undefined || tool.remoteName === definition.remoteName),
        ) ?? selected.find((tool) => definition.remoteName !== undefined && tool.remoteName === definition.remoteName)
      if (!live) throw new Error(`MCP tool '${snapshot.toolName}' is missing from the server`)
      if (Tool.hash(live) !== snapshot.hash)
        throw new Error(
          `MCP tool '${snapshot.toolName}' changed on the server; sync the source and publish a new version`,
        )
      return withMcpPin(mcpToolFromSnapshot(live, definition), spec, source, context)
    })
  }

  function compileTools(spec: Toolbox.Spec, context: CompileContext = {}): Tool.Info[] {
    const ownerID = context.ownerID ?? null
    const envFallback = context.envFallback ?? true
    const scope = { toolboxID: context.toolboxID, users: [ownerID, context.userID] }
    const safe = redactSpec(spec, ownerID, envFallback, scope)
    const source = safe.sources[0]
    if (!source) throw new Error("Toolbox has no source")
    if (source.type === "native")
      return Native.tools({
        ...options.native,
        memory: memoryStore,
        isOptedOut: async (userID) => (await memoryStore.preferences(userID)).optedOut,
        memoryStartedAt: turnStartedAt,
        redactMemory: (text, context) =>
          redactText(text, [
            ...(runSecrets.get(context.runID) ?? redactionValues()),
            ...(context.userID ? secrets.valuesFor(context.userID) : []),
          ]),
        knowledge: knowledgeToolStore,
        ...(context.toolboxID === undefined ? {} : { toolboxID: context.toolboxID }),
        ...(context.toolboxVersion === undefined ? {} : { toolboxVersion: context.toolboxVersion }),
        source,
        category: safe.category,
      })
    if (source.type === "mcp") {
      if (context.toolboxID === undefined || context.toolboxVersion === undefined)
        throw new Error("An MCP toolbox source needs a toolbox version to compile")
      const connection = mcp.get(mcpSourceKey(context.toolboxID, context.toolboxVersion, source.id))
      if ("error" in connection) throw new Error(connection.error)
      return compileMcpTools(spec, source, context, connection.tools)
    }
    const auth = spec.auth ?? []
    const apiSource: Toolbox.ApiSource = source.type === "openapi" ? { ...source, type: "api" } : source
    const tools = HttpOperation.tools({
      ...(context.toolboxID === undefined ? {} : { toolboxID: context.toolboxID }),
      ...(context.toolboxVersion === undefined ? {} : { toolboxVersion: context.toolboxVersion }),
      prefix: safe.prefix,
      source: apiSource,
      category: safe.category,
      resolveSecret: (name) => resolveSecretValue(name, ownerID, envFallback),
      ...(auth.length ? { auth, resolveAuth: (scheme: Toolbox.AuthScheme) => resolveAuthValue(scheme, context) } : {}),
      approvedInternalHosts: approvedInternalHosts(),
      knownSecrets: knownSecrets(spec, ownerID, envFallback, scope),
    })
    const operations = new Map<string, Toolbox.HttpOperation>(
      source.operations.map((operation) => [`${safe.prefix}_${operation.name}`, operation]),
    )
    const annotatedTools = tools.map((tool) => {
      const operation = operations.get(tool.name)
      if (!operation) return tool
      const annotated: Tool.Info = {
        ...tool,
        annotations: annotationsFor(operation),
        ...(operation.output?.schema === undefined ? {} : { outputSchema: operation.output.schema }),
      }
      return tool.pin ? { ...annotated, pin: { ...tool.pin, definitionHash: Tool.hash(annotated) } } : annotated
    })
    const toolboxID = context.toolboxID
    if (!auth.length) return annotatedTools
    if (toolboxID === undefined) return annotatedTools.map(scopeTool)
    const connections = (run: { userID?: string }) =>
      Promise.all(
        auth.map(async (scheme): Promise<Tool.Target> => {
          const resolved = { ...context, userID: context.userID ?? run.userID }
          const picked = await pickConnection(scheme, resolved)
          const named = { toolboxID, authSchemeID: scheme.id }
          if (!("record" in picked))
            return { ...named, state: picked.state, ...(await connectable(scheme, resolved, picked.state, spec.name)) }
          const { record } = picked
          const state = connectionState(record, scheme, resolved)
          return {
            ...named,
            connectionID: record.id,
            scope: record.scope,
            ...(record.ownerID === null ? {} : { ownerID: record.ownerID }),
            state,
            ...(await connectable(scheme, resolved, state, spec.name)),
          }
        }),
      )
    return annotatedTools.map((tool) => scopeTool({ ...tool, connections }))
  }

  function snapshotsOf(
    spec: Toolbox.Spec,
    toolboxID: string,
    version: number,
    ownerID: string | null = null,
    envFallback = true,
  ): ToolboxStore.SnapshotRecord[] {
    return compileTools(spec, { toolboxID, toolboxVersion: version, ownerID, envFallback }).map((tool) => ({
      toolboxID,
      version,
      toolName: tool.name,
      definition: Tool.definition(tool),
      hash: Tool.hash(tool),
    }))
  }

  function validateMcpSource(
    spec: Toolbox.Spec,
    source: Toolbox.McpSource,
    ownerID: string | null,
    envFallback: boolean,
  ): Toolbox.FieldError[] {
    const errors: Toolbox.FieldError[] = []
    const fail = (path: (string | number)[], text: string) => void errors.push({ path, message: text })
    if (spec.sources.length !== 1) fail(["sources"], "A toolbox needs exactly one MCP source")
    if (!/^[a-z0-9][a-z0-9-]*$/.test(spec.prefix) || spec.prefix.length > 24)
      fail(["prefix"], "Use lowercase letters, digits and - (at most 24)")
    if (source.transport.type !== "http")
      fail(["sources", 0, "transport"], "Stdio MCP servers are not supported; use an HTTP MCP server instead")
    else {
      const [name] = McpServers.refused(source.transport, state.settings.registry.allowEnv)
      if (name)
        fail(
          ["sources", 0, "transport", "headers"],
          `Environment variable ${name} is not allowed; enable it in settings registry.allowEnv`,
        )
      else if (McpServers.envNames(source.transport).length && !effectiveEnvFallback(ownerID, envFallback))
        fail(["sources", 0, "transport", "headers"], McpServers.OWNER_NEEDS_ADMIN)
    }
    const seen = new Set<string>()
    source.tools?.forEach((name, index) => {
      if (seen.has(name)) fail(["sources", 0, "tools", index], `Tool '${name}' is listed twice`)
      seen.add(name)
    })
    return errors
  }

  function validateSpec(
    spec: Toolbox.Spec,
    ownerID: string | null = null,
    envFallback = true,
    toolboxID?: string,
  ): Toolbox.FieldError[] {
    const source = spec.sources[0]
    if (source?.type === "mcp") return validateMcpSource(spec, source, ownerID, envFallback)
    const apiSpec = source?.type === "openapi" ? { ...spec, sources: [apiSourceOf(source)] } : spec
    const errors = source?.type === "native" ? Native.validateSpec(spec) : HttpOperation.validateSpec(apiSpec)
    if (errors.length) return errors
    const endpointErrors: Toolbox.FieldError[] = []
    const approved = approvedInternalHosts()
    const endpointAllowed = (value: string) => {
      try {
        const url = new URL(value)
        const host = url.hostname
          .replace(/^\[|\]$/g, "")
          .replace(/\.$/, "")
          .toLowerCase()
        const allowedInternal = approved.some((pattern) => Egress.matches(pattern, host))
        if (host === "localhost" || host.endsWith(".localhost")) return allowedInternal
        return !(isIP(host) !== 0 && Egress.blocked(host)) || allowedInternal
      } catch {
        return false
      }
    }
    ;(spec.auth ?? []).forEach((scheme, index) => {
      if (scheme.type !== "oauth2") return
      if (scheme.authorizationUrl && !endpointAllowed(scheme.authorizationUrl))
        endpointErrors.push({
          path: ["auth", index, "authorizationUrl"],
          message: "Use a public https URL, or ask the operator to approve the internal host",
        })
      if (!endpointAllowed(scheme.tokenUrl))
        endpointErrors.push({
          path: ["auth", index, "tokenUrl"],
          message: "Use a public https URL, or ask the operator to approve the internal host",
        })
    })
    if (endpointErrors.length) return endpointErrors
    try {
      compileTools(spec, { ownerID, envFallback, ...(toolboxID === undefined ? {} : { toolboxID }) })
    } catch (cause) {
      return [{ path: ["sources"], message: message(cause) }]
    }
    return []
  }

  function apiSourceOf(source: Toolbox.OpenApiSource): Toolbox.ApiSource {
    return {
      type: "api",
      id: source.id,
      name: source.name,
      baseUrl: source.baseUrl,
      credentials: source.credentials,
      allowHosts: source.allowHosts,
      limits: source.limits,
      operations: source.operations,
    }
  }

  async function compileOpenApiSources(
    spec: Toolbox.Spec,
  ): Promise<{ spec: Toolbox.Spec } | { errors: Toolbox.FieldError[] }> {
    const errors: Toolbox.FieldError[] = []
    const sources: Toolbox.ToolboxSourceRef[] = []
    for (const [index, source] of spec.sources.entries()) {
      if (source.type !== "openapi") {
        sources.push(source)
        continue
      }
      const compiled = await ToolboxOpenApi.compileSource(options.files, source)
      if ("errors" in compiled) {
        errors.push(
          ...compiled.errors.map((error) => ({
            path: ["sources", index, ...error.path],
            message: error.message,
          })),
        )
        continue
      }
      sources.push({ ...source, operations: compiled.operations })
    }
    return errors.length ? { errors } : { spec: { ...spec, sources } }
  }

  async function addMarketplace(id: string, actor: Auth.Actor): Promise<SavedMarketplace | undefined> {
    const spec = MarketplaceCatalog.specOf(id)
    if (!spec) return undefined
    const existing = [...toolboxHeads.values()].find(
      (head) => !head.deletedAt && head.name.toLowerCase() === spec.name.toLowerCase(),
    )
    if (existing) {
      if (!canReadHead(existing, actor))
        return { errors: [{ path: ["name"], message: `A toolbox named '${spec.name}' already exists` }] }
      return { created: false, detail: detailOf(existing) }
    }
    const saved = await saveToolbox(spec, undefined, actor)
    if ("detail" in saved) return { created: true, detail: saved.detail }
    return saved
  }

  async function createCustomConnection(
    rawInput: Marketplace.CustomInput,
    actor: Auth.Actor,
  ): Promise<SavedMarketplace> {
    const parsed = Marketplace.CustomInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const spec = MarketplaceCatalog.customSpec(parsed.data)
    if ("errors" in spec) return spec
    const saved = await saveToolbox(spec, undefined, actor)
    if ("detail" in saved) return { created: true, detail: saved.detail }
    return saved
  }

  async function saveToolbox(
    input: Toolbox.Input | Toolbox.UpdateInput,
    previous: ToolboxStore.HeadRecord | undefined,
    actor: Auth.Actor,
  ): Promise<SavedToolbox> {
    await refreshConnections()
    const expectedDraftVersion = "expectedDraftVersion" in input ? input.expectedDraftVersion : undefined
    if (previous && expectedDraftVersion !== undefined && expectedDraftVersion !== previous.draftVersion) {
      return {
        conflict: {
          fields: [
            {
              path: ["expectedDraftVersion"],
              message: `Draft is at version ${previous.draftVersion}; expected ${expectedDraftVersion}`,
            },
          ],
          current: detailOf(previous),
        },
      }
    }
    const parsed = Toolbox.Input.safeParse(input)
    if (!parsed.success)
      return {
        errors: parsed.error.issues.map((issue) => ({ path: issue.path.map(String), message: issue.message })),
      }
    const ownerID = previous ? previous.ownerID : actor.id
    const envFallback = previous ? previous.envFallback : actor.role === "admin"
    const compiled = await compileOpenApiSources(parsed.data)
    if ("errors" in compiled) return { errors: compiled.errors }
    const spec = redactSpec(compiled.spec, ownerID, envFallback, {
      ...(previous ? { toolboxID: previous.id } : {}),
      users: [ownerID],
    })
    if (previous && draftOf(previous)?.hash === Hash.sha256(spec)) {
      const stored = await toolboxStore.head(previous.id)
      if (
        stored &&
        stored.draftVersion === previous.draftVersion &&
        stored.publishedVersion === previous.publishedVersion &&
        stored.deletedAt === previous.deletedAt
      )
        return { detail: detailOf(previous) }
      await reloadToolboxState()
      return conflictAfterReload(previous.id, [
        { path: ["draftVersion"], message: "The toolbox changed in storage; reload and retry." },
      ])
    }
    const errors: Toolbox.FieldError[] = []
    const others = [...toolboxHeads.values()].filter((head) => !head.deletedAt && head.id !== previous?.id)
    if (others.some((head) => head.name.toLowerCase() === spec.name.toLowerCase())) {
      errors.push({ path: ["name"], message: `A toolbox named '${spec.name}' already exists` })
    }
    const previousSpec = previous && draftOf(previous)?.spec
    if (previous && previousSpec && previousSpec.prefix !== spec.prefix) {
      errors.push({ path: ["prefix"], message: "The prefix cannot change: policies name its tools by it" })
    }
    if (others.some((head) => draftOf(head)?.spec.prefix === spec.prefix)) {
      errors.push({ path: ["prefix"], message: `Another toolbox uses the prefix '${spec.prefix}'` })
    }
    if (previous) errors.push(...credentialErrors(spec, previous, actor, [previousSpec, publishedOf(previous)?.spec]))
    errors.push(...validateSpec(spec, ownerID, envFallback, previous?.id))
    if (errors.length) return { errors }
    const now = new Date().toISOString()
    const id = previous?.id ?? Id.create("toolbox")
    const versionNumber = Math.max(0, ...versionsOf(id).map((entry) => entry.version)) + 1
    const baseHead: ToolboxStore.HeadRecord = previous ?? {
      id,
      name: "",
      enabled: false,
      draftVersion: versionNumber,
      publishedVersion: null,
      ownerID,
      envFallback,
      visibility: "private",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    }
    const head = withActiveSpec(baseHead, spec, {
      id,
      draftVersion: versionNumber,
      publishedVersion: previous?.publishedVersion ?? null,
      ownerID,
      envFallback,
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
      deletedAt: null,
    })
    const version: ToolboxStore.VersionRecord = {
      id,
      version: versionNumber,
      spec,
      hash: Hash.sha256(spec),
      status: "draft",
      note: null,
      revertedFrom: null,
      ownerID,
      envFallback,
      createdAt: now,
      publishedAt: null,
    }
    if (previous) {
      const failed = await toolboxStore.save(head, version, expectedOf(previous)).then(
        () => false,
        (cause: unknown) => {
          if (cause instanceof ToolboxStore.ConflictError) return cause.message
          throw cause
        },
      )
      if (failed) {
        await reloadToolboxState()
        return conflictAfterReload(previous.id, [
          { path: ["draftVersion"], message: "The toolbox changed in storage; reload and retry." },
        ])
      }
    } else {
      await toolboxStore.create(head, version)
      await toolboxStore.saveMaintainers(head, [actor.id])
      toolboxMaintainers.set(id, [actor.id])
    }
    if (previous) await supersedePendingReviews(id, now)
    toolboxHeads.set(id, head)
    toolboxVersions.set(
      id,
      [...versionsOf(id), version].sort((a, b) => a.version - b.version),
    )
    await startToolboxMcpVersion(head, version.version, spec)
    refresh()
    return { detail: detailOf(head) }
  }

  async function forkToolbox(
    head: ToolboxStore.HeadRecord,
    rawInput: Toolbox.ForkInput,
    actor: Auth.Actor,
  ): Promise<SavedToolbox> {
    const parsed = Toolbox.ForkInput.safeParse(rawInput)
    if (!parsed.success)
      return {
        errors: parsed.error.issues.map((issue) => ({ path: issue.path.map(String), message: issue.message })),
      }
    const source =
      parsed.data.version === undefined
        ? (publishedOf(head) ?? draftOf(head))
        : versionsOf(head.id).find((entry) => entry.version === parsed.data.version)
    if (!source)
      return {
        errors: [
          {
            path: ["version"],
            message:
              parsed.data.version === undefined
                ? "The toolbox has no version to fork"
                : `Version ${parsed.data.version} does not exist`,
          },
        ],
      }
    const spec: Toolbox.Input = {
      ...source.spec,
      name: parsed.data.name,
      prefix: parsed.data.prefix,
      description: parsed.data.description,
    }
    return saveToolbox(spec, undefined, actor)
  }

  function validateToolbox(head: ToolboxStore.HeadRecord): Toolbox.Validation {
    const draft = draftOf(head)
    if (!draft) return { ok: false, errors: [{ path: ["id"], message: "The toolbox has no draft" }], tools: [] }
    const errors = validateSpec(draft.spec, head.ownerID, head.envFallback, head.id)
    let tools: Toolbox.Snapshot[] = []
    if (!errors.length) {
      try {
        tools = snapshotsOf(draft.spec, head.id, draft.version, head.ownerID, head.envFallback).map((snapshot) => ({
          toolName: snapshot.toolName,
          definition: snapshot.definition,
          hash: snapshot.hash,
        }))
      } catch (cause) {
        errors.push({ path: ["sources"], message: message(cause) })
      }
    }
    return { ok: errors.length === 0, errors, tools }
  }

  async function testToolbox(
    head: ToolboxStore.HeadRecord,
    rawInput: Toolbox.TestInput,
    actor: Auth.Actor,
  ): Promise<Toolbox.TestResult | { errors: Toolbox.FieldError[] }> {
    await refreshConnections()
    const input = Toolbox.TestInput.parse(rawInput)
    const draft = draftOf(head)
    const ownerID = head.ownerID
    const envFallback = head.envFallback
    const scope = { toolboxID: head.id, users: [actor.id] }
    const values = knownSecrets(draft?.spec, ownerID, envFallback, scope)
    const safe = draft ? redactSpec(draft.spec, ownerID, envFallback, scope) : undefined
    const testUserID = actor.role === "admin" ? null : actor.id
    const testAuthModes = Object.fromEntries(
      (safe?.auth ?? []).map((scheme) => [
        scheme.id,
        actor.role === "admin" ? ("shared" as const) : ("per-user" as const),
      ]),
    )
    const source = safe?.sources[0]
    const baseRequest: Toolbox.TestRequest = {
      method: "GET",
      url: Redact.text(source?.type === "api" ? source.baseUrl : "", values),
      headers: {},
    }
    if (!draft || !source || source.type !== "api") {
      return {
        passed: false,
        confirmationRequired: false,
        operation: input.operation,
        request: baseRequest,
        error:
          source?.type === "native"
            ? "Core toolbox tools are validated, not previewed here"
            : "The toolbox has no API source",
      }
    }
    const operation = source.operations.find((entry) => entry.name === input.operation)
    if (!operation) {
      return {
        passed: false,
        confirmationRequired: false,
        operation: input.operation,
        request: { ...baseRequest, method: "GET" },
        error: `Unknown operation '${input.operation}'`,
      }
    }
    let request: Toolbox.TestRequest
    try {
      request = HttpOperation.preview(
        {
          prefix: safe!.prefix,
          source,
          operation,
          ...(safe!.auth?.length ? { auth: safe!.auth } : {}),
          knownSecrets: values,
        },
        input.arguments,
      )
    } catch (cause) {
      const result: Toolbox.TestResult = {
        passed: false,
        confirmationRequired: false,
        operation: input.operation,
        request: { ...baseRequest, method: operation.method },
        error: Redact.text(message(cause), values),
      }
      await recordTest(head, draft.version, input, result, actor)
      return result
    }
    const binding = Hash.sha256({
      actorID: actor.id,
      toolboxID: head.id,
      draftVersion: draft.version,
      draftHash: draft.hash,
      operation: operation.name,
      arguments: input.arguments,
      risk: operation.risk,
      request,
    })
    let confirmed = false
    if (operation.risk === "read") {
      if (input.confirmationToken !== undefined) {
        const errors = verifyConfirmation(input.confirmationToken, binding)
        if (errors.length) return { errors }
        confirmations.delete(input.confirmationToken)
      }
      confirmed = true
    } else if (!input.confirm) {
      const token = crypto.randomUUID()
      pruneConfirmations()
      confirmations.set(token, { binding, expiresAt: Date.now() + confirmationTtlMs })
      return {
        passed: false,
        confirmationRequired: true,
        confirmationToken: token,
        operation: input.operation,
        request,
      }
    } else {
      const errors = verifyConfirmation(input.confirmationToken, binding)
      if (errors.length) return { errors }
      confirmations.delete(input.confirmationToken!)
      confirmed = true
    }
    if (!confirmed) return { passed: false, confirmationRequired: false, operation: input.operation, request }
    // A draft may hold references nobody approved; a non-owner's test sends only what the published version does.
    const refused = credentialErrors(draft.spec, head, actor, [publishedOf(head)?.spec])[0]
    if (refused) {
      const result: Toolbox.TestResult = {
        passed: false,
        confirmationRequired: false,
        operation: input.operation,
        request,
        error: "This draft has a credential that is not published yet; its owner or an admin must test it",
      }
      await recordTest(head, draft.version, input, result, actor)
      return result
    }
    const tool = HttpOperation.create({
      toolboxID: head.id,
      toolboxVersion: draft.version,
      prefix: safe!.prefix,
      source,
      operation,
      category: safe!.category,
      resolveSecret: (name) => resolveSecretValue(name, ownerID, envFallback),
      ...(safe!.auth?.length
        ? {
            auth: safe!.auth,
            resolveAuth: (scheme: Toolbox.AuthScheme) =>
              resolveAuthValue(scheme, {
                toolboxID: head.id,
                toolboxVersion: draft.version,
                ownerID,
                envFallback,
                authModes: testAuthModes,
                userID: testUserID,
              }),
          }
        : {}),
      approvedInternalHosts: approvedInternalHosts(),
      knownSecrets: values,
    })
    const registry = Tool.registry([tool])
    const prepared = registry.prepare(tool.name, JSON.stringify(input.arguments))
    const result: Toolbox.TestResult =
      "error" in prepared
        ? {
            passed: false,
            confirmationRequired: false,
            operation: input.operation,
            request,
            error: prepared.error,
          }
        : await registry
            .execute(prepared, { runID: "toolbox_test", callID: Id.create("toolboxTest"), step: 1 })
            .then((outcome) => ({
              passed: !outcome.isError,
              confirmationRequired: false,
              operation: input.operation,
              request,
              ...(outcome.isError ? { error: outcome.output } : { output: outcome.output }),
            }))
    await recordTest(head, draft.version, input, result, actor)
    return result
  }

  async function testMcpSource(
    head: ToolboxStore.HeadRecord,
    input: Toolbox.SourceTestInput,
    actor: Auth.Actor,
  ): Promise<Toolbox.SourceTestResult | { errors: Toolbox.FieldError[] }> {
    const draft = draftOf(head)
    if (!draft) return { errors: [{ path: ["id"], message: "The toolbox has no draft" }] }
    const sourceID = input.sourceID ?? draft.spec.sources.find((source) => source.type === "mcp")?.id
    const index = draft.spec.sources.findIndex((source) => source.type === "mcp" && source.id === sourceID)
    const source = draft.spec.sources[index]
    if (source?.type !== "mcp")
      return {
        errors: [
          {
            path: index < 0 ? ["sourceID"] : ["sources", index, "type"],
            message: index < 0 ? `Unknown MCP source '${sourceID ?? ""}'` : `Source '${sourceID}' is not an MCP source`,
          },
        ],
      }
    const staticErrors = validateMcpSource(draft.spec, source, head.ownerID, head.envFallback)
    if (staticErrors.length) return { errors: staticErrors }
    const refused = credentialErrors(draft.spec, head, actor, [publishedOf(head)?.spec])
    if (refused.length) return { errors: refused }
    const discovered = await mcp.test(mcpTargetOf(draft.spec, source, head, draft.version)).then(
      (tools) => ({ tools }),
      (cause: unknown) => ({ error: message(cause) }),
    )
    if ("error" in discovered)
      return {
        errors: [
          {
            path: ["sources", index, "transport"],
            message: `Cannot connect: ${discovered.error}`,
          },
        ],
      }
    return {
      tools: discovered.tools.map((tool) => ({ name: tool.name, description: tool.description })),
    }
  }

  function verifyConfirmation(token: string | undefined, binding: string): Toolbox.FieldError[] {
    if (!token)
      return [{ path: ["confirmationToken"], message: "Preview the request first; confirmationToken is required." }]
    const entry = confirmations.get(token)
    if (!entry) return [{ path: ["confirmationToken"], message: "Unknown confirmation token; preview the test again." }]
    if (entry.expiresAt <= Date.now()) {
      confirmations.delete(token)
      return [{ path: ["confirmationToken"], message: "Confirmation expired; preview the test again." }]
    }
    if (entry.binding !== binding)
      return [
        {
          path: ["confirmationToken"],
          message: "The draft or arguments changed since the preview; preview the test again.",
        },
      ]
    return []
  }

  function pruneConfirmations() {
    const now = Date.now()
    for (const [token, entry] of confirmations) if (entry.expiresAt <= now) confirmations.delete(token)
  }

  async function recordTest(
    head: ToolboxStore.HeadRecord,
    version: number,
    input: Toolbox.TestInput,
    result: Toolbox.TestResult,
    actor: Auth.Actor,
  ) {
    const values = knownSecrets(draftOf(head)?.spec, head.ownerID, head.envFallback, {
      toolboxID: head.id,
      users: [actor.id],
    })
    const record: Toolbox.TestRecord = {
      id: Id.create("toolboxTest") as Toolbox.TestRecord["id"],
      toolboxID: head.id as Toolbox.TestRecord["toolboxID"],
      version,
      operation: input.operation,
      input: Redact.value(input.arguments, values) as Record<string, unknown>,
      result: Redact.value(result, values) as Toolbox.TestResult,
      passed: result.passed,
      createdAt: new Date().toISOString(),
    }
    await toolboxStore.addTest(record)
    toolboxTests.push(record)
  }

  function expectedConflict(
    head: ToolboxStore.HeadRecord,
    input: { expectedDraftVersion?: number; expectedPublishedVersion?: number | null },
  ): { conflict: Toolbox.Conflict } | undefined {
    const fields: Toolbox.FieldError[] = []
    if (input.expectedDraftVersion !== undefined && input.expectedDraftVersion !== head.draftVersion)
      fields.push({
        path: ["expectedDraftVersion"],
        message: `Draft is at version ${head.draftVersion}; expected ${input.expectedDraftVersion}`,
      })
    if (input.expectedPublishedVersion !== undefined && input.expectedPublishedVersion !== head.publishedVersion)
      fields.push({
        path: ["expectedPublishedVersion"],
        message: `Published version is ${head.publishedVersion ?? "none"}; expected ${input.expectedPublishedVersion ?? "none"}`,
      })
    return fields.length ? { conflict: { fields, current: detailOf(head) } } : undefined
  }

  async function publishVersion(
    head: ToolboxStore.HeadRecord,
    target: ToolboxStore.VersionRecord,
    note: string | null,
    revertedFrom: number | null,
    finalize?: { review: ToolboxReview.Record; actor: Auth.Actor; decisionNote: string | null },
    release: { requestedBump?: Toolbox.Bump; rollback?: boolean } = {},
  ): Promise<SavedToolbox> {
    await refreshConnections()
    const errors = validateSpec(target.spec, head.ownerID, head.envFallback, head.id)
    if (errors.length) return { errors }
    const now = new Date().toISOString()
    const versionNumber = Math.max(0, ...versionsOf(head.id).map((entry) => entry.version)) + 1
    const mcpSource = mcpSourceOf(target.spec)
    if (mcpSource) {
      const failed = await mcp.replace(mcpTargetOf(target.spec, mcpSource.source, head, versionNumber)).then(
        () => undefined,
        (cause: unknown) => message(cause),
      )
      if (failed)
        return {
          errors: [{ path: ["sources", mcpSource.index, "transport"], message: `Cannot connect: ${failed}` }],
        }
    }
    const snapshots = snapshotsOf(target.spec, head.id, versionNumber, head.ownerID, head.envFallback)
    const version: ToolboxStore.VersionRecord = {
      id: head.id,
      version: versionNumber,
      semver: nextSemver(head, target.spec, snapshots, release),
      spec: target.spec,
      hash: Hash.sha256(target.spec),
      status: "published",
      note,
      revertedFrom,
      ownerID: head.ownerID,
      envFallback: head.envFallback,
      createdAt: now,
      publishedAt: now,
    }
    const finalized: ToolboxReview.Record | undefined = finalize
      ? {
          ...finalize.review,
          state: "approved",
          reviewerID: finalize.actor.id as ToolboxReview.Record["reviewerID"],
          reviewerName: finalize.actor.name,
          decisionNote: finalize.decisionNote,
          publishedVersion: versionNumber,
          decidedAt: now,
        }
      : undefined
    const updated = withActiveSpec(head, target.spec, { publishedVersion: versionNumber, updatedAt: now })
    const failed = await toolboxStore.publish(updated, version, snapshots, expectedOf(head), finalized).then(
      () => false,
      (cause: unknown) => {
        if (cause instanceof ToolboxStore.ConflictError) return cause.message
        throw cause
      },
    )
    if (failed) {
      await reloadToolboxState()
      return conflictAfterReload(head.id, [
        { path: ["publishedVersion"], message: "The toolbox changed in storage; reload and retry." },
      ])
    }
    toolboxHeads.set(head.id, updated)
    toolboxVersions.set(
      head.id,
      [...versionsOf(head.id), version].sort((a, b) => a.version - b.version),
    )
    toolboxSnapshots.set(snapshotKey(head.id, versionNumber), snapshots)
    if (finalized) rememberReview(finalized)
    await reconnectToolboxMcpFor(head.id, versionNumber)
    refresh()
    return { detail: detailOf(updated) }
  }

  async function publishToolbox(
    head: ToolboxStore.HeadRecord,
    input: Toolbox.PublishInput,
    actor: Auth.Actor,
  ): Promise<SavedToolbox> {
    const stale = expectedConflict(head, input)
    if (stale) return stale
    await refreshConnections()
    const draft = draftOf(head)
    if (!draft) return { errors: [{ path: ["id"], message: "The toolbox has no draft" }] }
    const values = knownSecrets(draft.spec, head.ownerID, head.envFallback, {
      toolboxID: head.id,
      users: [actor.id],
    })
    const note = input.note === undefined ? null : Redact.text(input.note, values)
    return publishVersion(head, draft, note, null, undefined, { requestedBump: input.bump })
  }

  async function changeLifecycle(
    id: string,
    versionNumber: number,
    action: AuditReport.LifecycleAction,
    actor: Auth.Actor,
  ): Promise<SavedVersion | undefined> {
    const head = activeHead(id)
    if (!head) return undefined
    Access.requireMaintain(maintainersOf(head), actor)
    const record = versionsOf(id).find((entry) => entry.version === versionNumber)
    if (!record) return undefined
    if (record.status !== "published")
      return { errors: [{ path: ["version"], message: `Version ${versionNumber} is not a published version` }] }
    const now = new Date().toISOString()
    const updated: ToolboxStore.VersionRecord = {
      ...record,
      ...(action === "deprecate" ? { deprecatedAt: record.deprecatedAt ?? now } : {}),
      ...(action === "undeprecate" ? { deprecatedAt: null } : {}),
      ...(action === "yank" ? { yankedAt: record.yankedAt ?? now } : {}),
    }
    await toolboxStore.updateVersion(updated)
    toolboxVersions.set(
      id,
      versionsOf(id).map((entry) => (entry.version === updated.version ? updated : entry)),
    )
    refresh()
    const entry = AuditReport.lifecycleEntry({
      action,
      toolboxID: head.id,
      version: updated.version,
      semver: semverOf(updated),
      actorID: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
    })
    lifecycleAudit.push(entry)
    await options.lifecycleAudit?.(entry)
    return { version: versionDetail(updated) }
  }

  function syncToolbox(id: string, sourceID: string, actor: Auth.Actor): Promise<SyncedToolbox | undefined>
  function syncToolbox(id: string, input: ToolboxSyncInput, actor: Auth.Actor): Promise<SyncedToolbox | undefined>
  function syncToolbox(
    id: string,
    sourceID: string,
    input: ToolboxSyncInput,
    actor: Auth.Actor,
  ): Promise<SyncedToolbox | undefined>
  async function syncToolbox(
    id: string,
    sourceIDOrInput: string | ToolboxSyncInput,
    inputOrActor?: ToolboxSyncInput | Auth.Actor,
    maybeActor?: Auth.Actor,
  ): Promise<SyncedToolbox | undefined> {
    const isActor = (value: unknown): value is Auth.Actor =>
      typeof value === "object" && value !== null && "role" in value && "id" in value
    const input: ToolboxSyncInput =
      typeof sourceIDOrInput === "string"
        ? maybeActor === undefined && isActor(inputOrActor)
          ? {}
          : ((inputOrActor as ToolboxSyncInput | undefined) ?? {})
        : sourceIDOrInput
    const actor =
      typeof sourceIDOrInput === "string"
        ? (maybeActor ?? (isActor(inputOrActor) ? inputOrActor : undefined))
        : isActor(inputOrActor)
          ? inputOrActor
          : maybeActor
    return serialize(async () => {
      const head = activeHead(id)
      if (!head) return undefined
      if (!actor) return { errors: [{ path: ["actor"], message: "An actor is required to sync a source" }] }
      Access.requireMaintain(maintainersOf(head), actor)
      const stale = expectedConflict(head, input)
      if (stale) return stale
      const draft = draftOf(head)
      if (!draft) return { errors: [{ path: ["id"], message: "The toolbox has no draft" }] }
      const sourceID =
        typeof sourceIDOrInput === "string"
          ? sourceIDOrInput
          : (sourceIDOrInput.sourceID ?? draft.spec.sources.find((source) => source.type === "mcp")?.id)
      const found = draft.spec.sources.find((source) => source.type === "mcp" && source.id === sourceID)
      if (found?.type !== "mcp") {
        const index = sourceID === undefined ? -1 : draft.spec.sources.findIndex((source) => source.id === sourceID)
        return {
          errors: [
            {
              path: index < 0 ? ["sourceID"] : ["sources", index, "type"],
              message:
                index < 0 ? `Unknown MCP source '${sourceID ?? ""}'` : `Source '${sourceID}' is not an MCP source`,
            },
          ],
        }
      }
      const staticErrors = validateMcpSource(draft.spec, found, head.ownerID, head.envFallback)
      if (staticErrors.length) return { errors: staticErrors }
      const discovered = await mcp.test(mcpTargetOf(draft.spec, found, head, draft.version)).then(
        (tools) => ({ tools }),
        (cause: unknown) => ({ error: message(cause) }),
      )
      if ("error" in discovered)
        return {
          errors: [
            {
              path: ["sources", draft.spec.sources.indexOf(found), "transport"],
              message: `Cannot connect: ${discovered.error}`,
            },
          ],
        }
      const selected = selectedMcpTools(found, discovered.tools)
      const after: ToolboxStore.SnapshotRecord[] = selected.map((tool) => ({
        toolboxID: head.id,
        version: 0,
        toolName: tool.name,
        definition: Tool.definition(tool),
        hash: Tool.hash(tool),
      }))
      const published = publishedOf(head)
      const before = published ? (toolboxSnapshots.get(snapshotKey(head.id, published.version)) ?? []) : []
      const diff: ToolboxSyncDiff = { tools: diffSnapshots(before, after) }
      const now = new Date().toISOString()
      const versionNumber = Math.max(0, ...versionsOf(head.id).map((entry) => entry.version)) + 1
      const version: ToolboxStore.VersionRecord = {
        id: head.id,
        version: versionNumber,
        spec: draft.spec,
        hash: Hash.sha256(draft.spec),
        status: "draft",
        note: null,
        revertedFrom: null,
        ownerID: head.ownerID,
        envFallback: head.envFallback,
        createdAt: now,
        publishedAt: null,
      }
      const updated = withActiveSpec(head, draft.spec, { draftVersion: versionNumber, updatedAt: now })
      const failed = await toolboxStore.save(updated, version, expectedOf(head)).then(
        () => false,
        (cause: unknown) => {
          if (cause instanceof ToolboxStore.ConflictError) return cause.message
          throw cause
        },
      )
      if (failed) {
        await reloadToolboxState()
        return conflictAfterReload(head.id, [
          { path: ["draftVersion"], message: "The toolbox changed in storage; reload and retry." },
        ])
      }
      await supersedePendingReviews(head.id, now)
      toolboxHeads.set(head.id, updated)
      toolboxVersions.set(
        head.id,
        [...versionsOf(head.id), version].sort((a, b) => a.version - b.version),
      )
      await startToolboxMcpVersion(updated, versionNumber, draft.spec)
      await reconnectToolboxMcpFor(head.id, versionNumber)
      refresh()
      return { detail: detailOf(updated), diff }
    })
  }

  function diffSnapshots(
    before: ToolboxStore.SnapshotRecord[],
    after: ToolboxStore.SnapshotRecord[],
  ): ToolDefinitionChange[] {
    const left = new Map(before.map((snapshot) => [snapshot.toolName, snapshot.hash]))
    const right = new Map(after.map((snapshot) => [snapshot.toolName, snapshot.hash]))
    return [...new Set([...left.keys(), ...right.keys()])].toSorted().flatMap((toolName) => {
      const first = left.get(toolName) ?? null
      const second = right.get(toolName) ?? null
      return first === second ? [] : [{ toolName, before: first, after: second }]
    })
  }

  async function rollbackToolbox(head: ToolboxStore.HeadRecord, input: Toolbox.RollbackInput): Promise<SavedToolbox> {
    const stale = expectedConflict(head, input)
    if (stale) return stale
    const target = versionsOf(head.id).find((entry) => entry.version === input.version && entry.status === "published")
    if (!target)
      return { errors: [{ path: ["version"], message: `Version ${input.version} is not a published version` }] }
    return publishVersion(head, target, null, target.version, undefined, { rollback: true })
  }

  async function importToolbox(
    head: ToolboxStore.HeadRecord,
    input: OpenApiContract.Input,
    actor: Auth.Actor,
  ): Promise<SavedImport> {
    const draft = draftOf(head)
    if (!draft) return { errors: [{ path: ["id"], message: "The toolbox has no draft" }] }
    if (draft.spec.sources[0]?.type === "native")
      return { errors: [{ path: ["sources"], message: "OpenAPI import needs an API source" }] }
    const parsed = ToolboxOpenApi.importDocument(input.document)
    if ("errors" in parsed) return { errors: parsed.errors }
    const preview = (detail: Toolbox.Detail, imported: string[]): SavedImport => ({
      result: { detail, info: parsed.info, operations: parsed.operations, warnings: parsed.warnings, imported },
    })
    if (input.operations === undefined) return preview(detailOf(head), [])
    const errors: Toolbox.FieldError[] = []
    if (!input.operations.length)
      errors.push({ path: ["operations"], message: "Select at least one operation to import" })
    const byKey = new Map(parsed.operations.map((candidate) => [candidate.key, candidate]))
    const firstSource = draft.spec.sources[0]
    const existingNames = new Set(firstSource?.type === "api" ? firstSource.operations.map((entry) => entry.name) : [])
    const seenKeys = new Set<string>()
    const chosen: Toolbox.HttpOperation[] = []
    input.operations.forEach((key, index) => {
      if (seenKeys.has(key)) {
        errors.push({ path: ["operations", index], message: `Operation '${key}' is selected more than once` })
        return
      }
      seenKeys.add(key)
      const candidate = byKey.get(key)
      if (!candidate) {
        errors.push({ path: ["operations", index], message: `Unknown operation '${key}' in the OpenAPI document` })
        return
      }
      if (!candidate.compatible || !candidate.operation) {
        const reason =
          candidate.warnings.map((warning) => warning.message).join("; ") || "not compatible with the toolbox executor"
        errors.push({ path: ["operations", index], message: `Operation '${key}' is incompatible: ${reason}` })
        return
      }
      if (existingNames.has(candidate.name)) {
        errors.push({
          path: ["operations", index],
          message: `Operation '${candidate.name}' already exists in the toolbox`,
        })
        return
      }
      chosen.push(candidate.operation)
    })
    if (errors.length) return { errors }
    const source = draft.spec.sources[0]
    if (!source || source.type !== "api")
      return { errors: [{ path: ["sources"], message: "The toolbox has no API source" }] }
    const merged: Toolbox.UpdateInput = {
      ...draft.spec,
      sources: [{ ...source, operations: [...source.operations, ...chosen] }, ...draft.spec.sources.slice(1)],
      expectedDraftVersion: input.expectedDraftVersion ?? head.draftVersion,
    }
    const saved = await saveToolbox(merged, head, actor)
    if ("errors" in saved) return { errors: saved.errors }
    if ("conflict" in saved) return { conflict: saved.conflict }
    return preview(saved.detail, input.operations)
  }

  async function syncSourceToolbox(
    head: ToolboxStore.HeadRecord,
    sourceID: string,
    input: Api.SyncInput,
    actor: Auth.Actor,
  ): Promise<SavedSync> {
    const draft = draftOf(head)
    if (!draft) return { errors: [{ path: ["id"], message: "The toolbox has no draft" }] }
    const index = draft.spec.sources.findIndex((entry) => entry.id === sourceID)
    if (index < 0) return { errors: [{ path: ["sourceID"], message: `No source '${sourceID}' in this toolbox` }] }
    const source = draft.spec.sources[index]
    if (!source || source.type !== "openapi")
      return { errors: [{ path: ["sourceID"], message: `Source '${sourceID}' is not an openapi source` }] }
    const expected = input.expectedDraftVersion ?? head.draftVersion
    if (expected !== head.draftVersion)
      return {
        conflict: {
          fields: [
            {
              path: ["expectedDraftVersion"],
              message: `Draft is at version ${head.draftVersion}; expected ${expected}`,
            },
          ],
          current: detailOf(head),
        },
      }
    const compiled = ToolboxOpenApi.compileDocument(source, input.document)
    if ("errors" in compiled) return { errors: compiled.errors }
    const stored = await FileStore.putOpenApiDocument(options.files, input.document)
    const same = stored.hash === source.document.hash
    if (same) await options.files.remove([FileStore.openApiDocumentKey(stored.fileID)])
    const nextSource: Toolbox.OpenApiSource = {
      ...source,
      document: same ? source.document : stored,
      operations: compiled.operations,
    }
    const sources = draft.spec.sources.map((entry, at) => (at === index ? nextSource : entry))
    const saved = await saveToolbox({ ...draft.spec, sources, expectedDraftVersion: expected }, head, actor)
    if ("errors" in saved || "conflict" in saved) {
      if (!same) await options.files.remove([FileStore.openApiDocumentKey(stored.fileID)])
      return "errors" in saved ? { errors: saved.errors } : { conflict: saved.conflict }
    }
    const beforeSpec = redactSpec(
      draft.spec,
      head.ownerID,
      head.envFallback,
      changeScope(head.id, [head.ownerID, actor.id]),
    )
    const beforeSource = beforeSpec.sources[index]
    const afterSource = saved.detail.spec.sources[index]
    const before = beforeSource?.type === "openapi" ? beforeSource.operations : []
    const after = afterSource?.type === "openapi" ? afterSource.operations : []
    return { result: { detail: saved.detail, diff: operationDiff(before, after) } }
  }

  function operationDiff(before: Toolbox.HttpOperation[], after: Toolbox.HttpOperation[]): Api.SyncChange[] {
    const left = new Map(before.map((operation) => [operation.name, operation]))
    const right = new Map(after.map((operation) => [operation.name, operation]))
    return [...new Set([...left.keys(), ...right.keys()])].toSorted().flatMap((name) => {
      const first = left.get(name) ?? null
      const second = right.get(name) ?? null
      if (first && second && Hash.sha256(first) === Hash.sha256(second)) return []
      return [{ name, before: first, after: second }]
    })
  }

  async function submitToolbox(
    head: ToolboxStore.HeadRecord,
    rawInput: ToolboxReview.SubmitInput,
    actor: Auth.Actor,
  ): Promise<SavedReview> {
    await refreshConnections()
    const parsed = ToolboxReview.SubmitInput.safeParse(rawInput)
    if (!parsed.success)
      return {
        errors: parsed.error.issues.map((issue) => ({ path: issue.path.map(String), message: issue.message })),
      }
    const stale = expectedConflict(head, parsed.data)
    if (stale && "conflict" in stale) return { conflict: stale.conflict }
    const draft = draftOf(head)
    if (!draft) return { errors: [{ path: ["id"], message: "The toolbox has no draft" }] }
    if (draft.version !== head.draftVersion || draft.hash !== Hash.sha256(draft.spec))
      return {
        errors: [{ path: ["draftVersion"], message: "The draft does not match its stored version; save it again" }],
      }
    const now = new Date().toISOString()
    await supersedePendingReviews(head.id, now)
    const values = knownSecrets(draft.spec, head.ownerID, head.envFallback, {
      toolboxID: head.id,
      users: [actor.id],
    })
    const review = ToolboxReview.Record.parse({
      id: Id.create("toolboxReview"),
      toolboxID: head.id,
      version: draft.version,
      hash: draft.hash,
      submitterID: actor.id,
      submitterName: actor.name,
      state: "pending",
      note: parsed.data.note === undefined ? null : Redact.text(parsed.data.note, values),
      decisionNote: null,
      reviewerID: null,
      reviewerName: null,
      publishedVersion: null,
      createdAt: now,
      decidedAt: null,
    })
    await toolboxStore.saveReview(review)
    rememberReview(review)
    return { review }
  }

  async function rejectToolbox(
    head: ToolboxStore.HeadRecord,
    reviewID: string,
    rawInput: ToolboxReview.DecideInput,
    actor: Auth.Actor,
  ): Promise<SavedReview> {
    await refreshConnections()
    const parsed = ToolboxReview.DecideInput.safeParse(rawInput)
    if (!parsed.success)
      return {
        errors: parsed.error.issues.map((issue) => ({ path: issue.path.map(String), message: issue.message })),
      }
    const stale = expectedConflict(head, parsed.data)
    if (stale && "conflict" in stale) return { conflict: stale.conflict }
    const review = draftReviewsOf(head.id).find((entry) => entry.id === reviewID)
    if (!review) return { errors: [{ path: ["reviewID"], message: `Unknown review '${reviewID}'` }] }
    if (review.state !== "pending")
      return { errors: [{ path: ["state"], message: `Review is already ${review.state}` }] }
    const draft = draftOf(head)
    const values = knownSecrets(draft?.spec, head.ownerID, head.envFallback, {
      toolboxID: head.id,
      users: [actor.id],
    })
    const now = new Date().toISOString()
    const updated = ToolboxReview.Record.parse({
      ...review,
      state: "rejected",
      decisionNote: parsed.data.note === undefined ? null : Redact.text(parsed.data.note, values),
      reviewerID: actor.id,
      reviewerName: actor.name,
      decidedAt: now,
    })
    await toolboxStore.saveReview(updated)
    rememberReview(updated)
    return { review: updated }
  }

  async function approveToolbox(
    head: ToolboxStore.HeadRecord,
    reviewID: string,
    rawInput: ToolboxReview.DecideInput,
    actor: Auth.Actor,
  ): Promise<SavedToolbox> {
    await refreshConnections()
    const parsed = ToolboxReview.DecideInput.safeParse(rawInput)
    if (!parsed.success)
      return {
        errors: parsed.error.issues.map((issue) => ({ path: issue.path.map(String), message: issue.message })),
      }
    const stale = expectedConflict(head, parsed.data)
    if (stale) return stale
    const review = draftReviewsOf(head.id).find((entry) => entry.id === reviewID)
    if (!review) return { errors: [{ path: ["reviewID"], message: `Unknown review '${reviewID}'` }] }
    if (review.state !== "pending")
      return { errors: [{ path: ["state"], message: `Review is already ${review.state}` }] }
    const draft = draftOf(head)
    const version = versionsOf(head.id).find((entry) => entry.version === review.version)
    if (
      !draft ||
      !version ||
      draft.version !== review.version ||
      draft.hash !== review.hash ||
      version.hash !== review.hash ||
      Hash.sha256(version.spec) !== review.hash
    )
      return {
        errors: [
          {
            path: ["review"],
            message: "The draft changed since this review was submitted; submit the current draft for review",
          },
        ],
      }
    const specErrors = validateSpec(draft.spec, head.ownerID, head.envFallback, head.id)
    if (specErrors.length) return { errors: specErrors }
    const missing = missingSecretErrors(draft.spec, head)
    if (missing.length) return { errors: missing }
    const values = knownSecrets(draft.spec, head.ownerID, head.envFallback, {
      toolboxID: head.id,
      users: [actor.id],
    })
    const decisionNote = parsed.data.note === undefined ? null : Redact.text(parsed.data.note, values)
    return publishVersion(head, draft, decisionNote, null, { review, actor, decisionNote })
  }

  /** Every place a spec sends a stored secret or an environment value, with what decides where it goes. */
  function secretUsesOf(spec: Toolbox.Spec | undefined): { key: string; path: (string | number)[] }[] {
    return (spec?.sources ?? []).flatMap((source, at) => {
      if (source.type === "mcp") {
        if (!McpServers.envNames(source.transport).length) return []
        const { url, headers } = source.transport
        const sorted = Object.entries(headers ?? {}).toSorted(([a], [b]) => (a < b ? -1 : 1))
        return [{ key: JSON.stringify(["mcp", url, sorted]), path: ["sources", at, "transport", "headers"] }]
      }
      if (source.type === "native") return []
      return source.credentials.map(({ secret, scheme, host, header, prefix }, index) => ({
        key: JSON.stringify(["credential", secret, scheme, host, header, prefix]),
        path: ["sources", at, "credentials", index],
      }))
    })
  }

  /**
   * A credential names a secret of the toolbox's owner, so only the owner or an admin decides which one goes where.
   * Everyone else may keep the references in `known` but not add or change one.
   */
  function credentialErrors(
    spec: Toolbox.Spec,
    head: ToolboxStore.HeadRecord,
    actor: Auth.Actor,
    known: readonly (Toolbox.Spec | undefined)[],
  ): Toolbox.FieldError[] {
    if (Access.canManage(head.ownerID, actor)) return []
    const allowed = new Set(known.flatMap(secretUsesOf).map((use) => use.key))
    return secretUsesOf(spec)
      .filter((use) => !allowed.has(use.key))
      .map((use) => ({ path: use.path, message: "Only the toolbox owner or an admin may add or change a credential" }))
  }

  function missingSecretErrors(spec: Toolbox.Spec, head: ToolboxStore.HeadRecord): Toolbox.FieldError[] {
    const envFallback = effectiveEnvFallback(head.ownerID, head.envFallback)
    const missingSecrets: Toolbox.FieldError[] = []
    spec.sources.forEach((source, sourceIndex) => {
      if (source.type === "native" || source.type === "mcp") return
      source.credentials.forEach((credential, credentialIndex) => {
        if (secrets.has(head.ownerID, credential.secret, envFallback)) return
        missingSecrets.push({
          path: ["sources", sourceIndex, "credentials", credentialIndex, "secret"],
          message: `Secret '${credential.secret}' is not set for this toolbox owner`,
        })
      })
    })
    return missingSecrets
  }

  async function openChangeRequest(
    head: ToolboxStore.HeadRecord,
    rawInput: Toolbox.OpenChangeInput,
    actor: Auth.Actor,
  ): Promise<SavedChange> {
    Access.requirePropose(maintainersOf(head), visibilityOf(head), actor)
    const parsed = Toolbox.OpenChangeInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const base = versionsOf(head.id).find((entry) => entry.version === parsed.data.baseVersion)
    if (!base || base.status !== "published")
      return {
        errors: [{ path: ["baseVersion"], message: `Version ${parsed.data.baseVersion} is not a published version` }],
      }
    const scope = changeScope(head.id, [head.ownerID, actor.id])
    const spec = redactSpec(base.spec, head.ownerID, head.envFallback, scope)
    const values = knownSecrets(base.spec, head.ownerID, head.envFallback, scope)
    const now = new Date().toISOString()
    const change: ToolboxStore.ChangeRequestRecord = {
      id: Id.create("changeRequest"),
      toolboxID: head.id,
      baseVersion: base.version,
      revision: 1,
      state: "open",
      title: Redact.text(parsed.data.title ?? "", values),
      description: Redact.text(parsed.data.description ?? "", values),
      spec,
      hash: Hash.sha256(spec),
      authorID: actor.id,
      authorName: actor.name,
      createdAt: now,
      updatedAt: now,
    }
    const saved = await persistChange(change)
    if (!saved) return { errors: [{ path: ["id"], message: "The change request could not be saved; retry." }] }
    return { change: toChangeRequest(saved, actor) }
  }

  async function updateChangeRequest(
    head: ToolboxStore.HeadRecord,
    changeID: string,
    rawInput: Toolbox.UpdateChangeInput,
    actor: Auth.Actor,
  ): Promise<SavedChange | undefined> {
    Access.requirePropose(maintainersOf(head), visibilityOf(head), actor)
    const change = changeByID(head.id, changeID)
    if (!change) return undefined
    if (change.authorID !== actor.id) throw new Access.ForbiddenError("Only the author may edit this change request")
    const parsed = Toolbox.UpdateChangeInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = expectedChangeConflict(change, parsed.data.expectedRevision, actor)
    if (stale) return stale
    if (change.state === "approved" || change.state === "superseded")
      return { errors: [{ path: ["state"], message: `Change request is already ${change.state}` }] }
    const parsedSpec = Toolbox.Spec.safeParse({
      ...parsed.data,
      description: parsed.data.description ?? change.spec.description,
    })
    if (!parsedSpec.success) return { errors: zodErrors(parsedSpec.error.issues) }
    const scope = changeScope(head.id, [head.ownerID, actor.id])
    const spec = redactSpec(parsedSpec.data, head.ownerID, head.envFallback, scope)
    const errors: Toolbox.FieldError[] = []
    const others = [...toolboxHeads.values()].filter((entry) => !entry.deletedAt && entry.id !== head.id)
    if (others.some((entry) => entry.name.toLowerCase() === spec.name.toLowerCase())) {
      errors.push({ path: ["name"], message: `A toolbox named '${spec.name}' already exists` })
    }
    const base = versionsOf(head.id).find((entry) => entry.version === change.baseVersion)
    const stablePrefix = base?.spec.prefix ?? change.spec.prefix
    if (spec.prefix !== stablePrefix) {
      errors.push({ path: ["prefix"], message: "The prefix cannot change: policies name its tools by it" })
    }
    if (others.some((entry) => draftOf(entry)?.spec.prefix === spec.prefix)) {
      errors.push({ path: ["prefix"], message: `Another toolbox uses the prefix '${spec.prefix}'` })
    }
    errors.push(...validateSpec(spec, head.ownerID, head.envFallback, head.id))
    if (errors.length) return { errors }
    const values = knownSecrets(spec, head.ownerID, head.envFallback, scope)
    const now = new Date().toISOString()
    const next: ToolboxStore.ChangeRequestRecord = {
      id: change.id,
      toolboxID: change.toolboxID,
      baseVersion: change.baseVersion,
      revision: change.revision + 1,
      state: change.state === "rejected" ? "open" : change.state,
      title: parsed.data.title === undefined ? change.title : Redact.text(parsed.data.title, values),
      description:
        parsed.data.description === undefined ? change.description : Redact.text(parsed.data.description, values),
      spec,
      hash: Hash.sha256(spec),
      authorID: change.authorID,
      authorName: change.authorName,
      createdAt: change.createdAt,
      updatedAt: now,
    }
    const saved = await persistChange(next, change.revision)
    if (!saved) return changeConflictAfterReload(head.id, changeID, change.revision, actor)
    return { change: toChangeRequest(saved, actor) }
  }

  async function submitChangeRequest(
    head: ToolboxStore.HeadRecord,
    changeID: string,
    rawInput: ToolboxReview.ChangeSubmitInput,
    actor: Auth.Actor,
  ): Promise<SavedChange | undefined> {
    Access.requirePropose(maintainersOf(head), visibilityOf(head), actor)
    const change = changeByID(head.id, changeID)
    if (!change) return undefined
    if (change.authorID !== actor.id) throw new Access.ForbiddenError("Only the author may submit this change request")
    const parsed = ToolboxReview.ChangeSubmitInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = expectedChangeConflict(change, parsed.data.expectedRevision, actor)
    if (stale) return stale
    if (change.state === "approved" || change.state === "superseded")
      return { errors: [{ path: ["state"], message: `Change request is already ${change.state}` }] }
    const now = new Date().toISOString()
    await supersedeChangePendingReviews(head.id, change.id, now)
    const values = knownSecrets(
      change.spec,
      head.ownerID,
      head.envFallback,
      changeScope(head.id, [head.ownerID, change.authorID, actor.id]),
    )
    const review = ToolboxReview.Record.parse({
      id: Id.create("toolboxReview"),
      toolboxID: head.id,
      version: change.baseVersion,
      hash: change.hash,
      submitterID: actor.id,
      submitterName: actor.name,
      state: "pending",
      note: parsed.data.note === undefined ? null : Redact.text(parsed.data.note, values),
      decisionNote: null,
      reviewerID: null,
      reviewerName: null,
      publishedVersion: null,
      changeID: change.id,
      revision: change.revision,
      createdAt: now,
      decidedAt: null,
    })
    const next: ToolboxStore.ChangeRequestRecord = {
      ...change,
      state: "submitted",
      updatedAt: now,
    }
    const saved = await persistChange(next, change.revision)
    if (!saved) return changeConflictAfterReload(head.id, changeID, change.revision, actor)
    await toolboxStore.saveReview(review)
    rememberReview(review)
    return { change: toChangeRequest(saved, actor) }
  }

  async function approveChangeRequest(
    head: ToolboxStore.HeadRecord,
    changeID: string,
    rawInput: ToolboxReview.ChangeDecideInput,
    actor: Auth.Actor,
  ): Promise<SavedChange | undefined> {
    Access.requireMaintain(maintainersOf(head), actor)
    const change = changeByID(head.id, changeID)
    if (!change) return undefined
    if (change.authorID === actor.id && !Access.isAdmin(actor))
      throw new Access.ForbiddenError("A maintainer other than the author must approve a change request")
    const parsed = ToolboxReview.ChangeDecideInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = expectedChangeConflict(change, parsed.data.expectedRevision, actor)
    if (stale) return stale
    if (change.state !== "submitted")
      return {
        errors: [
          { path: ["state"], message: `Change request is ${change.state}; only submitted changes can be approved` },
        ],
      }
    const review = latestChangeReviewOf(head.id, change.id)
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
    const published = publishedOf(head)
    if (!published || change.baseVersion !== published.version)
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
    const specErrors = [
      ...credentialErrors(change.spec, head, actor, [published.spec]),
      ...validateSpec(change.spec, head.ownerID, head.envFallback, head.id),
    ]
    if (specErrors.length) return { errors: specErrors }
    const missing = missingSecretErrors(change.spec, head)
    if (missing.length) return { errors: missing }
    const values = knownSecrets(
      change.spec,
      head.ownerID,
      head.envFallback,
      changeScope(head.id, [head.ownerID, change.authorID, actor.id]),
    )
    const decisionNote = parsed.data.note === undefined ? null : Redact.text(parsed.data.note, values)
    const target: ToolboxStore.VersionRecord = {
      id: head.id,
      version: change.baseVersion,
      spec: change.spec,
      hash: change.hash,
      status: "draft",
      note: null,
      revertedFrom: null,
      ownerID: head.ownerID,
      envFallback: head.envFallback,
      createdAt: change.createdAt,
      publishedAt: null,
    }
    const result = await publishVersion(head, target, decisionNote, null, { review, actor, decisionNote })
    if ("errors" in result) return { errors: result.errors }
    if ("conflict" in result) {
      const latest = changeByID(head.id, change.id)
      return latest
        ? { conflict: { fields: result.conflict.fields, current: toChangeRequest(latest, actor) } }
        : { errors: [{ path: ["conflicts"], message: "The toolbox changed while publishing; reload and retry." }] }
    }
    const now = new Date().toISOString()
    const next: ToolboxStore.ChangeRequestRecord = { ...change, state: "approved", updatedAt: now }
    const saved = await persistChange(next, change.revision)
    if (!saved) return changeConflictAfterReload(head.id, changeID, change.revision, actor)
    return { change: toChangeRequest(saved, actor) }
  }

  async function rejectChangeRequest(
    head: ToolboxStore.HeadRecord,
    changeID: string,
    rawInput: ToolboxReview.ChangeDecideInput,
    actor: Auth.Actor,
  ): Promise<SavedChange | undefined> {
    Access.requireMaintain(maintainersOf(head), actor)
    const change = changeByID(head.id, changeID)
    if (!change) return undefined
    const parsed = ToolboxReview.ChangeDecideInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = expectedChangeConflict(change, parsed.data.expectedRevision, actor)
    if (stale) return stale
    if (change.state !== "submitted")
      return {
        errors: [
          { path: ["state"], message: `Change request is ${change.state}; only submitted changes can be rejected` },
        ],
      }
    const review = latestChangeReviewOf(head.id, change.id)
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
    const values = knownSecrets(
      change.spec,
      head.ownerID,
      head.envFallback,
      changeScope(head.id, [head.ownerID, change.authorID, actor.id]),
    )
    const now = new Date().toISOString()
    const updated = ToolboxReview.Record.parse({
      ...review,
      state: "rejected",
      decisionNote: parsed.data.note === undefined ? null : Redact.text(parsed.data.note, values),
      reviewerID: actor.id,
      reviewerName: actor.name,
      decidedAt: now,
    })
    await toolboxStore.saveReview(updated)
    rememberReview(updated)
    const next: ToolboxStore.ChangeRequestRecord = { ...change, state: "rejected", updatedAt: now }
    const saved = await persistChange(next, change.revision)
    if (!saved) return changeConflictAfterReload(head.id, changeID, change.revision, actor)
    return { change: toChangeRequest(saved, actor) }
  }

  async function rebaseChangeRequest(
    head: ToolboxStore.HeadRecord,
    changeID: string,
    rawInput: ToolboxReview.ChangeRebaseInput,
    actor: Auth.Actor,
  ): Promise<SavedChange | undefined> {
    const change = changeByID(head.id, changeID)
    if (!change) return undefined
    if (change.authorID === actor.id) Access.requirePropose(maintainersOf(head), visibilityOf(head), actor)
    else Access.requireMaintain(maintainersOf(head), actor)
    const parsed = ToolboxReview.ChangeRebaseInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = expectedChangeConflict(change, parsed.data.expectedRevision, actor)
    if (stale) return stale
    if (change.state === "approved" || change.state === "superseded")
      return { errors: [{ path: ["state"], message: `Change request is already ${change.state}` }] }
    const latest = publishedOf(head)
    if (!latest)
      return { errors: [{ path: ["baseVersion"], message: "The toolbox has no published version to rebase onto" }] }
    const base = versionsOf(head.id).find((entry) => entry.version === change.baseVersion)
    if (!base)
      return {
        errors: [{ path: ["baseVersion"], message: `Base version ${change.baseVersion} does not exist` }],
      }
    if (base.version === latest.version) return { change: toChangeRequest(change, actor) }
    const merged = ToolboxChanges.merge(base.spec, change.spec, latest.spec)
    const scope = changeScope(head.id, [head.ownerID, change.authorID, actor.id])
    const spec = redactSpec(merged.spec, head.ownerID, head.envFallback, scope)
    const hash = Hash.sha256(spec)
    const conflicts = merged.conflicts
    const conflictsChanged = JSON.stringify(change.conflicts ?? []) !== JSON.stringify(conflicts)
    if (change.baseVersion === latest.version && change.hash === hash && !conflictsChanged)
      return { change: toChangeRequest(change, actor) }
    const now = new Date().toISOString()
    const next: ToolboxStore.ChangeRequestRecord = {
      id: change.id,
      toolboxID: change.toolboxID,
      baseVersion: latest.version,
      revision: change.revision + 1,
      state: change.state,
      title: change.title,
      description: change.description,
      spec,
      hash,
      authorID: change.authorID,
      authorName: change.authorName,
      conflicts,
      createdAt: change.createdAt,
      updatedAt: now,
    }
    const saved = await persistChange(next, change.revision)
    if (!saved) return changeConflictAfterReload(head.id, changeID, change.revision, actor)
    return { change: toChangeRequest(saved, actor) }
  }

  function toolboxVersionCatalog(id: string): AgentSpec.ToolboxVersions | { error: string } {
    const head = toolboxHeads.get(id)
    if (!head || head.deletedAt) return { error: `Unknown toolbox '${id}'` }
    if (!head.enabled) return { error: `Toolbox '${head.name}' is disabled` }
    return {
      name: head.name,
      versions: versionsOf(id)
        .filter((entry) => entry.status === "published")
        .map((entry) => ({
          build: entry.version,
          semver: semverOf(entry),
          deprecatedAt: entry.deprecatedAt ?? null,
          yankedAt: entry.yankedAt ?? null,
        })),
    }
  }

  function toolboxCatalog(
    id: string,
    version: number,
    authModes?: Record<string, AgentSpecContract.AuthMode>,
  ): { name: string; tools: Tool.Info[]; operations: Record<string, string> } | { error: string } {
    const head = toolboxHeads.get(id)
    if (!head || head.deletedAt) return { error: `Unknown toolbox '${id}'` }
    if (!head.enabled) return { error: `Toolbox '${head.name}' is disabled` }
    const record = versionsOf(id).find((entry) => entry.version === version && entry.status === "published")
    if (!record) return { error: `Toolbox '${head.name}' has no published version ${version}` }
    const source = record.spec.sources[0]
    if (!source) return { error: `Toolbox '${head.name}' has no source` }
    if (authModes) {
      for (const [schemeID, mode] of Object.entries(authModes)) {
        const scheme = record.spec.auth?.find((entry) => entry.id === schemeID)
        if (!scheme) return { error: `Toolbox '${head.name}' has no auth scheme '${schemeID}'` }
        if (mode !== "shared" && scheme.type === "oauth2" && scheme.flow === "clientCredentials")
          return {
            error: `Auth scheme '${schemeID}' uses client credentials and can only resolve a shared connection`,
          }
      }
    }
    try {
      const safe = redactSpec(record.spec, record.ownerID, record.envFallback, {
        toolboxID: id,
        users: [record.ownerID],
      })
      const tools = compileTools(record.spec, {
        toolboxID: id,
        toolboxVersion: version,
        ownerID: record.ownerID,
        envFallback: record.envFallback,
        ...(authModes ? { authModes } : {}),
      })
      const operations = Object.fromEntries(
        tools.map((tool) => {
          const first = safe.sources[0]
          if (first?.type === "native") return [tool.name, tool.name]
          if (first?.type === "mcp") return [tool.name, tool.remoteName ?? tool.name]
          if (first?.type !== "api") return [tool.name, ""]
          const operation = first.operations.find((entry) => `${safe.prefix}_${entry.name}` === tool.name)
          return [tool.name, operation?.name ?? ""]
        }),
      )
      return { name: head.name, tools, operations }
    } catch (cause) {
      return { error: `Toolbox '${head.name}' cannot compile: ${message(cause)}` }
    }
  }

  function recoverPins(pins: Toolbox.ToolPin[]): { path: (string | number)[]; message: string }[] {
    const errors: { path: (string | number)[]; message: string }[] = []
    pins.forEach((pin, index) => {
      if (!pin.toolboxID) return
      const at = ["pins", index]
      if (pin.toolboxVersion === undefined) {
        errors.push({ path: [...at, "toolboxVersion"], message: `Tool '${pin.toolName}' has no toolbox version` })
        return
      }
      const head = toolboxHeads.get(pin.toolboxID)
      if (!head || head.deletedAt) {
        errors.push({ path: [...at, "toolboxID"], message: `Toolbox '${pin.toolboxID}' is missing` })
        return
      }
      if (!head.enabled) {
        errors.push({ path: [...at, "toolboxID"], message: `Toolbox '${head.name}' is disabled` })
        return
      }
      const version = versionsOf(pin.toolboxID).find(
        (entry) => entry.version === pin.toolboxVersion && entry.status === "published",
      )
      if (!version) {
        errors.push({
          path: [...at, "toolboxVersion"],
          message: `Toolbox '${head.name}' has no published version ${pin.toolboxVersion}`,
        })
        return
      }
      try {
        const tools = compileTools(version.spec, {
          toolboxID: pin.toolboxID,
          toolboxVersion: pin.toolboxVersion,
          ownerID: version.ownerID,
          envFallback: version.envFallback,
        })
        const tool = tools.find((entry) => entry.name === pin.toolName)
        if (!tool) {
          errors.push({
            path: [...at, "toolName"],
            message: `Tool '${pin.toolName}' is no longer in toolbox '${head.name}' version ${pin.toolboxVersion}`,
          })
          return
        }
        const hash = Tool.hash(tool)
        const snapshot = toolboxSnapshots
          .get(snapshotKey(pin.toolboxID, pin.toolboxVersion))
          ?.find((entry) => entry.toolName === pin.toolName)
        if (!snapshot)
          errors.push({
            path: [...at, "toolName"],
            message: `Tool '${pin.toolName}' has no definition snapshot in toolbox '${head.name}' version ${pin.toolboxVersion}`,
          })
        else if (hash !== pin.definitionHash || snapshot.hash !== hash)
          errors.push({
            path: [...at, "definitionHash"],
            message: `Tool '${pin.toolName}' is incompatible: its definition hash changed`,
          })
      } catch (cause) {
        errors.push({ path: at, message: `Tool '${pin.toolName}' cannot recompile: ${message(cause)}` })
      }
    })
    return errors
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
      if (Tool.hash(live) !== pin.definitionHash) {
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
        ? { body: typeof snapshot.body === "string" ? snapshot.body : "", files: snapshot.files ?? [] }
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

  /** Matches a pinned tool name to the toolbox operation or native tool it selects. */
  function operationNameForPin(
    spec: Toolbox.Spec,
    toolName: string,
    toolboxID?: string,
    version?: number,
  ): string | undefined {
    const source = spec.sources[0]
    if (!source) return undefined
    if (source.type === "native") return source.tools.some((entry) => entry === toolName) ? toolName : undefined
    if (source.type === "mcp") {
      if (toolboxID === undefined || version === undefined) return undefined
      const snapshot = toolboxSnapshots
        .get(snapshotKey(toolboxID, version))
        ?.find((entry) => entry.toolName === toolName)
      return snapshot ? (snapshot.definition.remoteName ?? snapshot.toolName) : undefined
    }
    return source.operations.find((entry) => `${spec.prefix}_${entry.name}` === toolName)?.name
  }

  function buildCatalogTools(): Catalog.Tool[] {
    const ruleset = ceiling().policy
    const tools: Catalog.Tool[] = []
    for (const head of toolboxHeads.values()) {
      if (head.deletedAt || !head.enabled) continue
      const published = publishedOf(head)
      if (!published) continue
      const source = redactSpec(published.spec, published.ownerID, published.envFallback, {
        toolboxID: head.id,
        users: [published.ownerID],
      }).sources[0]
      if (!source) continue
      let compiledTools: Tool.Info[]
      try {
        compiledTools = compileTools(published.spec, {
          toolboxID: head.id,
          toolboxVersion: published.version,
          ownerID: published.ownerID,
          envFallback: published.envFallback,
        })
      } catch {
        continue
      }
      for (const tool of compiledTools) {
        const risk = tool.risk ?? (tool.readOnly ? "read" : "write")
        const resource =
          source.type === "api" || source.type === "openapi" ? new URL(source.baseUrl).hostname : tool.name
        const pin = tool.pin
        if (!pin) continue
        const entry: Catalog.Tool & Pick<Tool.Info, "annotations" | "outputSchema"> = {
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
          strict: tool.strict ?? true,
          ...(tool.outputSchema === undefined ? {} : { outputSchema: tool.outputSchema }),
          ...(tool.annotations === undefined ? {} : { annotations: tool.annotations }),
          source: {
            type: "toolbox",
            toolboxID: head.id,
            toolboxVersion: published.version,
            toolboxName: head.name,
            sourceID: pin.sourceID,
          },
          version: published.version,
          risk,
          category: tool.category ?? published.spec.category,
          pin,
          permission: {
            default: Tool.effectOf(tool) === "read" ? "allow" : "ask",
            patterns: permissionPatterns(ruleset, tool.name, resource),
          },
        }
        tools.push(entry)
      }
    }
    return tools.toSorted((a, b) => a.name.localeCompare(b.name))
  }

  function permissionPatterns(ruleset: Permission.Ruleset, toolName: string, resource: string) {
    const patterns: Catalog.Tool["permission"]["patterns"] = []
    for (const key of [toolName, "*"]) {
      const rule = ruleset[key]
      if (rule === undefined) continue
      if (typeof rule === "string") patterns.push({ tool: key, pattern: "*", action: rule })
      else {
        for (const [pattern, action] of Object.entries(rule)) {
          if (PermissionPolicy.matches(pattern, resource)) patterns.push({ tool: key, pattern, action })
        }
      }
    }
    return patterns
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

    const windowTokens = record?.info.pricing?.[model]?.contextTokens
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
        ...(options.model ? {} : { completionTokens: base.maxTokens }),
      },
      context: {
        ...AgentPreviewEstimate.context(agent),
        ...(base.compaction ? { compactionTriggerTokens: base.compaction.triggerTokens } : {}),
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
    const context: CompileContext = {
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
    if (sessionID !== undefined && !(session && person && Access.canManage(session.userID ?? null, person.actor)))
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
          : key && (bound || person!.transport !== "mcp")
            ? { kind: "agent_key", keyID: key.id }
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

  async function startToolboxMcpVersion(head: ToolboxStore.HeadRecord, version: number, spec: Toolbox.Spec) {
    const found = mcpSourceOf(spec)
    if (!found) return
    await mcp.start(mcpTargetOf(spec, found.source, head, version))
  }

  async function reconnectToolboxMcpFor(toolboxID: string, skipVersion?: number) {
    const head = toolboxHeads.get(toolboxID)
    if (!head || head.deletedAt) return
    await Promise.all(
      versionsOf(toolboxID).flatMap((version) => {
        if (version.version === skipVersion) return []
        const found = mcpSourceOf(version.spec)
        if (!found) return []
        return [mcp.start(mcpTargetOf(version.spec, found.source, version, version.version))]
      }),
    )
  }

  async function reconnectToolboxMcp() {
    await Promise.all(
      [...toolboxHeads.values()].filter((head) => !head.deletedAt).map((head) => reconnectToolboxMcpFor(head.id)),
    )
  }

  async function closeToolboxMcp(toolboxID: string) {
    await Promise.all(
      versionsOf(toolboxID).flatMap((version) => {
        const found = mcpSourceOf(version.spec)
        return found ? [mcp.close(mcpSourceKey(toolboxID, version.version, found.source.id))] : []
      }),
    )
  }

  function serialize<T>(task: () => Promise<T>): Promise<T> {
    const next = writing.then(task)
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

const BUMP_RANK: Record<Toolbox.Bump, number> = { patch: 0, minor: 1, major: 2 }

function higherBump(computed: Toolbox.Bump, requested: Toolbox.Bump | undefined): Toolbox.Bump {
  if (!requested) return computed
  return BUMP_RANK[requested] > BUMP_RANK[computed] ? requested : computed
}

function bumpSemver(semver: Toolbox.SemVer, bump: Toolbox.Bump): Toolbox.SemVer {
  const [major, minor, patch] = semver.split(".").map(Number) as [number, number, number]
  if (bump === "major") return `${major + 1}.0.0`
  if (bump === "minor") return `${major}.${minor + 1}.0`
  return `${major}.${minor}.${patch + 1}`
}
function sameAllowEnv(a: readonly string[], b: readonly string[]) {
  const left = new Set(a)
  const right = new Set(b)
  return left.size === right.size && [...left].every((name) => right.has(name))
}

function inUse(path: FieldError["path"], label: string, users: { name: string }[]) {
  return { errors: [{ path, message: `${label}: ${users.map((user) => user.name).join(", ")}` }] }
}

/** One pending OAuth attempt: only the state digest, metadata and a sealed verifier; the opaque state is never stored. */
interface PendingOAuth {
  stateHash: string
  userID: string | null
  /** Who started the attempt, for audit. */
  actorID: string
  toolboxID: string
  authSchemeID: string
  scope: Connection.Scope
  approvedOnly: boolean
  connectionID: string | null
  fingerprint: Connection.Fingerprint
  redirectURI: string
  clientID: string
  clientConnectionID: string
  sealedVerifier: SecretBox.Sealed
  expiresAt: string
  createdAt: string
}

type ConnectionListener = () => Promise<void>
const connectionWatchers = new WeakMap<ConnectionStore.Store, Set<ConnectionListener>>()

/** Refreshes a builder's connection cache after writes made directly through the shared injected store. */
function watchConnectionWrites(store: ConnectionStore.Store, listener: ConnectionListener): () => void {
  const existing = connectionWatchers.get(store)
  if (existing) {
    existing.add(listener)
    return () => existing.delete(listener)
  }
  const listeners = new Set<ConnectionListener>([listener])
  connectionWatchers.set(store, listeners)
  const notify = async <T>(result: T): Promise<T> => {
    await Promise.all([...listeners].map((entry) => entry()))
    return result
  }
  const create = store.create
  const update = store.update
  const remove = store.remove
  store.create = async (record) => notify(await create.call(store, record))
  store.update = async (record, expectedRevision) => notify(await update.call(store, record, expectedRevision))
  store.remove = async (id) => notify(await remove.call(store, id))
  return () => listeners.delete(listener)
}

function webhookSecretName(target: Webhook.Target) {
  return target.secretRef ?? target.secret ?? target.secretName ?? target.signingSecretRef ?? target.signingSecret
}

function message(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause)
}

function isActor(value: unknown): value is Auth.Actor {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    "role" in value &&
    "email" in value &&
    typeof value.id === "string" &&
    typeof value.role === "string"
  )
}

function conflictFields(message: string): FieldError[] {
  return [{ path: ["revision"], message }]
}

/** Calls `load` once per key. */
function once<T>(load: (key: string) => Promise<T>): (key: string) => Promise<T> {
  const loaded = new Map<string, Promise<T>>()
  return (key) => {
    const found = loaded.get(key) ?? load(key)
    loaded.set(key, found)
    return found
  }
}

function zodErrors(issues: readonly { path: PropertyKey[]; message: string }[]) {
  return issues.map((issue) => ({
    path: issue.path.map((part) => (typeof part === "number" ? part : String(part))),
    message: issue.message,
  }))
}

function filterCatalogTools(tools: Catalog.Tool[], query: Catalog.Query) {
  const category = query.category
  const tokens = (query.q ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!category && !tokens.length) return tools
  return tools.filter((tool) => {
    if (category && tool.category !== category) return false
    if (!tokens.length) return true
    const source = tool.source
    const names = [source.toolboxName, source.sourceID]
    const haystack = [tool.name, tool.description, tool.category, ...names].join(" ").toLowerCase()
    return tokens.every((token) => haystack.includes(token))
  })
}

function annotationsFor(operation: Toolbox.HttpOperation): Record<string, unknown> {
  return {
    ...(operation.title === undefined ? {} : { title: operation.title }),
    readOnlyHint: operation.risk === "read",
    destructiveHint: operation.risk === "destructive",
    idempotentHint: operation.idempotent === true,
    openWorldHint: true,
  }
}
/** Identifies a dataset's content; a case without one has the empty dataset's. */
function datasetHash(dataset: AgentTest.Dataset | undefined) {
  return Hash.sha256(AgentTest.Dataset.parse(dataset ?? {}))
}

function redactText(text: string, secrets: readonly string[]) {
  return secrets
    .filter((secret) => secret.length > 0)
    .toSorted((a, b) => b.length - a.length)
    .reduce((result, secret) => result.replaceAll(secret, "***"), text)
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
