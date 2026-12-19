export * as Builder from "./builder"

import type { Agent } from "@xone/agent/agent"
import { AgentSpec } from "@xone/agent/agent-spec"
import type { Config } from "@xone/agent/config"
import { Engine } from "@xone/agent/engine"
import { Host } from "@xone/agent/host"
import type { Model } from "@xone/agent/model"
import { PermissionPolicy } from "@xone/agent/permission/policy"
import { Store } from "@xone/agent/store"
import { Tool } from "@xone/agent/tool"
import type { Agent as AgentContract } from "@xone/contracts/agent"
import type { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import type { Api } from "@xone/contracts/api"
import type { Audit } from "@xone/contracts/audit"
import type { Auth } from "@xone/contracts/auth"
import type { Catalog } from "@xone/contracts/catalog"
import type { Event } from "@xone/contracts/event"
import { Id } from "@xone/contracts/id"
import type { McpReview } from "@xone/contracts/mcp-review"
import { Memory } from "@xone/contracts/memory"
import type { OpenApi as OpenApiContract } from "@xone/contracts/openapi"
import type { Permission } from "@xone/contracts/permission"
import type { Preferences } from "@xone/contracts/preferences"
import { Provider } from "@xone/contracts/provider"
import { Registry } from "@xone/contracts/registry"
import type { Run } from "@xone/contracts/run"
import { Secret } from "@xone/contracts/secret"
import { Settings } from "@xone/contracts/settings"
import { TokenUsage } from "@xone/contracts/token-usage"
import { Toolbox } from "@xone/contracts/toolbox"
import { ToolboxReview } from "@xone/contracts/toolbox-review"
import { Trigger } from "@xone/contracts/trigger"
import { Usage } from "@xone/contracts/usage"
import { HttpOperation } from "@xone/tools/http-operation"
import { Native } from "@xone/tools/native"

import { Access } from "./access"
import type { AgentStore } from "./agent-store"
import { AuditReport } from "./audit"
import { AuditStore } from "./audit-store"
import { Extract } from "./extract"
import { FileStore } from "./file-store"
import { SkillFiles } from "./file-store/skill-files"
import { Hash } from "./hash"
import { McpServers } from "./mcp-servers"
import { MemoryStore } from "./memory-store"
import type { RegistryStore } from "./registry-store"
import { ProviderStore } from "./provider-store"
import { Revision } from "./revision"
import { SecretBox } from "./secret-box"
import { SecretStore } from "./secret-store"
import { Secrets } from "./secrets"
import { ToolboxChanges } from "./toolbox-changes"
import { ToolboxChecks } from "./toolbox-checks"
import { ToolboxOpenApi } from "./toolbox-openapi"
import { ToolboxSemver } from "./toolbox-semver"
import { ToolboxStore } from "./toolbox-store"
import { TriggerStore } from "./trigger-store"
import { Tokens } from "./trigger-store/tokens"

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
  /** Secret reference resolver. Defaults to the names in `env`, the app's environment. */
  secrets?: Secrets.Resolver
  /** Encrypted per-user secret storage. Defaults to memory. */
  secretStore?: SecretStore.Store
  /** Scoped long-term memory. Defaults to memory. */
  memoryStore?: MemoryStore.Store
  /** Keyring for per-user secrets. Without it, writes are refused; env-backed secrets keep working. */
  secretKeyring?: SecretBox.Keyring
  /** Display name lookup for a toolbox owner; `null` for legacy ownerless toolboxes. */
  userName?: (userID: string | null) => string | null
  /** Whether a user currently holds admin rights for environment secret fallback. Defaults to true. */
  isAdminOwner?: (userID: string) => boolean
  /** How long a redacted test preview token stays valid. Defaults to five minutes. */
  confirmationTtlMs?: number
  /** Append-only auth audit store. Defaults to memory. */
  audit?: AuditStore.Store
  /** In place of the model the config names, for tests. */
  model?: Model.Info
  /** Reads workspace attachments referenced by runs and model content parts. */
  attachments?: Model.AttachmentSource
  /** Receives lifecycle audit entries for deprecate, yank and undeprecate operations. */
  lifecycleAudit?: AuditReport.LifecycleSink
}

type FieldError = AgentSpecContract.FieldError
/** A typed conflict: the field errors to show and the latest stored state to reconcile against. */
export interface Conflict<T> {
  fields: FieldError[]
  current: T | undefined
}
export type Saved =
  { spec: AgentSpecContract.Info } | { errors: FieldError[] } | { conflict: Conflict<AgentSpecContract.Info> }
export type SavedItem = { item: Registry.Item } | { errors: FieldError[] } | { conflict: Conflict<Registry.Item> }
export type SavedToolbox =
  { detail: Toolbox.Detail } | { errors: Toolbox.FieldError[] } | { conflict: Toolbox.Conflict }
export type SavedImport =
  { result: OpenApiContract.Result } | { errors: Toolbox.FieldError[] } | { conflict: Toolbox.Conflict }
export type SavedSync = { result: Api.SyncResult } | { errors: Toolbox.FieldError[] } | { conflict: Toolbox.Conflict }
export type SavedReview =
  { review: ToolboxReview.Record } | { errors: Toolbox.FieldError[] } | { conflict: Toolbox.Conflict }
export type SavedChange =
  | { change: Toolbox.ChangeRequest }
  | { errors: Toolbox.FieldError[] }
  | { conflict: { fields: Toolbox.FieldError[]; current: Toolbox.ChangeRequest } }
export type SavedTrigger =
  { trigger: Trigger.Info; secret?: string } | { errors: Trigger.FieldError[] } | { conflict: Conflict<Trigger.Info> }
/** Result of an inbound webhook call: the started run, or a typed refusal for the handler to map to HTTP. */
export type WebhookOutcome =
  { run: Run.Info } | { error: "unauthorized" | "not_found" | "bad_request"; message: string }
export type SavedVersion = { version: Toolbox.VersionDetail } | { errors: Toolbox.FieldError[] }
/** False when there is no such item; errors when it is in use. */
export type Removed = { errors: FieldError[] } | boolean

/** A file as uploaded: its name keeps the extension, which decides how its text is read. */
export interface Upload {
  name: string
  contentType: string
  bytes: Uint8Array<ArrayBuffer>
}

/** The engine wired to agents that are managed here: stored, compiled, and served from a live registry. */
export interface Info extends Host.Info {
  agents: {
    get(
      id: string,
    ): (AgentSpecContract.Detail & { effective?: AgentContract.Effective; warnings?: FieldError[] }) | undefined
    /** Every stored agent, broken ones included, by name. */
    list(): (AgentSpecContract.Detail & { warnings?: FieldError[] })[]
    create(input: AgentSpecContract.Input, actor?: Auth.Actor): Promise<Saved>
    /** Undefined when there is no such agent. */
    update(id: string, input: AgentSpecContract.Input, actor?: Auth.Actor): Promise<Saved | undefined>
    remove(id: string): Promise<Removed>
    /** Published versions of an agent, oldest first. Undefined when there is no such agent. */
    versions(id: string): Promise<AgentSpecContract.VersionSummary[] | undefined>
    /** One published version. Undefined when the agent or version does not exist. */
    version(id: string, version: number): Promise<AgentSpecContract.Version | undefined>
    /** Differences between two published versions. Undefined when the agent or either version does not exist. */
    diff(id: string, from: number, to: number): Promise<Registry.Diff | undefined>
  }
  /** Studio-managed model providers: endpoints and write-only API keys. */
  providers: {
    list(): Provider.Info[]
    get(id: string): Provider.Info | undefined
    create(
      input: Provider.CreateInput,
    ): Promise<{ provider: Provider.Info } | { errors: Provider.FieldError[] } | { conflict: Conflict<Provider.Info> }>
    /** Undefined when there is no such provider. */
    update(
      id: string,
      input: Provider.UpdateInput,
    ): Promise<
      | { provider: Provider.Info }
      | { errors: Provider.FieldError[] }
      | { conflict: Conflict<Provider.Info> }
      | undefined
    >
    /** False when there is no such provider; errors when an agent uses it. */
    remove(id: string): Promise<boolean | { errors: Provider.FieldError[] }>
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
    /** Verifies the webhook secret, renders the task template from the body and starts the run. */
    webhook(triggerID: string, secret: string, body: unknown): Promise<WebhookOutcome>
  }
  /** Agent-scoped API keys: hashed at rest, revocable, and only able to start runs of their agent. */
  agentKeys: {
    list(agentID: string): Promise<Trigger.Key[]>
    create(
      agentID: string,
      input: Trigger.KeyCreateInput,
      actor: Auth.Actor,
    ): Promise<{ key: string; info: Trigger.Key } | { errors: Trigger.FieldError[] }>
    /** Undefined when there is no such key on that agent. */
    revoke(agentID: string, keyID: string, actor: Auth.Actor): Promise<Trigger.Key | undefined>
    /** Resolves a live key's plaintext token to its agent and creating user. */
    authenticate(token: string): Promise<{ keyID: string; agentID: string; userID: string } | undefined>
  }
  /** Parts agents reuse: policies, skills, MCP servers and prompt blocks. */
  registry: {
    list(query?: Registry.ListQuery): Registry.Summary[]
    get(id: string): Registry.Item | undefined
    create(input: Registry.Input, actor?: Auth.Actor): Promise<SavedItem>
    /** Undefined when there is no such item. */
    update(id: string, input: Registry.Input, actor?: Auth.Actor): Promise<SavedItem | undefined>
    /** Published versions, oldest first; empty for MCP items. Undefined when there is no such item. */
    versions(id: string): Promise<Registry.VersionSummary[] | undefined>
    /** One published version. Undefined when the item or version does not exist, or the item is an MCP server. */
    version(id: string, version: number): Promise<Registry.Version | undefined>
    /** Differences between two published versions. Undefined when the item or either version does not exist. */
    diff(id: string, from: number, to: number): Promise<Registry.Diff | undefined>
    remove(id: string): Promise<Removed>
    /** Undefined when there is no such item. */
    usage(id: string): Registry.Usage | undefined
    /** Connects to an MCP server item and lists its tools. Undefined when there is no such MCP item. */
    test(id: string): Promise<Registry.McpTest | { error: string } | undefined>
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
  }
  ceiling: {
    get(): Registry.Ceiling
    set(
      input: Registry.Ceiling,
    ): Promise<Registry.Ceiling | { errors: FieldError[] } | { conflict: Conflict<Registry.Ceiling> }>
  }
  /** Chat preferences stored on the server, so every browser sees the same pins. */
  preferences: {
    get(): Promise<Preferences.Info>
    update(input: Preferences.UpdateInput): Promise<Preferences.Info | { conflict: Conflict<Preferences.Info> }>
  }
  /** Persisted platform behavior settings, managed through the admin settings API. */
  settings: {
    get(): Settings.Info
    update(input: Settings.Info): Promise<Settings.Info | { conflict: Conflict<Settings.Info> }>
    /** Synchronous live view for tool factories and run/tool consumers; updates apply without restart. */
    current(): Settings.Info
  }
  /** Own long-term memories across the user's user and user-agent namespaces. */
  memory: {
    listOwned(userID: string): Promise<Memory.Info[]>
    removeOwned(userID: string, memoryID: string): Promise<boolean>
  }
  /** Per-user write-only secrets. Values are sealed before storage and never returned. */
  secrets: {
    list(ownerID: string): Promise<Secret.Metadata[]>
    put(
      ownerID: string,
      name: string,
      value: string,
    ): Promise<{ secret: Secret.Metadata } | { errors: Toolbox.FieldError[] } | { conflict: Conflict<Secret.Metadata> }>
    remove(ownerID: string, name: string): Promise<boolean>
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
    publish(id: string, input: Toolbox.PublishInput, actor: Auth.Actor): Promise<SavedToolbox | undefined>
    versions(id: string, actor?: Auth.Actor): Toolbox.VersionSummary[] | undefined
    version(id: string, version: number, actor?: Auth.Actor): Toolbox.VersionDetail | undefined
    reviews(id: string, actor?: Auth.Actor): ToolboxReview.Record[] | undefined
    rollback(id: string, input: Toolbox.RollbackInput, actor: Auth.Actor): Promise<SavedToolbox | undefined>
    deprecate(id: string, version: number, actor: Auth.Actor): Promise<SavedVersion | undefined>
    yank(id: string, version: number, actor: Auth.Actor): Promise<SavedVersion | undefined>
    undeprecate(id: string, version: number, actor: Auth.Actor): Promise<SavedVersion | undefined>
    import(id: string, input: OpenApiContract.Input, actor: Auth.Actor): Promise<SavedImport | undefined>
    /** Re-reads a new document into one openapi source and returns the saved draft plus the operation diff. */
    sync(id: string, sourceID: string, input: Api.SyncInput, actor: Auth.Actor): Promise<SavedSync | undefined>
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
  /** Admin audit export of toolbox calls from stored runs. */
  auditToolboxCalls(query?: Audit.Query): Promise<Audit.Export>
  /** Usage totals grouped by user, agent or model. Non-admins see only their own runs. */
  usage(query?: Usage.Query, actor?: Auth.Actor): Promise<Usage.Report>
  /** Lifecycle audit entries recorded by this builder, oldest first. */
  auditToolboxLifecycle(): AuditReport.LifecycleEntry[]
  /** Admin auth audit export from the append-only auth audit store. */
  auditAuth(query?: Audit.AuthQuery): Promise<Audit.AuthExport>
  /** Operator review of discovered MCP tool definition changes. */
  mcpReviews: {
    /** Undefined when there is no such MCP server. */
    list(serverID: string): McpReview.Record[] | undefined
    /** Accepts the current discovered definition as the baseline for new selections. */
    accept(
      serverID: string,
      toolName: string,
      input: McpReview.AcceptInput,
    ): Promise<{ record: McpReview.Record } | { errors: Toolbox.FieldError[] } | undefined>
  }
  catalogTools(query?: Catalog.Query): Catalog.Tool[]
  catalogCategories(): Catalog.CategoryCount[]
  /** Closes the MCP connections. */
  close(): Promise<void>
}

export async function create(config: Config.Resolved, options: Options): Promise<Info> {
  const auditStore = options.audit ?? AuditStore.memory()
  const agentEntries = await options.agents.entries()
  const specs = new Map(agentEntries.map((entry) => [entry.value.id, entry.value]))
  const specRevisions = new Map(agentEntries.map((entry) => [entry.value.id, entry.revision]))
  const itemEntries = await options.registry.entries()
  const items = new Map(itemEntries.map((entry) => [entry.value.id, entry.value]))
  const itemRevisions = new Map(itemEntries.map((entry) => [entry.value.id, entry.revision]))
  const agentVersions = new Map(
    (
      await Promise.all(
        agentEntries.map(async (entry) => {
          const latest = (await options.agents.versions(entry.value.id)).at(-1)
          return latest ? ([entry.value.id, latest.version] as const) : undefined
        }),
      )
    ).filter((entry): entry is readonly [string, number] => entry !== undefined),
  )
  const itemVersions = new Map(
    (
      await Promise.all(
        itemEntries.map(async (entry) => {
          if (entry.value.kind === "mcp") return undefined
          const latest = (await options.registry.versions(entry.value.id)).at(-1)
          return latest ? ([entry.value.id, latest.version] as const) : undefined
        }),
      )
    ).filter((entry): entry is readonly [string, number] => entry !== undefined),
  )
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
  // A server with no stored review records predates definition review; seed its tools as the approved baseline.
  const trackedMcpServers = new Set((toolboxState.mcpDefinitions ?? []).map((record) => record.serverID))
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
  const mcpDefinitions = new Map<string, ToolboxStore.McpDefinitionRecord>()
  const mcpKey = (serverID: string, toolName: string) => `${serverID}:${toolName}`
  for (const record of toolboxState.mcpDefinitions ?? [])
    mcpDefinitions.set(mcpKey(record.serverID, record.toolName), record)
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
    envFallback && (ownerID === null || isAdminOwner(ownerID))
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
  ]
  const secretStore = options.secretStore ?? SecretStore.memory()
  const memoryStore = options.memoryStore ?? MemoryStore.memory()
  const secretBox = options.secretKeyring ? await SecretBox.create(options.secretKeyring) : undefined
  const providerStore = options.providers ?? ProviderStore.memory()
  const triggerStore = options.triggers ?? TriggerStore.memory()
  const providerRecords = new Map<string, ProviderStore.Record>()
  const providerRevisions = new Map<string, number>()
  const providerKeys = new Map<string, string>()
  const providerKeyErrors = new Map<string, string>()
  const rememberProvider = async (record: ProviderStore.Record) => {
    providerRecords.set(record.info.id, record)
    providerKeys.delete(record.info.id)
    providerKeyErrors.delete(record.info.id)
    if (!secretBox) {
      providerKeyErrors.set(
        record.info.id,
        `The API key for model provider '${record.info.name}' cannot be decrypted: no secret keyring is configured`,
      )
      return
    }
    try {
      providerKeys.set(record.info.id, await secretBox.open(record.info.id, "API_KEY", record.sealed))
    } catch (cause) {
      providerKeyErrors.set(
        record.info.id,
        `The API key for model provider '${record.info.name}' could not be decrypted: ${message(cause)}`,
      )
    }
  }
  for (const entry of await providerStore.entries()) {
    providerRevisions.set(entry.value.info.id, entry.revision)
    await rememberProvider(entry.value)
  }
  const secretPlaintexts = new Map<string, string>()
  const secretErrors = new Map<string, string>()
  const secretMetadata = new Map<string, { ownerID: string; name: string; updatedAt: string }>()
  const secretRevisions = new Map<string, number>()
  const secretCreated = new Map<string, string>()
  const secretKey = (ownerID: string, name: string) => `${ownerID}:${name}`
  const rememberSecret = async (entry: Revision.Entry<SecretStore.Record>, plaintext: string | undefined) => {
    const record = entry.value
    const key = secretKey(record.ownerID, record.name)
    secretRevisions.set(key, entry.revision)
    secretCreated.set(key, record.createdAt)
    secretMetadata.set(key, { ownerID: record.ownerID, name: record.name, updatedAt: record.updatedAt })
    secretErrors.delete(key)
    if (plaintext !== undefined) {
      secretPlaintexts.set(key, plaintext)
      return
    }
    secretPlaintexts.delete(key)
    if (!secretBox) {
      secretErrors.set(key, `Secret '${record.name}' cannot be decrypted: no secret keyring is configured`)
      return
    }
    try {
      secretPlaintexts.set(key, await secretBox.open(record.ownerID, record.name, record.sealed))
    } catch (cause) {
      secretErrors.set(key, message(cause))
    }
  }
  for (const entry of await secretStore.entries()) {
    await rememberSecret(entry, undefined)
  }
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
    [...new Set([...secrets.values(), ...providerKeys.values()])]
      .filter((value) => value.length > 0)
      .toSorted((a, b) => b.length - a.length)
  const mcp = McpServers.pool(
    options.env ?? {},
    () => state.settings.registry.allowEnv,
    () => redactionValues(),
  )
  await scrubMcpDefinitions()
  await reconnectMcp((item) => !trackedMcpServers.has(item.id))
  const compiled = new Map<string, Exclude<ReturnType<typeof compile>, { errors: FieldError[] }>>()
  const broken = new Map<string, FieldError[]>()
  // Writes run one at a time, so a name check and its insert cannot interleave with another's.
  let writing: Promise<unknown> = Promise.resolve()
  await migrateSkillFiles()
  refresh()

  const registry: Agent.Registry = {
    get: (id) => compiled.get(id)?.agent,
    list: () => [...specs.keys()].flatMap((id) => compiled.get(id)?.agent ?? []),
    default() {
      const primary = registry.list().filter((agent) => agent.mode !== "subagent")
      return primary.find((agent) => agent.name === state.settings.defaultAgent) ?? primary[0]
    },
    recover(info) {
      return recoverAgent(info)
    },
  }
  const runSecrets = new Map<string, string[]>()
  const runs: Store.Store = {
    ...options.runs,
    create: (input) => {
      const values = secretValuesForPins(input.pins)
      runSecrets.set(input.id, values)
      return options.runs.create(redactValue(input, values) as Store.CreateInput)
    },
    continueSession: (input, previousRunID, title) => {
      const values = secretValuesForPins(input.pins)
      runSecrets.set(input.id, values)
      return options.runs.continueSession(
        redactValue(input, values) as Parameters<Store.Store["continueSession"]>[0],
        previousRunID,
        title === undefined ? undefined : redactText(title, values),
      )
    },
    append: async (runID, input) => {
      const values = await runSecretValues(runID)
      return options.runs.append(runID, redactValue(input, values) as Event.Input)
    },
    finish: async (runID, owner, outcome) => {
      const values = await runSecretValues(runID)
      return options.runs.finish(runID, owner, redactValue(outcome, values) as Store.Outcome)
    },
    checkpoint: async (runID, snapshot) => {
      const values = await runSecretValues(runID)
      return options.runs.checkpoint(runID, redactValue(snapshot, values) as Parameters<Store.Store["checkpoint"]>[1])
    },
    createSession: (input) => {
      const values = redactionValues()
      return options.runs.createSession(redactValue(input, values) as Parameters<Store.Store["createSession"]>[0])
    },
    updateSession: (sessionID, input) => {
      const values = redactionValues()
      return options.runs.updateSession(
        sessionID,
        redactValue(input, values) as Parameters<Store.Store["updateSession"]>[1],
      )
    },
    renameSession: (sessionID, from, to) => {
      const values = redactionValues()
      return options.runs.renameSession(sessionID, redactText(from, values), redactText(to, values))
    },
  }
  const ephemeral = createEphemeralRedactor((runID) => runSecrets.get(runID) ?? redactionValues())
  const host = Host.create(config, registry, {
    store: runs,
    model: options.model,
    memory: async ({ agent, userID, limit }) => {
      const namespace = Memory.namespace(agent.memory ?? Memory.DEFAULT_SETTINGS, {
        ...(userID === undefined ? {} : { userID }),
        agentID: agent.id,
      })
      if (!namespace) return []
      return (await memoryStore.list(namespace, { limit })).map((entry) => entry.text)
    },
    settings: (agent?: Agent.Info): Host.Settings => {
      const base = state.settings
      if (!agent?.provider) return base
      const record = providerRecords.get(agent.provider)
      const apiKey = providerKeys.get(agent.provider)
      const model = agent.model ?? record?.info.models[0]
      if (!record || apiKey === undefined || model === undefined) return base
      const price = record.info.pricing?.[model]
      return {
        ...base,
        provider: {
          model,
          apiKey,
          ...(record.info.baseUrl ? { baseURL: record.info.baseUrl } : {}),
          ...(price ? { price } : {}),
        },
      }
    },
    ...(options.attachments ? { attachments: options.attachments } : {}),
    redactEphemeral: (runID, event) => ephemeral.redact(runID, event),
    flushEphemeral: (runID) => ephemeral.flush(runID),
  })

  const usageReport = async (query?: Usage.Query, actor?: Auth.Actor): Promise<Usage.Report> => {
    const groupBy = Usage.Query.parse(query ?? {}).groupBy
    const source = actor && !Access.isAdmin(actor) ? await runs.listByUser(actor.id) : await runs.list(10_000)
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

  return {
    ...host,
    usage: usageReport,
    memory: {
      listOwned: (userID) => memoryStore.listOwned(userID),
      removeOwned: (userID, memoryID) => memoryStore.removeOwned(userID, memoryID),
    },
    agents: {
      get(id) {
        const spec = specs.get(id)
        if (!spec) return undefined
        const result = compiled.get(id)
        if (!result) return { spec, errors: broken.get(id) ?? [] }
        const { agent, sources, ceilingSource, warnings } = result
        const errors = spec.subagents.flatMap((id, index) =>
          compiled.has(id)
            ? []
            : [{ path: ["subagents", index], message: `Subagent '${specs.get(id)?.name ?? id}' cannot run` }],
        )
        if (errors.length) return { spec, errors, ...(warnings.length ? { warnings } : {}) }
        const budget = agent.budget?.maxTokens
        return {
          spec,
          errors: [],
          ...(warnings.length ? { warnings } : {}),
          effective: {
            ...sources,
            model: host.engine.modelFor(agent).id,
            tools: host.engine.toolNames(agent),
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
            const warnings = compiled.get(spec.id)?.warnings ?? []
            return { spec, errors: broken.get(spec.id) ?? [], ...(warnings.length ? { warnings } : {}) }
          })
          .toSorted((a, b) => a.spec.name.localeCompare(b.spec.name)),
      create: (input, actor) => serialize(() => saveAgent(input, undefined, actor)),
      update: (id, input, actor) =>
        serialize(async () =>
          specs.has(id) ? saveAgent(input, { id, expectedRevision: specRevisions.get(id) ?? 0 }, actor) : undefined,
        ),
      remove: (id) =>
        serialize(async () => {
          if (!specs.has(id)) return false
          const users = [...specs.values()].filter((spec) => spec.id !== id && spec.subagents.includes(id))
          if (users.length) return inUse(["subagents"], "Used as a subagent by", users)
          await options.agents.remove(id)
          await triggerStore.removeForAgent(id)
          specs.delete(id)
          specRevisions.delete(id)
          refresh()
          return true
        }),
      versions: async (id) =>
        specs.has(id) ? (await options.agents.versions(id)).map(agentVersionSummary) : undefined,
      version: async (id, version) => {
        if (!specs.has(id)) return undefined
        const record = await options.agents.version(id, version)
        return record && agentVersion(record)
      },
      diff: async (id, from, to) => {
        if (!specs.has(id)) return undefined
        const [before, after] = await Promise.all([options.agents.version(id, from), options.agents.version(id, to)])
        if (!before || !after) return undefined
        return Revision.diffAgent(before.spec, after.spec)
      },
    },
    providers: {
      list: () =>
        [...providerRecords.values()]
          .map((record) => structuredClone(record.info))
          .toSorted((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id)),
      get: (id) => {
        const record = providerRecords.get(id)
        return record ? structuredClone(record.info) : undefined
      },
      create: (input) =>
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
            models: data.models,
            ...(data.baseUrl === undefined ? {} : { baseUrl: data.baseUrl }),
            ...(data.pricing === undefined ? {} : { pricing: data.pricing }),
            createdAt: now,
            updatedAt: now,
          }
          const sealed = await secretBox.seal(id, "API_KEY", data.apiKey)
          const record: ProviderStore.Record = { info, sealed }
          const entry = await providerStore.create(record)
          providerRecords.set(id, entry.value)
          providerRevisions.set(id, entry.revision)
          providerKeys.set(id, data.apiKey)
          providerKeyErrors.delete(id)
          refresh()
          return { provider: structuredClone(info) }
        }),
      update: (id, input) =>
        serialize(async () => {
          const previous = providerRecords.get(id)
          if (!previous) return undefined
          const parsed = Provider.UpdateInput.safeParse(input)
          if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
          const data = parsed.data
          if (
            [...providerRecords.values()].some(
              (record) => record.info.id !== id && record.info.name.toLowerCase() === data.name.toLowerCase(),
            )
          )
            return { errors: [{ path: ["name"], message: `A model provider named '${data.name}' already exists` }] }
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
            sealed = await secretBox.seal(id, "API_KEY", data.apiKey)
          }
          const info: Provider.Info = {
            id: previous.info.id,
            name: data.name,
            models: data.models,
            ...(data.baseUrl === undefined ? {} : { baseUrl: data.baseUrl }),
            ...(data.pricing === undefined ? {} : { pricing: data.pricing }),
            createdAt: previous.info.createdAt,
            updatedAt: new Date().toISOString(),
          }
          const record: ProviderStore.Record = { info, sealed }
          let entry: Revision.Entry<ProviderStore.Record>
          try {
            entry = await providerStore.update(record, providerRevisions.get(id) ?? 0)
          } catch (cause) {
            if (!(cause instanceof Revision.ConflictError)) throw cause
            const current = cause.current as Revision.Entry<ProviderStore.Record> | undefined
            if (current) {
              providerRevisions.set(id, current.revision)
              await rememberProvider(current.value)
            } else {
              providerRecords.delete(id)
              providerRevisions.delete(id)
              providerKeys.delete(id)
              providerKeyErrors.delete(id)
            }
            refresh()
            return {
              conflict: {
                fields: conflictFields("The model provider changed in storage; reload and retry."),
                current: current?.value.info,
              },
            }
          }
          providerRecords.set(id, entry.value)
          providerRevisions.set(id, entry.revision)
          if (data.apiKey !== undefined) {
            providerKeys.set(id, data.apiKey)
            providerKeyErrors.delete(id)
          }
          refresh()
          return { provider: structuredClone(info) }
        }),
      remove: (id) =>
        serialize(async () => {
          if (!providerRecords.has(id)) return false
          const users = [...specs.values()].filter((spec) => spec.provider === id)
          if (users.length) return inUse(["id"], "Used by agents", users)
          await providerStore.remove(id)
          providerRecords.delete(id)
          providerRevisions.delete(id)
          providerKeys.delete(id)
          providerKeyErrors.delete(id)
          refresh()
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
          const now = new Date().toISOString()
          const secret = data.kind === "webhook" ? Tokens.secret("xwh_") : undefined
          const nextRunAt =
            data.kind === "cron" && data.enabled && data.schedule ? (Trigger.nextRun(data.schedule, now) ?? null) : null
          const trigger = Trigger.Info.parse({
            ...data,
            id: Id.create("trigger"),
            agentID,
            createdAt: now,
            updatedAt: now,
          })
          const entry = await triggerStore.create({
            trigger,
            secretHash: secret === undefined ? null : Tokens.digest(secret),
            nextRunAt,
          })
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
            id: previous.trigger.id,
            agentID,
            createdAt: previous.trigger.createdAt,
            updatedAt: now,
          })
          try {
            const entry = await triggerStore.update({ trigger, secretHash, nextRunAt }, current.revision)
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
          return triggerStore.remove(triggerID)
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
            const info = await host.engine.start({
              task: trigger.taskTemplate,
              agentID: trigger.agentID,
              userID: trigger.runAs,
            })
            started.push(info.id)
          } catch (cause) {
            failed.push({ triggerID: trigger.id, message: message(cause) })
          }
        }
        return { started, failed }
      },
      webhook: async (triggerID, secret, rawBody) => {
        const current = await triggerStore.record(triggerID)
        if (!current) return { error: "not_found", message: "No webhook trigger with that ID" }
        const { trigger, secretHash } = current.value
        if (trigger.kind !== "webhook" || !trigger.enabled)
          return { error: "not_found", message: "No webhook trigger with that ID" }
        if (!secretHash || secret.length === 0 || !Tokens.equal(Tokens.digest(secret), secretHash))
          return { error: "unauthorized", message: "Invalid webhook trigger or secret" }
        const body = Trigger.WebhookBody.safeParse(rawBody)
        if (!body.success)
          return { error: "bad_request", message: body.error.issues.map((issue) => issue.message).join("; ") }
        const rendered = Trigger.render(trigger.taskTemplate, body.data)
        if ("error" in rendered) return { error: "bad_request", message: rendered.error }
        try {
          const run = await host.engine.start({
            task: rendered.text,
            agentID: trigger.agentID,
            userID: trigger.runAs,
          })
          return { run }
        } catch (cause) {
          if (cause instanceof Engine.ConflictError || cause instanceof Engine.UnknownError)
            return { error: "bad_request", message: message(cause) }
          throw cause
        }
      },
    },
    agentKeys: {
      list: (agentID) => triggerStore.listKeys(agentID),
      create: (agentID, input, actor) =>
        serialize(async () => {
          Access.requireAdmin(actor)
          const parsed = Trigger.KeyCreateInput.safeParse(input)
          if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
          if (!specs.has(agentID)) return { errors: [{ path: ["agentID"], message: `Unknown agent '${agentID}'` }] }
          const key = Tokens.secret("xak_")
          const now = new Date().toISOString()
          const info = Trigger.Key.parse({
            id: Id.create("agentKey"),
            agentID,
            name: parsed.data.name,
            createdBy: actor.id,
            createdAt: now,
            lastUsedAt: null,
            revokedAt: null,
          })
          await triggerStore.createKey(info, Tokens.digest(key))
          return { key, info }
        }),
      revoke: (agentID, keyID, actor) =>
        serialize(async () => {
          Access.requireAdmin(actor)
          return triggerStore.revokeKey(agentID, keyID, new Date().toISOString())
        }),
      authenticate: async (token) => {
        if (!token.startsWith("xak_")) return undefined
        const found = await triggerStore.keyByHash(Tokens.digest(token))
        if (!found || found.revokedAt !== null) return undefined
        await triggerStore.touchKey(found.id, new Date().toISOString())
        return { keyID: found.id, agentID: found.agentID, userID: found.createdBy }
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
            updatedAt,
          })),
      get: (id) => items.get(id),
      create: (input, actor) => serialize(() => saveItem(input, undefined, actor)),
      update: (id, input, actor) =>
        serialize(async () => (items.has(id) ? saveItem(input, items.get(id), actor) : undefined)),
      versions: async (id) => {
        const item = items.get(id)
        if (!item) return undefined
        if (item.kind === "mcp") return []
        return (await options.registry.versions(id)).map(itemVersionSummary)
      },
      version: async (id, version) => {
        const item = items.get(id)
        if (!item || item.kind === "mcp") return undefined
        const record = await options.registry.version(id, version)
        return record && itemVersion(record)
      },
      diff: async (id, from, to) => {
        const item = items.get(id)
        if (!item || item.kind === "mcp") return undefined
        const [before, after] = await Promise.all([
          options.registry.version(id, from),
          options.registry.version(id, to),
        ])
        if (!before || !after) return undefined
        return Revision.diffItem(item.kind, before.spec, after.spec)
      },
      remove: (id) =>
        serialize(async () => {
          const item = items.get(id)
          if (!item) return false
          if (state.ceiling === id) return { errors: [{ path: ["id"], message: "It is the policy ceiling" }] }
          const users = usersOf(id)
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
          if (item.kind === "mcp") {
            await mcp.close(id)
            for (const key of [...mcpDefinitions.keys()]) if (key.startsWith(`${id}:`)) mcpDefinitions.delete(key)
            await toolboxStore.removeMcpDefinitions(id)
          }
          if (item.kind === "skill") await releaseUnreferencedFiles(skillFiles)
          refresh()
          return true
        }),
      usage(id) {
        if (!items.has(id)) return undefined
        return { agents: usersOf(id).map(({ id, name }) => ({ id, name })), ceiling: state.ceiling === id }
      },
      async test(id) {
        const item = items.get(id)
        if (item?.kind !== "mcp") return undefined
        return mcp
          .test(item)
          .then((tools) => ({ tools: tools.map((tool) => ({ name: tool.name, description: tool.description })) }))
          .catch((cause: unknown) => ({ error: message(cause) }))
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
            return { conflict: replaced.conflict }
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
          const file = fileOf(id, fileID)
          if (skill?.kind !== "skill" || !file) return false
          const replaced = await replaceItem(
            {
              ...skill,
              spec: { ...skill.spec, files: skill.spec.files.filter((entry) => entry.id !== fileID) },
            },
            actor,
          )
          if (!replaced.ok) return { conflict: replaced.conflict }
          await releaseUnreferencedFiles([file])
          return true
        }),
    },
    ceiling: {
      get: () => ({ policyID: state.ceiling }),
      set: (input) =>
        serialize(async () => {
          if (input.policyID !== null && items.get(input.policyID)?.kind !== "policy")
            return { errors: [{ path: ["policyID"], message: `Unknown policy '${input.policyID}'` }] }
          let entry: Revision.Entry<string | null>
          try {
            entry = await options.registry.setCeiling(input.policyID, state.ceilingRevision)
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
                current: current ? { policyID: current.value } : undefined,
              },
            }
          }
          state.ceiling = entry.value
          state.ceilingRevision = entry.revision
          refresh()
          return { policyID: state.ceiling }
        }),
    },
    preferences: {
      get: () => options.registry.preferences(),
      update: (input) =>
        serialize(async () => {
          const next = { pinnedAgentIDs: input.pinnedAgentIDs ?? state.preferences.pinnedAgentIDs }
          let entry: Revision.Entry<Preferences.Info>
          try {
            entry = await options.registry.setPreferences(next, state.preferencesRevision)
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
                current: current?.value,
              },
            }
          }
          state.preferences = entry.value
          state.preferencesRevision = entry.revision
          return entry.value
        }),
    },
    settings: {
      get: () => structuredClone(state.settings),
      update: (input) =>
        serialize(async () => {
          const previous = state.settings
          const next = Settings.Info.parse(input)
          let entry: Revision.Entry<Settings.Info>
          try {
            entry = await options.registry.setSettings(next, state.settingsRevision)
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
                current: current?.value,
              },
            }
          }
          state.settings = entry.value
          state.settingsRevision = entry.revision
          await scrubMcpDefinitions()
          if (!sameAllowEnv(previous.registry.allowEnv, entry.value.registry.allowEnv)) await reconnectMcp(() => false)
          refresh()
          return structuredClone(entry.value)
        }),
      current: () => structuredClone(state.settings),
    },
    secrets: {
      list: async (ownerID) =>
        [...secretMetadata.values()]
          .filter((entry) => entry.ownerID === ownerID)
          .toSorted((a, b) => a.name.localeCompare(b.name))
          .map(({ name, updatedAt }) => ({ name, updatedAt })),
      put: (ownerID, name, value) => serialize(() => putSecret(ownerID, name, value)),
      remove: (ownerID, name) => serialize(() => removeSecret(ownerID, name)),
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
          const users = [...specs.values()].filter((spec) =>
            spec.tools.some((ref) => "toolbox" in ref && ref.toolbox === id),
          )
          if (users.length) return inUse(["id"], "Used by", users)
          const now = new Date().toISOString()
          const removed = { ...head, deletedAt: now, updatedAt: now }
          await toolboxStore.remove(removed)
          toolboxHeads.set(id, removed)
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
      publish: (id, input, actor) =>
        serialize(async () => {
          const head = activeHead(id)
          if (!head) return undefined
          Access.requireAdmin(actor)
          if (!Access.canDirectPublish(head.ownerID, actor))
            return {
              errors: [{ path: ["review"], message: "Submit this toolbox for admin review before publishing" }],
            }
          return publishToolbox(head, input)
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
      sync: (id, sourceID, input, actor) =>
        serialize(async () => {
          const head = activeHead(id)
          if (!head) return undefined
          Access.requireMaintain(maintainersOf(head), actor)
          return syncToolbox(head, sourceID, input, actor)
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
          .map(toChangeRequest)
      },
      change: (id, changeID, actor) => {
        const head = activeHead(id)
        if (!head || (actor && !canReadHead(head, actor))) return undefined
        const change = changeByID(id, changeID)
        return change && toChangeRequest(change)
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
          const spec = redactSpec(change.spec, head.ownerID, head.envFallback)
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
            knownSecrets: knownSecrets(change.spec, head.ownerID, head.envFallback),
            resolveSecret: (name) => {
              if (!baseSecrets.has(name))
                throw new Tool.Error(
                  `Secret '${name}' is not part of the base published version; change checks only resolve its secrets.`,
                )
              return resolveSecretValue(name, head.ownerID, head.envFallback)
            },
            approvedOrigin: baseSource ? urlOrigin(baseSource.baseUrl) : null,
            approvedInternalHosts: approvedInternalHosts(),
          })
          return redactData(checks, change.spec, head.ownerID, head.envFallback)
        }),
    },
    mcpReviews: {
      list: (serverID) => {
        const item = items.get(serverID)
        if (item?.kind !== "mcp") return undefined
        return [...mcpDefinitions.values()]
          .filter((record) => record.serverID === serverID)
          .map((record) => scrubbedMcpRecord(record))
          .toSorted((a, b) => a.toolName.localeCompare(b.toolName))
      },
      accept: (serverID, toolName, input) =>
        serialize(async () => {
          const item = items.get(serverID)
          if (item?.kind !== "mcp") return undefined
          const key = mcpKey(serverID, toolName)
          const found = mcpDefinitions.get(key)
          if (!found)
            return { errors: [{ path: ["toolName"], message: `No discovered definition for tool '${toolName}'` }] }
          const record = scrubbedMcpRecord(found)
          const accepted: ToolboxStore.McpDefinitionRecord = {
            ...record,
            baseline: record.current,
            baselineHash: record.currentHash,
            state: "approved",
            changedAt: null,
            reviewedAt: new Date().toISOString(),
            note: input.note === undefined ? null : redactText(input.note, knownSecrets()),
          }
          await toolboxStore.saveMcpDefinition(accepted)
          const storedKey = mcpKey(found.serverID, found.toolName)
          const nextKey = mcpKey(accepted.serverID, accepted.toolName)
          if (nextKey !== storedKey) {
            mcpDefinitions.delete(storedKey)
            await toolboxStore.removeMcpDefinition(found.serverID, found.toolName)
          }
          mcpDefinitions.set(nextKey, accepted)
          refresh()
          return { record: accepted }
        }),
    },
    catalogTools: (query = {}) => filterCatalogTools(buildCatalogTools(), query),
    catalogCategories: () => {
      const grouped = Map.groupBy(buildCatalogTools(), (tool) => tool.category)
      return [...grouped]
        .map(([name, tools]) => ({ name, count: tools.length }))
        .toSorted((left, right) => left.name.localeCompare(right.name))
    },
    auditToolboxCalls: (query = {}) =>
      AuditReport.toolboxCalls(options.runs, query, (call) => {
        if (!call.toolboxID || call.toolboxVersion === undefined) return redactionValues()
        const version = versionsOf(call.toolboxID).find(
          (entry) => entry.version === call.toolboxVersion && entry.status === "published",
        )
        return version ? knownSecrets(version.spec, version.ownerID, version.envFallback) : redactionValues()
      }),
    auditToolboxLifecycle: () => structuredClone(lifecycleAudit),
    auditAuth: (query = {}) => AuditReport.auth(auditStore, query),
    close: () => mcp.closeAll(),
  }

  async function saveAgent(
    input: AgentSpecContract.Input,
    existing: { id: string; expectedRevision: number } | undefined,
    actor?: Auth.Actor,
  ): Promise<Saved> {
    const { changelog, ...fields } = input
    const spec = { ...fields, id: existing?.id ?? Id.agent() } as AgentSpecContract.Info
    const others = [...specs.values()].filter((other) => other.id !== spec.id)
    if (others.some((other) => other.name.toLowerCase() === spec.name.toLowerCase()))
      return { errors: [{ path: ["name"], message: `An agent named '${spec.name}' already exists` }] }
    const reviewErrors = mcpSelectionReviewErrors(spec)
    if (reviewErrors.length) return { errors: reviewErrors }
    const result = compile(spec)
    if ("errors" in result) return result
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
    const latest = (await options.agents.versions(entry.value.id)).at(-1)
    if (latest?.hash !== Hash.agent(entry.value)) {
      try {
        const published = await options.agents.publish(entry.value.id, {
          author: actor?.id ?? "system",
          changelog: changelog ?? null,
          expectedRevision: entry.revision,
        })
        agentVersions.set(entry.value.id, published.version)
      } catch (cause) {
        return agentConflict(cause, entry.value.id)
      }
    } else if (latest) agentVersions.set(entry.value.id, latest.version)
    refresh()
    return { spec: entry.value }
  }

  async function agentConflict(cause: unknown, id: string): Promise<Saved> {
    if (!(cause instanceof Revision.ConflictError)) throw cause
    const current = cause.current as Revision.Entry<AgentSpecContract.Info> | undefined
    if (current) {
      specs.set(id, current.value)
      specRevisions.set(id, current.revision)
    } else {
      specs.delete(id)
      specRevisions.delete(id)
    }
    const latest = (await options.agents.versions(id)).at(-1)
    if (latest) agentVersions.set(id, latest.version)
    else agentVersions.delete(id)
    refresh()
    return {
      conflict: {
        fields: conflictFields("The agent changed in storage; reload and retry."),
        current: current?.value,
      },
    }
  }

  function agentVersionSummary(record: AgentStore.VersionRecord): AgentSpecContract.VersionSummary {
    return {
      agentID: record.agentID,
      version: record.version,
      hash: record.hash,
      changelog: record.changelog,
      author: record.author,
      createdAt: record.createdAt,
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
    }
  }

  function itemVersion(record: RegistryStore.VersionRecord): Registry.Version {
    return { ...itemVersionSummary(record), spec: structuredClone(record.spec) }
  }

  /**
   * Creates an item, or replaces `previous`. An MCP server must connect before it is stored. Agents using the item are
   * recompiled; one that no longer compiles reports why through `agents.get`.
   */
  async function saveItem(input: Registry.Input, previous?: Registry.Item, actor?: Auth.Actor): Promise<SavedItem> {
    const fail = (path: FieldError["path"], text: string) => ({ errors: [{ path, message: text }] })
    const { changelog, ...fields } = input
    if (previous && previous.kind !== fields.kind)
      return fail(["kind"], `Cannot change '${previous.kind}' to '${fields.kind}'`)
    const others = [...items.values()].filter((item) => item.id !== previous?.id && item.kind === fields.kind)
    if (others.some((item) => item.name.toLowerCase() === fields.name.toLowerCase()))
      return fail(["name"], `A ${fields.kind} named '${fields.name}' already exists`)
    if (fields.kind === "mcp") {
      if (previous?.kind === "mcp" && previous.spec.prefix !== fields.spec.prefix)
        return fail(["spec", "prefix"], "The prefix cannot change: policies name its tools by it")
      if (others.some((item) => item.kind === "mcp" && item.spec.prefix === fields.spec.prefix))
        return fail(["spec", "prefix"], `Another MCP server uses the prefix '${fields.spec.prefix}'`)
      const [name] = McpServers.refused(fields.spec.transport, state.settings.registry.allowEnv)
      if (name)
        return fail(
          ["spec", "transport", "headers"],
          `Environment variable ${name} is not allowed; enable it in settings registry.allowEnv`,
        )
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
    } as Registry.Item
    if (item.kind === "mcp") {
      const failed = await mcp.replace(item).then(
        () => undefined,
        (cause: unknown) => message(cause),
      )
      if (failed) return fail(["spec", "transport"], `Cannot connect: ${failed}`)
      const connection = mcp.get(item.id)
      if (connection && "tools" in connection) await recordMcpDiscovery(item, connection.tools, { initial: !previous })
    }
    const saved = await persistItem(item, previous, { changelog, author: actor?.id ?? "system" })
    return saved.ok ? { item: saved.item } : { conflict: saved.conflict }
  }

  function compile(
    spec: AgentSpecContract.Info,
    candidate?: AgentSpecContract.Info,
    overrides: {
      items?: Map<string, Registry.Item>
      versions?: Map<string, number>
      agentVersion?: number
      ceiling?: Registry.Item
    } = {},
  ) {
    const resolveItem = (id: string) => overrides.items?.get(id) ?? items.get(id)
    const { source: ceilingSource, ...defaults } = ceiling(
      overrides.ceiling ?? (state.ceiling ? resolveItem(state.ceiling) : undefined),
    )
    const result = AgentSpec.compile(
      spec,
      {
        agent: (id) => (candidate?.id === id ? candidate : specs.get(id)),
        item: resolveItem,
        mcp: (id) => mcpForCompile(id),
        toolbox: (id, version) => toolboxCatalog(id, version),
        toolboxVersions: (id) => toolboxVersionCatalog(id),
        readFile: async (skillID, fileID) => {
          const file = fileOf(skillID, fileID, resolveItem(skillID))
          if (!file) throw new Error(`The file ${fileID} is not attached to skill ${skillID}`)
          const blob = await options.files.get(SkillFiles.keys(file)[1])
          if (!blob) throw new Error(`The text of file ${fileID} is missing from the file store`)
          return blob.text()
        },
        provider: (id) => {
          const record = providerRecords.get(id)
          if (!record) return undefined
          if (!providerKeys.has(id))
            return {
              error: providerKeyErrors.get(id) ?? `The API key for model provider '${record.info.name}' is unavailable`,
            }
          return { name: record.info.name, models: record.info.models }
        },
      },
      { maxSteps: state.settings.maxSteps, ...defaults },
    )
    if ("errors" in result) return result
    if (options.model === undefined && spec.provider === undefined)
      return { errors: [{ path: ["provider"], message: "Select a model provider" }] }
    const parts = partPins(
      spec,
      resolveItem,
      overrides.versions,
      overrides.agentVersion,
      overrides.ceiling?.id ?? state.ceiling,
    )
    return { ...result, ...(parts.length ? { agent: { ...result.agent, parts } } : {}), ceilingSource }
  }

  /** The exact agent, prompt, skill and policy versions this compilation resolved. */
  function partPins(
    spec: AgentSpecContract.Info,
    resolveItem: (id: string) => Registry.Item | undefined,
    versions?: Map<string, number>,
    agentVersion?: number,
    ceilingID: string | null = state.ceiling,
  ): Run.PartPin[] {
    const pins: Run.PartPin[] = []
    const seen = new Set<string>()
    const addItem = (kind: "prompt" | "skill" | "policy", id: string) => {
      if (seen.has(id)) return
      const item = resolveItem(id)
      const version = versions?.get(id) ?? itemVersions.get(id)
      if (!item || item.kind !== kind || version === undefined) return
      seen.add(id)
      pins.push({ kind, id, version, hash: Hash.item(item) })
    }
    const resolvedAgentVersion = agentVersion ?? agentVersions.get(spec.id)
    if (resolvedAgentVersion !== undefined) {
      pins.push({ kind: "agent", id: spec.id, version: resolvedAgentVersion, hash: Hash.agent(spec) })
    }
    spec.prompts.forEach((id) => addItem("prompt", id))
    spec.skills.forEach((id) => addItem("skill", id))
    spec.policies.forEach((id) => addItem("policy", id))
    if (ceilingID) addItem("policy", ceilingID)
    return pins
  }

  /**
   * The ruleset that caps every agent, and its tools that are never remembered. A registry ceiling also covers every
   * key of settings `permission`, which the engine layers under each agent: otherwise a key only settings sets would
   * decide calls the ceiling leaves to its `*`.
   */
  function ceiling(pinned?: Registry.Item): {
    policy: Permission.Ruleset
    noRemember: string[]
    source: AgentContract.Effective["ceiling"]
  } {
    const chosen = pinned ?? (state.ceiling ? items.get(state.ceiling) : undefined)
    if (chosen?.kind !== "policy")
      return {
        policy: AgentSpec.normalizeRules(state.settings.permission),
        noRemember: [],
        source: { source: "server" },
      }
    const rules = AgentSpec.normalizeRules(chosen.spec.rules)
    const settings = AgentSpec.normalizeRules(state.settings.permission)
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

  function conflictAfterReload(id: string, fields: Toolbox.FieldError[]): SavedToolbox {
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

  function toChangeRequest(change: ToolboxStore.ChangeRequestRecord): Toolbox.ChangeRequest {
    const head = toolboxHeads.get(change.toolboxID)
    const ownerID = head?.ownerID ?? null
    const envFallback = head?.envFallback ?? false
    const values = knownSecrets(change.spec, ownerID, envFallback)
    const review = latestChangeReviewOf(change.toolboxID, change.id)
    return {
      id: change.id as Toolbox.ChangeRequest["id"],
      toolboxID: change.toolboxID as Toolbox.ChangeRequest["toolboxID"],
      baseVersion: change.baseVersion,
      revision: change.revision,
      state: change.state,
      title: redactText(change.title, values),
      description: redactText(change.description, values),
      spec: redactSpec(structuredClone(change.spec), ownerID, envFallback),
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
        current: toChangeRequest(change),
      },
    }
  }

  function changeConflictAfterReload(id: string, changeID: string, expectedRevision: number): SavedChange {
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
        current: toChangeRequest(latest),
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
    const expectedRevision = secretRevisions.get(key)
    const sealed = await secretBox.seal(ownerID, parsedName.data, parsedValue.data.value)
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
      await rememberSecret(entry, parsedValue.data.value)
      return { secret: { name: parsedName.data, updatedAt: entry.value.updatedAt } }
    } catch (cause) {
      if (!(cause instanceof Revision.ConflictError)) throw cause
      const current = cause.current as Revision.Entry<SecretStore.Record> | undefined
      if (current) await rememberSecret(current, undefined)
      else {
        secretRevisions.delete(key)
        secretCreated.delete(key)
        secretPlaintexts.delete(key)
        secretErrors.delete(key)
        secretMetadata.delete(key)
      }
      return {
        conflict: {
          fields: conflictFields("The secret changed in storage; reload and retry."),
          current: current ? { name: current.value.name, updatedAt: current.value.updatedAt } : undefined,
        },
      }
    }
  }

  async function removeSecret(ownerID: string, name: string): Promise<boolean> {
    const removed = await secretStore.remove(ownerID, name)
    const key = secretKey(ownerID, name)
    secretRevisions.delete(key)
    secretCreated.delete(key)
    secretPlaintexts.delete(key)
    secretErrors.delete(key)
    secretMetadata.delete(key)
    return removed
  }

  function publishedOperations(spec: Toolbox.Spec): string[] {
    const source = spec.sources[0]
    if (!source) return []
    return source.type === "native" ? [...source.tools] : source.operations.map((operation) => operation.name)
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
    const safe = draft ? redactSpec(draft.spec, head.ownerID, head.envFallback) : undefined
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
      publishedOperations: published ? publishedOperations(published.spec) : [],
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
    const lastTest = foundTest ? redactData(foundTest, draft.spec, head.ownerID, head.envFallback) : null
    const latest = latestReviewOf(head.id)
    return {
      id: head.id as Toolbox.Detail["id"],
      spec: redactSpec(draft.spec, head.ownerID, head.envFallback),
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
      note: record.note === null ? null : redactData(record.note, record.spec, record.ownerID, record.envFallback),
      revertedFrom: record.revertedFrom,
      deprecatedAt: record.deprecatedAt ?? null,
      yankedAt: record.yankedAt ?? null,
      createdAt: record.createdAt,
      publishedAt: record.publishedAt,
    }
  }

  function versionDetail(record: ToolboxStore.VersionRecord): Toolbox.VersionDetail {
    const snapshots = toolboxSnapshots.get(snapshotKey(record.id, record.version)) ?? []
    const spec = redactSpec(record.spec, record.ownerID, record.envFallback)
    return {
      ...toVersionSummary(record),
      spec,
      tools: snapshots.map((snapshot) => ({
        toolName: snapshot.toolName,
        definition: redactData(snapshot.definition, record.spec, record.ownerID, record.envFallback),
        hash: snapshot.hash,
      })),
      tests: toolboxTests
        .filter(
          (test) =>
            test.toolboxID === record.id &&
            versionsOf(record.id).some((entry) => entry.version === test.version && entry.hash === record.hash),
        )
        .map((test) => redactData(test, record.spec, record.ownerID, record.envFallback))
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

  /**
   * Environment plaintexts plus the credentials referenced by `spec` itself, resolved for that owner and effective
   * environment fallback. Never includes unreferenced owner secrets or another user's secrets.
   */
  function knownSecrets(spec?: Toolbox.Spec, ownerID: string | null = null, envFallback = true): string[] {
    const fallback = effectiveEnvFallback(ownerID, envFallback)
    const values = new Set(redactionValues())
    for (const source of spec?.sources ?? []) {
      if (source.type === "native") continue
      for (const credential of source.credentials) {
        if (!secrets.has(ownerID, credential.secret, fallback)) continue
        try {
          values.add(secrets.resolve(ownerID, credential.secret, fallback))
        } catch {
          // An unresolved reference stays a name only; nothing to redact.
        }
      }
    }
    return [...values].filter((value) => value.length > 0).toSorted((a, b) => b.length - a.length)
  }

  function secretValuesForPins(pins?: Toolbox.ToolPin[]): string[] {
    const values = new Set(redactionValues())
    for (const pin of pins ?? []) {
      if (!pin.toolboxID || pin.toolboxVersion === undefined) continue
      const version = versionsOf(pin.toolboxID).find(
        (entry) => entry.version === pin.toolboxVersion && entry.status === "published",
      )
      if (!version) continue
      for (const value of knownSecrets(version.spec, version.ownerID, version.envFallback)) values.add(value)
    }
    return [...values].filter((value) => value.length > 0).toSorted((a, b) => b.length - a.length)
  }

  async function runSecretValues(runID: string): Promise<string[]> {
    const cached = runSecrets.get(runID)
    if (cached) return cached
    const run = await options.runs.get(runID)
    const values = secretValuesForPins(run?.pins)
    runSecrets.set(runID, values)
    return values
  }

  function redactData<T>(value: T, spec?: Toolbox.Spec, ownerID: string | null = null, envFallback = true): T {
    const values = knownSecrets(spec, ownerID, envFallback)
    return values.length ? (redactValue(value, values) as T) : value
  }

  function redactSpec(spec: Toolbox.Spec, ownerID: string | null = null, envFallback = true): Toolbox.Spec {
    return redactData(spec, spec, ownerID, envFallback)
  }

  function redactedMcpTool(tool: Tool.Info, values: readonly string[] = redactionValues()): Tool.Info {
    if (!values.length) return tool
    const next: Tool.Info = {
      ...tool,
      name: redactText(tool.name, values),
      description: redactText(tool.description, values),
      parameters: redactValue(tool.parameters, values) as Record<string, unknown>,
    }
    if (tool.remoteName !== undefined) next.remoteName = redactText(tool.remoteName, values)
    if (tool.outputSchema !== undefined)
      next.outputSchema = redactValue(tool.outputSchema, values) as Record<string, unknown>
    if (tool.annotations !== undefined)
      next.annotations = redactValue(tool.annotations, values) as Record<string, unknown>
    if (tool.resources !== undefined) {
      const resources = tool.resources
      next.resources = (input) => (resources(input) ?? []).map((resource) => redactText(resource, values))
    }
    if (tool.rebindRemote !== undefined) {
      const rebind = tool.rebindRemote
      next.rebindRemote = (remoteName: string) => redactedMcpTool(rebind(redactText(remoteName, values)), values)
    }
    return next
  }

  function scrubMcpRecord(record: ToolboxStore.McpDefinitionRecord): {
    record: ToolboxStore.McpDefinitionRecord
    changed: boolean
  } {
    const values = redactionValues()
    const scrubbed = values.length ? (redactValue(record, values) as ToolboxStore.McpDefinitionRecord) : record
    const baselineHash = Hash.sha256(scrubbed.baseline)
    const currentHash = Hash.sha256(scrubbed.current)
    let state = scrubbed.state
    let changedAt = scrubbed.changedAt
    if (state !== "pending") {
      if (baselineHash === currentHash) {
        state = "approved"
        changedAt = null
      } else if (state === "approved") state = "changed"
    }
    const next: ToolboxStore.McpDefinitionRecord = { ...scrubbed, baselineHash, currentHash, state, changedAt }
    return { record: next, changed: JSON.stringify(next) !== JSON.stringify(record) }
  }

  async function scrubMcpDefinitions() {
    for (const record of [...mcpDefinitions.values()]) {
      const { record: next, changed } = scrubMcpRecord(record)
      if (!changed) continue
      const oldKey = mcpKey(record.serverID, record.toolName)
      const nextKey = mcpKey(next.serverID, next.toolName)
      await toolboxStore.saveMcpDefinition(next)
      if (nextKey !== oldKey) {
        mcpDefinitions.delete(oldKey)
        await toolboxStore.removeMcpDefinition(record.serverID, record.toolName)
      }
      mcpDefinitions.set(nextKey, next)
    }
  }

  function scrubbedMcpRecord(record: ToolboxStore.McpDefinitionRecord) {
    return scrubMcpRecord(record).record
  }

  function urlOrigin(value: string): string | null {
    try {
      return new URL(value).origin
    } catch {
      return null
    }
  }

  function resolveSecretValue(name: string, ownerID: string | null, envFallback: boolean) {
    try {
      return secrets.resolve(ownerID, name, effectiveEnvFallback(ownerID, envFallback))
    } catch (cause) {
      throw new Tool.Error(message(cause))
    }
  }

  interface CompileContext {
    toolboxID?: string
    toolboxVersion?: number
    ownerID?: string | null
    envFallback?: boolean
  }

  function compileTools(spec: Toolbox.Spec, context: CompileContext = {}): Tool.Info[] {
    const ownerID = context.ownerID ?? null
    const envFallback = context.envFallback ?? true
    const safe = redactSpec(spec, ownerID, envFallback)
    const source = safe.sources[0]
    if (!source) throw new Error("Toolbox has no source")
    if (source.type === "native")
      return Native.tools({
        ...options.native,
        memory: memoryStore,
        ...(context.toolboxID === undefined ? {} : { toolboxID: context.toolboxID }),
        ...(context.toolboxVersion === undefined ? {} : { toolboxVersion: context.toolboxVersion }),
        source,
        category: safe.category,
      })
    const apiSource: Toolbox.ApiSource = source.type === "openapi" ? { ...source, type: "api" } : source
    const tools = HttpOperation.tools({
      ...(context.toolboxID === undefined ? {} : { toolboxID: context.toolboxID }),
      ...(context.toolboxVersion === undefined ? {} : { toolboxVersion: context.toolboxVersion }),
      prefix: safe.prefix,
      source: apiSource,
      category: safe.category,
      resolveSecret: (name) => resolveSecretValue(name, ownerID, envFallback),
      approvedInternalHosts: approvedInternalHosts(),
      knownSecrets: knownSecrets(spec, ownerID, envFallback),
    })
    const operations = new Map<string, Toolbox.HttpOperation>(
      source.operations.map((operation) => [`${safe.prefix}_${operation.name}`, operation]),
    )
    return tools.map((tool) => {
      const operation = operations.get(tool.name)
      if (!operation) return tool
      const annotated: Tool.Info = {
        ...tool,
        annotations: annotationsFor(operation),
        ...(operation.output?.schema === undefined ? {} : { outputSchema: operation.output.schema }),
      }
      return tool.pin ? { ...annotated, pin: { ...tool.pin, definitionHash: Tool.hash(annotated) } } : annotated
    })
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

  function validateSpec(spec: Toolbox.Spec, ownerID: string | null = null, envFallback = true): Toolbox.FieldError[] {
    const source = spec.sources[0]
    const apiSpec = source?.type === "openapi" ? { ...spec, sources: [apiSourceOf(source)] } : spec
    const errors = source?.type === "native" ? Native.validateSpec(spec) : HttpOperation.validateSpec(apiSpec)
    if (errors.length) return errors
    try {
      compileTools(spec, { ownerID, envFallback })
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

  async function saveToolbox(
    input: Toolbox.Input | Toolbox.UpdateInput,
    previous: ToolboxStore.HeadRecord | undefined,
    actor: Auth.Actor,
  ): Promise<SavedToolbox> {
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
    const spec = redactSpec(compiled.spec, ownerID, envFallback)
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
    errors.push(...validateSpec(spec, ownerID, envFallback))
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
    await scrubMcpDefinitions()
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
    const errors = validateSpec(draft.spec, head.ownerID, head.envFallback)
    const tools = errors.length
      ? []
      : snapshotsOf(draft.spec, head.id, draft.version, head.ownerID, head.envFallback).map((snapshot) => ({
          toolName: snapshot.toolName,
          definition: snapshot.definition,
          hash: snapshot.hash,
        }))
    return { ok: errors.length === 0, errors, tools }
  }

  async function testToolbox(
    head: ToolboxStore.HeadRecord,
    rawInput: Toolbox.TestInput,
    actor: Auth.Actor,
  ): Promise<Toolbox.TestResult | { errors: Toolbox.FieldError[] }> {
    const input = Toolbox.TestInput.parse(rawInput)
    const draft = draftOf(head)
    const ownerID = head.ownerID
    const envFallback = head.envFallback
    const values = knownSecrets(draft?.spec, ownerID, envFallback)
    const safe = draft ? redactSpec(draft.spec, ownerID, envFallback) : undefined
    const source = safe?.sources[0]
    const baseRequest: Toolbox.TestRequest = {
      method: "GET",
      url: redactText(source?.type === "api" ? source.baseUrl : "", values),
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
        { prefix: safe!.prefix, source, operation, knownSecrets: values },
        input.arguments,
      )
    } catch (cause) {
      const result: Toolbox.TestResult = {
        passed: false,
        confirmationRequired: false,
        operation: input.operation,
        request: { ...baseRequest, method: operation.method },
        error: redactText(message(cause), values),
      }
      await recordTest(head, draft.version, input, result)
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
    const tool = HttpOperation.create({
      toolboxID: head.id,
      toolboxVersion: draft.version,
      prefix: safe!.prefix,
      source,
      operation,
      category: safe!.category,
      resolveSecret: (name) => resolveSecretValue(name, ownerID, envFallback),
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
    await recordTest(head, draft.version, input, result)
    return result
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
  ) {
    const values = knownSecrets(draftOf(head)?.spec, head.ownerID, head.envFallback)
    const record: Toolbox.TestRecord = {
      id: Id.create("toolboxTest") as Toolbox.TestRecord["id"],
      toolboxID: head.id as Toolbox.TestRecord["toolboxID"],
      version,
      operation: input.operation,
      input: redactValue(input.arguments, values) as Record<string, unknown>,
      result: redactValue(result, values) as Toolbox.TestResult,
      passed: result.passed,
      createdAt: new Date().toISOString(),
    }
    await toolboxStore.addTest(record)
    toolboxTests.push(record)
  }

  function expectedConflict(
    head: ToolboxStore.HeadRecord,
    input: { expectedDraftVersion?: number; expectedPublishedVersion?: number | null },
  ): SavedToolbox | undefined {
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
    const errors = validateSpec(target.spec, head.ownerID, head.envFallback)
    if (errors.length) return { errors }
    const now = new Date().toISOString()
    const versionNumber = Math.max(0, ...versionsOf(head.id).map((entry) => entry.version)) + 1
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
    refresh()
    return { detail: detailOf(updated) }
  }

  async function publishToolbox(head: ToolboxStore.HeadRecord, input: Toolbox.PublishInput): Promise<SavedToolbox> {
    const stale = expectedConflict(head, input)
    if (stale) return stale
    const draft = draftOf(head)
    if (!draft) return { errors: [{ path: ["id"], message: "The toolbox has no draft" }] }
    return publishVersion(head, draft, input.note ?? null, null, undefined, { requestedBump: input.bump })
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

  async function syncToolbox(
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
    const beforeSpec = redactSpec(draft.spec, head.ownerID, head.envFallback)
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
    const values = knownSecrets(draft.spec, head.ownerID, head.envFallback)
    const review = ToolboxReview.Record.parse({
      id: Id.create("toolboxReview"),
      toolboxID: head.id,
      version: draft.version,
      hash: draft.hash,
      submitterID: actor.id,
      submitterName: actor.name,
      state: "pending",
      note: parsed.data.note === undefined ? null : redactText(parsed.data.note, values),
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
    const values = knownSecrets(draft?.spec, head.ownerID, head.envFallback)
    const now = new Date().toISOString()
    const updated = ToolboxReview.Record.parse({
      ...review,
      state: "rejected",
      decisionNote: parsed.data.note === undefined ? null : redactText(parsed.data.note, values),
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
    const specErrors = validateSpec(draft.spec, head.ownerID, head.envFallback)
    if (specErrors.length) return { errors: specErrors }
    const missing = missingSecretErrors(draft.spec, head)
    if (missing.length) return { errors: missing }
    const values = knownSecrets(draft.spec, head.ownerID, head.envFallback)
    const decisionNote = parsed.data.note === undefined ? null : redactText(parsed.data.note, values)
    return publishVersion(head, draft, decisionNote, null, { review, actor, decisionNote })
  }

  function missingSecretErrors(spec: Toolbox.Spec, head: ToolboxStore.HeadRecord): Toolbox.FieldError[] {
    const envFallback = effectiveEnvFallback(head.ownerID, head.envFallback)
    const missingSecrets: Toolbox.FieldError[] = []
    spec.sources.forEach((source, sourceIndex) => {
      if (source.type === "native") return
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
    const spec = redactSpec(base.spec, head.ownerID, head.envFallback)
    const values = knownSecrets(spec, head.ownerID, head.envFallback)
    const now = new Date().toISOString()
    const change: ToolboxStore.ChangeRequestRecord = {
      id: Id.create("changeRequest"),
      toolboxID: head.id,
      baseVersion: base.version,
      revision: 1,
      state: "open",
      title: redactText(parsed.data.title ?? "", values),
      description: redactText(parsed.data.description ?? "", values),
      spec,
      hash: Hash.sha256(spec),
      authorID: actor.id,
      authorName: actor.name,
      createdAt: now,
      updatedAt: now,
    }
    const saved = await persistChange(change)
    if (!saved) return { errors: [{ path: ["id"], message: "The change request could not be saved; retry." }] }
    return { change: toChangeRequest(saved) }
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
    const stale = expectedChangeConflict(change, parsed.data.expectedRevision)
    if (stale) return stale
    if (change.state === "approved" || change.state === "superseded")
      return { errors: [{ path: ["state"], message: `Change request is already ${change.state}` }] }
    const parsedSpec = Toolbox.Spec.safeParse({
      ...parsed.data,
      description: parsed.data.description ?? change.spec.description,
    })
    if (!parsedSpec.success) return { errors: zodErrors(parsedSpec.error.issues) }
    const spec = redactSpec(parsedSpec.data, head.ownerID, head.envFallback)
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
    errors.push(...validateSpec(spec, head.ownerID, head.envFallback))
    if (errors.length) return { errors }
    const values = knownSecrets(spec, head.ownerID, head.envFallback)
    const now = new Date().toISOString()
    const next: ToolboxStore.ChangeRequestRecord = {
      id: change.id,
      toolboxID: change.toolboxID,
      baseVersion: change.baseVersion,
      revision: change.revision + 1,
      state: change.state === "rejected" ? "open" : change.state,
      title: parsed.data.title === undefined ? change.title : redactText(parsed.data.title, values),
      description:
        parsed.data.description === undefined ? change.description : redactText(parsed.data.description, values),
      spec,
      hash: Hash.sha256(spec),
      authorID: change.authorID,
      authorName: change.authorName,
      createdAt: change.createdAt,
      updatedAt: now,
    }
    const saved = await persistChange(next, change.revision)
    if (!saved) return changeConflictAfterReload(head.id, changeID, change.revision)
    return { change: toChangeRequest(saved) }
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
    const stale = expectedChangeConflict(change, parsed.data.expectedRevision)
    if (stale) return stale
    if (change.state === "approved" || change.state === "superseded")
      return { errors: [{ path: ["state"], message: `Change request is already ${change.state}` }] }
    const now = new Date().toISOString()
    await supersedeChangePendingReviews(head.id, change.id, now)
    const values = knownSecrets(change.spec, head.ownerID, head.envFallback)
    const review = ToolboxReview.Record.parse({
      id: Id.create("toolboxReview"),
      toolboxID: head.id,
      version: change.baseVersion,
      hash: change.hash,
      submitterID: actor.id,
      submitterName: actor.name,
      state: "pending",
      note: parsed.data.note === undefined ? null : redactText(parsed.data.note, values),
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
    if (!saved) return changeConflictAfterReload(head.id, changeID, change.revision)
    await toolboxStore.saveReview(review)
    rememberReview(review)
    return { change: toChangeRequest(saved) }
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
    const stale = expectedChangeConflict(change, parsed.data.expectedRevision)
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
    const specErrors = validateSpec(change.spec, head.ownerID, head.envFallback)
    if (specErrors.length) return { errors: specErrors }
    const missing = missingSecretErrors(change.spec, head)
    if (missing.length) return { errors: missing }
    const values = knownSecrets(change.spec, head.ownerID, head.envFallback)
    const decisionNote = parsed.data.note === undefined ? null : redactText(parsed.data.note, values)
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
        ? { conflict: { fields: result.conflict.fields, current: toChangeRequest(latest) } }
        : { errors: [{ path: ["conflicts"], message: "The toolbox changed while publishing; reload and retry." }] }
    }
    const now = new Date().toISOString()
    const next: ToolboxStore.ChangeRequestRecord = { ...change, state: "approved", updatedAt: now }
    const saved = await persistChange(next, change.revision)
    if (!saved) return changeConflictAfterReload(head.id, changeID, change.revision)
    return { change: toChangeRequest(saved) }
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
    const stale = expectedChangeConflict(change, parsed.data.expectedRevision)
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
    const values = knownSecrets(change.spec, head.ownerID, head.envFallback)
    const now = new Date().toISOString()
    const updated = ToolboxReview.Record.parse({
      ...review,
      state: "rejected",
      decisionNote: parsed.data.note === undefined ? null : redactText(parsed.data.note, values),
      reviewerID: actor.id,
      reviewerName: actor.name,
      decidedAt: now,
    })
    await toolboxStore.saveReview(updated)
    rememberReview(updated)
    const next: ToolboxStore.ChangeRequestRecord = { ...change, state: "rejected", updatedAt: now }
    const saved = await persistChange(next, change.revision)
    if (!saved) return changeConflictAfterReload(head.id, changeID, change.revision)
    return { change: toChangeRequest(saved) }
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
    const stale = expectedChangeConflict(change, parsed.data.expectedRevision)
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
    if (base.version === latest.version) return { change: toChangeRequest(change) }
    const merged = ToolboxChanges.merge(base.spec, change.spec, latest.spec)
    const spec = redactSpec(merged.spec, head.ownerID, head.envFallback)
    const hash = Hash.sha256(spec)
    const conflicts = merged.conflicts
    const conflictsChanged = JSON.stringify(change.conflicts ?? []) !== JSON.stringify(conflicts)
    if (change.baseVersion === latest.version && change.hash === hash && !conflictsChanged)
      return { change: toChangeRequest(change) }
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
    if (!saved) return changeConflictAfterReload(head.id, changeID, change.revision)
    return { change: toChangeRequest(saved) }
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
  ): { name: string; tools: Tool.Info[]; operations: Record<string, string> } | { error: string } {
    const head = toolboxHeads.get(id)
    if (!head || head.deletedAt) return { error: `Unknown toolbox '${id}'` }
    if (!head.enabled) return { error: `Toolbox '${head.name}' is disabled` }
    const record = versionsOf(id).find((entry) => entry.version === version && entry.status === "published")
    if (!record) return { error: `Toolbox '${head.name}' has no published version ${version}` }
    const source = record.spec.sources[0]
    if (!source) return { error: `Toolbox '${head.name}' has no source` }
    try {
      const safe = redactSpec(record.spec, record.ownerID, record.envFallback)
      const tools = compileTools(record.spec, {
        toolboxID: id,
        toolboxVersion: version,
        ownerID: record.ownerID,
        envFallback: record.envFallback,
      })
      const operations = Object.fromEntries(
        tools.map((tool) => {
          const first = safe.sources[0]
          if (first?.type === "native") return [tool.name, tool.name]
          const operation = first?.operations.find((entry) => `${safe.prefix}_${entry.name}` === tool.name)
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

  async function recoverAgent(info: { agentID: string; pins?: Toolbox.ToolPin[]; parts?: Run.PartPin[] }) {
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
      const operationName = version ? operationNameForPin(version.spec, pin.toolName) : undefined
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
        },
      ]
    })
    for (const [toolboxID, pinned] of pinnedByToolbox) {
      if (!seen.has(toolboxID)) tools.push({ toolbox: toolboxID, version: pinned.version, tools: pinned.operations })
    }
    const result = compile({ ...spec, tools }, undefined, overrides)
    return "errors" in result ? { errors: result.errors } : result.agent
  }

  /** Loads the agent, prompt, skill and ceiling policy versions a run pinned, refusing mismatched content. */
  async function resolvePartPins(info: { agentID: string; parts?: Run.PartPin[] }): Promise<
    | {
        spec: AgentSpecContract.Info
        items: Map<string, Registry.Item>
        versions: Map<string, number>
        agentVersion?: number
        ceiling?: Registry.Item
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
    const ceilingPin = pins.find((pin) => pin.kind === "policy" && !spec.policies.includes(pin.id))
    const ceiling = ceilingPin ? pinnedItems.get(ceilingPin.id) : undefined
    return {
      spec,
      items: pinnedItems,
      versions,
      ...(agentVersion === undefined ? {} : { agentVersion }),
      ...(ceiling === undefined ? {} : { ceiling }),
    }
  }

  /** Rebuilds a registry item from its published version snapshot. */
  function pinnedItem(
    pin: Run.PartPin,
    snapshot: Record<string, unknown>,
    live: Registry.Item | undefined,
  ): Registry.Item | undefined {
    const base = {
      id: pin.id,
      name: live?.name ?? pin.id,
      category: live?.category ?? Registry.DEFAULT_CATEGORY,
      description: live?.description ?? "",
      createdAt: live?.createdAt ?? "1970-01-01T00:00:00.000Z",
      updatedAt: live?.updatedAt ?? "1970-01-01T00:00:00.000Z",
    }
    const spec =
      pin.kind === "skill"
        ? { body: typeof snapshot.body === "string" ? snapshot.body : "", files: snapshot.files ?? [] }
        : snapshot
    const description =
      pin.kind === "skill" && typeof snapshot.description === "string" ? snapshot.description : base.description
    const parsed = Registry.Item.safeParse({ ...base, description, kind: pin.kind, spec })
    return parsed.success ? parsed.data : undefined
  }

  /** Matches a pinned tool name to the toolbox operation or native tool it selects. */
  function operationNameForPin(spec: Toolbox.Spec, toolName: string): string | undefined {
    const source = spec.sources[0]
    if (!source) return undefined
    if (source.type === "native") return source.tools.some((entry) => entry === toolName) ? toolName : undefined
    return source.operations.find((entry) => `${spec.prefix}_${entry.name}` === toolName)?.name
  }

  function buildCatalogTools(): Catalog.Tool[] {
    const ruleset = ceiling().policy
    const tools: Catalog.Tool[] = []
    for (const head of toolboxHeads.values()) {
      if (head.deletedAt || !head.enabled) continue
      const published = publishedOf(head)
      if (!published) continue
      const source = redactSpec(published.spec, published.ownerID, published.envFallback).sources[0]
      if (!source) continue
      for (const tool of compileTools(published.spec, {
        toolboxID: head.id,
        toolboxVersion: published.version,
        ownerID: published.ownerID,
        envFallback: published.envFallback,
      })) {
        const risk = tool.risk ?? (tool.readOnly ? "read" : "write")
        const resource = source.type === "native" ? tool.name : new URL(source.baseUrl).hostname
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
          review: {
            state: "approved",
            baselineHash: pin.definitionHash,
            currentHash: pin.definitionHash,
            reviewedAt: null,
          },
          permission: {
            default: risk === "read" ? "allow" : "ask",
            patterns: permissionPatterns(ruleset, tool.name, resource),
          },
        }
        tools.push(entry)
      }
    }
    for (const item of mcpItems()) {
      const connection = mcp.get(item.id)
      if (!connection || "error" in connection) continue
      for (const raw of connection.tools) {
        const tool = redactedMcpTool(raw)
        const found = mcpDefinitions.get(mcpKey(item.id, tool.name))
        if (!found) continue
        const record = scrubbedMcpRecord(found)
        if (record.state === "pending") continue
        const hash = Tool.hash(tool)
        const risk = tool.risk ?? (tool.readOnly ? "read" : "write")
        const remoteName = tool.remoteName ?? tool.name
        tools.push({
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
          strict: tool.strict ?? false,
          source: { type: "mcp", mcpID: item.id, mcpName: item.name, prefix: item.spec.prefix, remoteName },
          version: null,
          risk,
          category: item.category,
          pin: { sourceID: item.id, toolName: tool.name, definitionHash: hash },
          review: {
            state: record.state,
            baselineHash: record.baselineHash,
            currentHash: record.currentHash,
            reviewedAt: record.reviewedAt,
          },
          permission: {
            default: risk === "read" ? "allow" : "ask",
            patterns: permissionPatterns(ruleset, tool.name, remoteName),
          },
        })
      }
    }
    return tools.toSorted((a, b) => a.name.localeCompare(b.name))
  }

  async function recordMcpDiscovery(item: Registry.Of<"mcp">, rawTools: Tool.Info[], options: { initial: boolean }) {
    const now = new Date().toISOString()
    const values = redactionValues()
    const tools = rawTools.map((tool) => redactedMcpTool(tool, values))
    const counts = new Map<string, number>()
    for (const tool of tools) counts.set(tool.name, (counts.get(tool.name) ?? 0) + 1)
    for (const tool of tools) {
      const current = JSON.parse(JSON.stringify(Tool.definition(tool))) as Toolbox.Definition
      const currentHash = Tool.hash(tool)
      const key = mcpKey(item.id, tool.name)
      const existing = mcpDefinitions.get(key)
      const remoteName = tool.remoteName ?? existing?.remoteName ?? tool.name
      const collision = (counts.get(tool.name) ?? 0) > 1
      const next: ToolboxStore.McpDefinitionRecord = !existing
        ? {
            serverID: item.id,
            serverName: item.name,
            toolName: tool.name,
            remoteName,
            baseline: current,
            current,
            baselineHash: currentHash,
            currentHash,
            state: options.initial && !collision ? "approved" : "pending",
            changedAt: null,
            reviewedAt: null,
            note: null,
          }
        : existing.state === "pending" || collision
          ? {
              ...existing,
              serverName: item.name,
              remoteName,
              current,
              currentHash,
              state: "pending",
              changedAt: existing.currentHash === currentHash ? existing.changedAt : now,
            }
          : existing.baselineHash === currentHash
            ? {
                ...existing,
                serverName: item.name,
                remoteName,
                current,
                currentHash,
                state: "approved",
                changedAt: null,
              }
            : {
                ...existing,
                serverName: item.name,
                remoteName,
                current,
                currentHash,
                state: "changed",
                changedAt:
                  existing.state === "changed" && existing.currentHash === currentHash ? existing.changedAt : now,
              }
      if (
        existing &&
        existing.serverName === next.serverName &&
        existing.remoteName === next.remoteName &&
        existing.currentHash === next.currentHash &&
        existing.baselineHash === next.baselineHash &&
        existing.state === next.state &&
        existing.changedAt === next.changedAt
      )
        continue
      mcpDefinitions.set(key, next)
      await toolboxStore.saveMcpDefinition(next)
    }
  }

  /** Changed definitions keep compiling against their approved baseline; pending definitions stay unavailable until review. */
  function mcpForCompile(id: string): { tools: Tool.Info[] } | { error: string } {
    const connection = mcp.get(id)
    if ("error" in connection) return connection
    const tools: Tool.Info[] = []
    for (const raw of connection.tools) {
      const live = redactedMcpTool(raw)
      const found = mcpDefinitions.get(mcpKey(id, live.name))
      if (!found) continue
      const record = scrubbedMcpRecord(found)
      if (record.state === "pending") continue
      if (record.state === "approved") {
        tools.push(live)
        continue
      }
      const baseline = record.baseline
      const targetRemote = baseline.remoteName
      const rebound =
        targetRemote !== undefined && live.remoteName !== targetRemote ? live.rebindRemote?.(targetRemote) : undefined
      if (targetRemote !== undefined && live.remoteName !== targetRemote && !rebound) continue
      const baselineRead = baseline.annotations?.readOnlyHint === true
      const copy: Tool.Info = {
        ...(rebound ?? live),
        name: baseline.name,
        description: baseline.description,
        parameters: baseline.parameters,
        strict: baseline.strict,
        readOnly: baselineRead,
        effect: baselineRead ? "read" : "unsafe",
      }
      copy.resources = () => [baseline.remoteName ?? live.remoteName ?? live.name]
      if (baseline.outputSchema === undefined) delete copy.outputSchema
      else copy.outputSchema = baseline.outputSchema
      if (baseline.annotations === undefined) delete copy.annotations
      else copy.annotations = baseline.annotations
      if (baseline.remoteName === undefined) delete copy.remoteName
      else copy.remoteName = baseline.remoteName
      tools.push(copy)
    }
    return { ...connection, tools }
  }

  function mcpSelectionReviewErrors(spec: AgentSpecContract.Info): FieldError[] {
    const errors: FieldError[] = []
    spec.tools.forEach((ref, index) => {
      if (!("mcp" in ref)) return
      const item = items.get(ref.mcp)
      if (item?.kind !== "mcp") return
      const connection = mcp.get(ref.mcp)
      if (!connection || "error" in connection) return
      const tools = connection.tools.map((tool) => redactedMcpTool(tool))
      const wanted = ref.tools?.map((name) => `${item.spec.prefix}_${name}`)
      const selected = wanted ? tools.filter((tool) => wanted.includes(tool.name)) : tools
      for (const tool of selected) {
        const found = mcpDefinitions.get(mcpKey(ref.mcp, tool.name))
        const state = found ? scrubbedMcpRecord(found).state : "pending"
        if (state === "approved") continue
        errors.push({
          path: ["tools", index, "mcp"],
          message:
            state === "changed"
              ? `MCP tool '${tool.name}' changed and needs operator review before selection`
              : `MCP tool '${tool.name}' needs operator review before selection`,
        })
      }
    })
    return errors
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

  /** Recompiles everything: a rename or an item edit changes what agents see. */
  function refresh() {
    compiled.clear()
    broken.clear()
    specs.forEach((spec) => {
      const result = compile(spec)
      if ("errors" in result) return void broken.set(spec.id, result.errors)
      compiled.set(spec.id, result)
    })
  }

  /** Stores a changed item and recompiles, as a save does, without the checks an edit by a person needs. */
  async function replaceItem(
    item: Registry.Item,
    actor?: Auth.Actor,
  ): Promise<{ ok: true } | { ok: false; conflict: Conflict<Registry.Item> }> {
    const updated = { ...item, updatedAt: new Date().toISOString() }
    const saved = await persistItem(updated, items.get(updated.id), { author: actor?.id ?? "system" })
    return saved.ok ? { ok: true } : { ok: false, conflict: saved.conflict }
  }

  /**
   * Stores an item and publishes its immutable version through one path for body saves and file uploads/removals when
   * the content hash differs from the latest one. MCP servers are never versioned. A publish conflict leaves the
   * cached item at the store's latest state.
   */
  async function persistItem(
    item: Registry.Item,
    previous: Registry.Item | undefined,
    meta: { changelog?: string; author?: string } = {},
  ): Promise<{ ok: true; item: Registry.Item } | { ok: false; conflict: Conflict<Registry.Item> }> {
    let entry: Revision.Entry<Registry.Item>
    try {
      entry = previous
        ? await options.registry.update(item, itemRevisions.get(item.id) ?? 0)
        : await options.registry.create(item)
    } catch (cause) {
      return itemConflict(cause, item.id)
    }
    items.set(item.id, entry.value)
    itemRevisions.set(item.id, entry.revision)
    if (entry.value.kind !== "mcp") {
      const latest = (await options.registry.versions(entry.value.id)).at(-1)
      if (latest?.hash !== Hash.item(entry.value)) {
        try {
          const published = await options.registry.publish(entry.value.id, {
            author: meta.author ?? "system",
            changelog: meta.changelog ?? null,
            expectedRevision: entry.revision,
          })
          itemVersions.set(entry.value.id, published.version)
        } catch (cause) {
          return itemConflict(cause, entry.value.id)
        }
      } else if (latest) itemVersions.set(entry.value.id, latest.version)
    }
    refresh()
    return { ok: true, item: entry.value }
  }

  async function itemConflict(cause: unknown, id: string): Promise<{ ok: false; conflict: Conflict<Registry.Item> }> {
    if (!(cause instanceof Revision.ConflictError)) throw cause
    const current = cause.current as Revision.Entry<Registry.Item> | undefined
    if (current) {
      items.set(id, current.value)
      itemRevisions.set(id, current.revision)
    } else {
      items.delete(id)
      itemRevisions.delete(id)
    }
    if (current?.value.kind === "mcp") itemVersions.delete(id)
    else {
      const latest = (await options.registry.versions(id)).at(-1)
      if (latest) itemVersions.set(id, latest.version)
      else itemVersions.delete(id)
    }
    refresh()
    return {
      ok: false,
      conflict: {
        fields: conflictFields("The registry item changed in storage; reload and retry."),
        current: current?.value,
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

  function usersOf(id: string) {
    return [...specs.values()].filter(
      (spec) =>
        spec.prompts.includes(id) ||
        spec.skills.includes(id) ||
        spec.policies.includes(id) ||
        spec.tools.some((ref) => "mcp" in ref && ref.mcp === id),
    )
  }

  async function reconnectMcp(initial: (item: Registry.Of<"mcp">) => boolean) {
    await Promise.all(
      mcpItems().map(async (item) => {
        await mcp.start(item)
        const connection = mcp.get(item.id)
        if (connection && "tools" in connection)
          await recordMcpDiscovery(item, connection.tools, { initial: initial(item) })
      }),
    )
  }

  function mcpItems() {
    return [...items.values()].filter((item): item is Registry.Of<"mcp"> => item.kind === "mcp")
  }

  function serialize<T>(task: () => Promise<T>): Promise<T> {
    const next = writing.then(task)
    writing = next.catch(() => undefined)
    return next
  }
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

function message(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause)
}

function conflictFields(message: string): FieldError[] {
  return [{ path: ["revision"], message }]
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
    const names =
      source.type === "toolbox" ? [source.toolboxName, source.sourceID] : [source.mcpName, source.remoteName]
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

/**
 * Redacts live streamed deltas without leaking a secret split across chunks. It holds back at most the longest
 * secret's length minus one character and flushes the rest when the run closes.
 */
function createEphemeralRedactor(knownSecrets: (runID: string) => readonly string[]) {
  const buffers = new Map<string, { step: number; text: string }>()
  const ordered = (secrets: readonly string[]) =>
    secrets.filter((secret) => secret.length > 0).toSorted((a, b) => b.length - a.length)
  const drain = (text: string, secrets: readonly string[]) => {
    if (!secrets.length) return { output: text, rest: "" }
    const max = secrets[0]!.length
    let output = ""
    let rest = text
    while (rest.length >= max) {
      const match = secrets.find((secret) => rest.startsWith(secret))
      if (match) {
        output += "***"
        rest = rest.slice(match.length)
      } else {
        output += rest[0]
        rest = rest.slice(1)
      }
    }
    return { output, rest }
  }
  return {
    redact(runID: string, event: Event.EphemeralInput): Event.EphemeralInput | Event.EphemeralInput[] | undefined {
      if (event.type !== "text.delta") return redactValue(event, knownSecrets(runID)) as Event.EphemeralInput
      const secrets = ordered(knownSecrets(runID))
      const previous = buffers.get(runID)
      const events: Event.EphemeralInput[] = []
      if (previous && (!secrets.length || previous.step !== event.step)) {
        if (previous.text) {
          events.push({
            type: "text.delta",
            step: previous.step,
            delta: secrets.length ? redactText(previous.text, secrets) : previous.text,
          })
        }
        buffers.delete(runID)
      }
      if (!secrets.length) {
        events.push(event)
        return events.length === 1 ? events[0] : events
      }
      const state = buffers.get(runID) ?? { step: event.step, text: "" }
      state.text += event.delta
      const { output, rest } = drain(state.text, secrets)
      state.text = rest
      buffers.set(runID, state)
      if (output) events.push({ ...event, delta: output })
      if (!events.length) return undefined
      return events.length === 1 ? events[0] : events
    },
    flush(runID: string): Event.EphemeralInput | undefined {
      const state = buffers.get(runID)
      if (!state) return undefined
      buffers.delete(runID)
      if (!state.text) return undefined
      return { type: "text.delta", step: state.step, delta: redactText(state.text, knownSecrets(runID)) }
    },
  }
}
