export * as Builder from "./builder"

import type { Agent } from "@xone/agent/agent"
import { AgentSpec } from "@xone/agent/agent-spec"
import type { Config } from "@xone/agent/config"
import { Host } from "@xone/agent/host"
import type { Model } from "@xone/agent/model"
import { PermissionPolicy } from "@xone/agent/permission/policy"
import type { Store } from "@xone/agent/store"
import { Tool } from "@xone/agent/tool"
import type { Agent as AgentContract } from "@xone/contracts/agent"
import type { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import type { Audit } from "@xone/contracts/audit"
import type { Auth } from "@xone/contracts/auth"
import type { Catalog } from "@xone/contracts/catalog"
import type { Event } from "@xone/contracts/event"
import { Id } from "@xone/contracts/id"
import type { McpReview } from "@xone/contracts/mcp-review"
import type { OpenApi as OpenApiContract } from "@xone/contracts/openapi"
import type { Permission } from "@xone/contracts/permission"
import type { Preferences } from "@xone/contracts/preferences"
import { Provider } from "@xone/contracts/provider"
import type { Registry } from "@xone/contracts/registry"
import { Secret } from "@xone/contracts/secret"
import { Settings } from "@xone/contracts/settings"
import { Toolbox } from "@xone/contracts/toolbox"
import { ToolboxReview } from "@xone/contracts/toolbox-review"
import { HttpOperation } from "@xone/tools/http-operation"
import { Native } from "@xone/tools/native"

import { Access } from "./access"
import type { AgentStore } from "./agent-store"
import { AuditReport } from "./audit"
import { Extract } from "./extract"
import type { FileStore } from "./file-store"
import { Hash } from "./hash"
import { McpServers } from "./mcp-servers"
import type { RegistryStore } from "./registry-store"
import { ProviderStore } from "./provider-store"
import { Revision } from "./revision"
import { SecretBox } from "./secret-box"
import { SecretStore } from "./secret-store"
import { Secrets } from "./secrets"
import { ToolboxOpenApi } from "./toolbox-openapi"
import { ToolboxStore } from "./toolbox-store"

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
  /** Secret reference resolver. Defaults to the names in `env`, the app's environment. */
  secrets?: Secrets.Resolver
  /** Encrypted per-user secret storage. Defaults to memory. */
  secretStore?: SecretStore.Store
  /** Keyring for per-user secrets. Without it, writes are refused; env-backed secrets keep working. */
  secretKeyring?: SecretBox.Keyring
  /** Display name lookup for a toolbox owner; `null` for legacy ownerless toolboxes. */
  userName?: (userID: string | null) => string | null
  /** Whether a user currently holds admin rights for environment secret fallback. Defaults to true. */
  isAdminOwner?: (userID: string) => boolean
  /** How long a redacted test preview token stays valid. Defaults to five minutes. */
  confirmationTtlMs?: number
  /** In place of the model the config names, for tests. */
  model?: Model.Info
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
export type SavedReview =
  { review: ToolboxReview.Record } | { errors: Toolbox.FieldError[] } | { conflict: Toolbox.Conflict }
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
    get(id: string): (AgentSpecContract.Detail & { effective?: AgentContract.Effective }) | undefined
    /** Every stored agent, broken ones included, by name. */
    list(): AgentSpecContract.Detail[]
    create(input: AgentSpecContract.Input): Promise<Saved>
    /** Undefined when there is no such agent. */
    update(id: string, input: AgentSpecContract.Input): Promise<Saved | undefined>
    remove(id: string): Promise<Removed>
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
  /** Parts agents reuse: policies, skills, MCP servers and prompt blocks. */
  registry: {
    list(query?: Registry.ListQuery): Registry.Summary[]
    get(id: string): Registry.Item | undefined
    create(input: Registry.Input): Promise<SavedItem>
    /** Undefined when there is no such item. */
    update(id: string, input: Registry.Input): Promise<SavedItem | undefined>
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
    ): Promise<
      { file: Registry.SkillFile } | { errors: FieldError[] } | { conflict: Conflict<Registry.Item> } | undefined
    >
    /** The original file. Undefined when the skill or file does not exist. */
    download(id: string, fileID: string): Promise<{ file: Registry.SkillFile; blob: Blob } | undefined>
    /** The text the model reads. Undefined when the skill or file does not exist. */
    fileText(id: string, fileID: string): Promise<string | undefined>
    /** False when the skill or file does not exist. */
    removeFile(id: string, fileID: string): Promise<boolean | { conflict: Conflict<Registry.Item> }>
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
    list(): Toolbox.Summary[]
    get(id: string): Toolbox.Detail | undefined
    create(input: Toolbox.Input, actor: Auth.Actor): Promise<SavedToolbox>
    update(id: string, input: Toolbox.UpdateInput, actor: Auth.Actor): Promise<SavedToolbox | undefined>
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
    versions(id: string): Toolbox.VersionSummary[] | undefined
    version(id: string, version: number): Toolbox.VersionDetail | undefined
    reviews(id: string): ToolboxReview.Record[] | undefined
    rollback(id: string, input: Toolbox.RollbackInput, actor: Auth.Actor): Promise<SavedToolbox | undefined>
    import(id: string, input: OpenApiContract.Input, actor: Auth.Actor): Promise<SavedImport | undefined>
    /** Re-reads an MCP source into a new draft and returns the tool-definition diff against the published version. */
    sync(id: string, sourceID: string, actor: Auth.Actor): Promise<SyncedToolbox | undefined>
    sync(id: string, input: ToolboxSyncInput, actor: Auth.Actor): Promise<SyncedToolbox | undefined>
    sync(id: string, sourceID: string, input: ToolboxSyncInput, actor: Auth.Actor): Promise<SyncedToolbox | undefined>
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
  }
  /** Admin audit export of toolbox calls from stored runs. */
  auditToolboxCalls(query?: Audit.Query): Promise<Audit.Export>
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
  const agentEntries = await options.agents.entries()
  const specs = new Map(agentEntries.map((entry) => [entry.value.id, entry.value]))
  const specRevisions = new Map(agentEntries.map((entry) => [entry.value.id, entry.revision]))
  const itemEntries = await options.registry.entries()
  const items = new Map(itemEntries.map((entry) => [entry.value.id, entry.value]))
  const itemRevisions = new Map(itemEntries.map((entry) => [entry.value.id, entry.revision]))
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
  const toolboxVersions = new Map<string, ToolboxStore.VersionRecord[]>()
  const toolboxSnapshots = new Map<string, ToolboxStore.SnapshotRecord[]>()
  const toolboxTests = [...toolboxState.tests]
  const toolboxReviews = new Map<string, ToolboxReview.Record[]>()
  for (const review of toolboxState.reviews ?? []) {
    const list = toolboxReviews.get(review.toolboxID) ?? []
    list.push(review)
    toolboxReviews.set(review.toolboxID, list)
  }
  const mcpDefinitions = new Map<string, ToolboxStore.McpDefinitionRecord>()
  const mcpKey = (serverID: string, toolName: string) => `${serverID}:${toolName}`
  for (const record of toolboxState.mcpDefinitions ?? [])
    mcpDefinitions.set(mcpKey(record.serverID, record.toolName), record)
  const confirmationTtlMs = options.confirmationTtlMs ?? 5 * 60_000
  const confirmations = new Map<string, { binding: string; expiresAt: number }>()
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
      .flatMap((source) => (source.type === "api" ? source.credentials.map((credential) => credential.secret) : [])),
  ]
  const secretStore = options.secretStore ?? SecretStore.memory()
  const secretBox = options.secretKeyring ? await SecretBox.create(options.secretKeyring) : undefined
  const providerStore = options.providers ?? ProviderStore.memory()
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
  await reconnectToolboxMcp()
  const compiled = new Map<string, Exclude<ReturnType<typeof compile>, { errors: FieldError[] }>>()
  const broken = new Map<string, FieldError[]>()
  // Writes run one at a time, so a name check and its insert cannot interleave with another's.
  let writing: Promise<unknown> = Promise.resolve()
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
    settings: (agent?: Agent.Info): Host.Settings => {
      const base = state.settings
      if (!agent?.provider) return base
      const record = providerRecords.get(agent.provider)
      const apiKey = providerKeys.get(agent.provider)
      const model = agent.model ?? record?.info.models[0]
      if (!record || apiKey === undefined || model === undefined) return base
      return {
        ...base,
        provider: {
          model,
          apiKey,
          ...(record.info.baseUrl ? { baseURL: record.info.baseUrl } : {}),
        },
      }
    },
    redactEphemeral: (runID, event) => ephemeral.redact(runID, event),
    flushEphemeral: (runID) => ephemeral.flush(runID),
  })

  return {
    ...host,
    agents: {
      get(id) {
        const spec = specs.get(id)
        if (!spec) return undefined
        const result = compiled.get(id)
        if (!result) return { spec, errors: broken.get(id) ?? [] }
        const { agent, sources, ceilingSource } = result
        const errors = spec.subagents.flatMap((id, index) =>
          compiled.has(id)
            ? []
            : [{ path: ["subagents", index], message: `Subagent '${specs.get(id)?.name ?? id}' cannot run` }],
        )
        if (errors.length) return { spec, errors }
        const budget = agent.budget?.maxTokens
        return {
          spec,
          errors: [],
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
          .map((spec) => ({ spec, errors: broken.get(spec.id) ?? [] }))
          .toSorted((a, b) => a.spec.name.localeCompare(b.spec.name)),
      create: (input) => serialize(() => save({ ...input, id: Id.agent() })),
      update: (id, input) =>
        serialize(async () => (specs.has(id) ? save({ ...input, id }, specRevisions.get(id) ?? 0) : undefined)),
      remove: (id) =>
        serialize(async () => {
          if (!specs.has(id)) return false
          const users = [...specs.values()].filter((spec) => spec.id !== id && spec.subagents.includes(id))
          if (users.length) return inUse(["subagents"], "Used as a subagent by", users)
          await options.agents.remove(id)
          specs.delete(id)
          specRevisions.delete(id)
          refresh()
          return true
        }),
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
      create: (input) => serialize(() => saveItem(input)),
      update: (id, input) => serialize(async () => (items.has(id) ? saveItem(input, items.get(id)) : undefined)),
      remove: (id) =>
        serialize(async () => {
          const item = items.get(id)
          if (!item) return false
          if (state.ceiling === id) return { errors: [{ path: ["id"], message: "It is the policy ceiling" }] }
          const users = usersOf(id)
          if (users.length) return inUse(["id"], "Used by", users)
          await options.registry.remove(id)
          items.delete(id)
          itemRevisions.delete(id)
          if (item.kind === "mcp") {
            await mcp.close(id)
            for (const key of [...mcpDefinitions.keys()]) if (key.startsWith(`${id}:`)) mcpDefinitions.delete(key)
            await toolboxStore.removeMcpDefinitions(id)
          }
          if (item.kind === "skill")
            await options.files.remove(item.spec.files.flatMap((file) => keys(item.id, file.id)))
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
      upload: (id, upload) =>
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
          const [original, extracted] = keys(skill.id, file.id)
          await options.files.put(original!, upload.bytes, upload.contentType)
          await options.files.put(extracted!, text, "text/plain; charset=utf-8")
          const replaced = await replaceItem({ ...skill, spec: { ...skill.spec, files: [...skill.spec.files, file] } })
          if (!replaced.ok) {
            await options.files.remove(keys(skill.id, file.id))
            return { conflict: replaced.conflict }
          }
          return { file }
        }),
      async download(id, fileID) {
        const file = fileOf(id, fileID)
        const blob = file && (await options.files.get(keys(id, fileID)[0]!))
        return file && blob ? { file, blob } : undefined
      },
      async fileText(id, fileID) {
        if (!fileOf(id, fileID)) return undefined
        return (await options.files.get(keys(id, fileID)[1]!))?.text()
      },
      removeFile: (id, fileID) =>
        serialize(async () => {
          const skill = items.get(id)
          if (skill?.kind !== "skill" || !fileOf(id, fileID)) return false
          const replaced = await replaceItem({
            ...skill,
            spec: { ...skill.spec, files: skill.spec.files.filter((file) => file.id !== fileID) },
          })
          if (!replaced.ok) return { conflict: replaced.conflict }
          await options.files.remove(keys(id, fileID))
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
          if (!sameAllowEnv(previous.registry.allowEnv, entry.value.registry.allowEnv)) {
            await reconnectMcp(() => false)
            await reconnectToolboxMcp()
          }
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
      list: () =>
        [...toolboxHeads.values()]
          .filter((head) => !head.deletedAt)
          .map(summarizeToolbox)
          .toSorted((a, b) => a.name.localeCompare(b.name)),
      get: (id) => {
        const head = activeHead(id)
        return head && detailOf(head)
      },
      create: (input, actor) => serialize(() => saveToolbox(input, undefined, actor)),
      update: (id, input, actor) =>
        serialize(async () => {
          const head = activeHead(id)
          if (!head) return undefined
          Access.requireOwnerOrAdmin(head.ownerID, actor)
          return saveToolbox(input, head, actor)
        }),
      remove: (id, actor) =>
        serialize(async () => {
          const head = activeHead(id)
          if (!head) return false
          Access.requireOwnerOrAdmin(head.ownerID, actor)
          const users = [...specs.values()].filter((spec) =>
            spec.tools.some((ref) => "toolbox" in ref && ref.toolbox === id),
          )
          if (users.length) return inUse(["id"], "Used by", users)
          const now = new Date().toISOString()
          const removed = { ...head, deletedAt: now, updatedAt: now }
          await toolboxStore.remove(removed)
          toolboxHeads.set(id, removed)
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
        Access.requireOwnerOrAdmin(head.ownerID, actor)
        return testToolbox(head, input, actor)
      },
      testSource: async (id, input, actor) => {
        const head = activeHead(id)
        if (!head) return undefined
        Access.requireOwnerOrAdmin(head.ownerID, actor)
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
          return publishToolbox(head, input)
        }),
      versions: (id) => {
        const head = activeHead(id)
        return head && versionsOf(id).map(toVersionSummary)
      },
      version: (id, version) => {
        const head = activeHead(id)
        if (!head) return undefined
        const record = versionsOf(id).find((entry) => entry.version === version)
        return record && versionDetail(record)
      },
      reviews: (id) => (activeHead(id) ? summariesOfReviews(id) : undefined),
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
      import: (id, input, actor) =>
        serialize(async () => {
          const head = activeHead(id)
          if (!head) return undefined
          Access.requireOwnerOrAdmin(head.ownerID, actor)
          return importToolbox(head, input, actor)
        }),
      sync: syncToolbox,
      submit: (id, input, actor) =>
        serialize(async () => {
          const head = activeHead(id)
          if (!head) return undefined
          Access.requireOwnerOrAdmin(head.ownerID, actor)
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
    close: () => mcp.closeAll(),
  }

  async function save(spec: AgentSpecContract.Info, expectedRevision?: number): Promise<Saved> {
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
    try {
      const entry =
        expectedRevision === undefined
          ? await options.agents.create(spec)
          : await options.agents.update(spec, expectedRevision)
      specs.set(entry.value.id, entry.value)
      specRevisions.set(entry.value.id, entry.revision)
    } catch (cause) {
      if (!(cause instanceof Revision.ConflictError)) throw cause
      const current = cause.current as Revision.Entry<AgentSpecContract.Info> | undefined
      if (current) {
        specs.set(spec.id, current.value)
        specRevisions.set(spec.id, current.revision)
      } else {
        specs.delete(spec.id)
        specRevisions.delete(spec.id)
      }
      refresh()
      return {
        conflict: {
          fields: conflictFields("The agent changed in storage; reload and retry."),
          current: current?.value,
        },
      }
    }
    refresh()
    return { spec }
  }

  /**
   * Creates an item, or replaces `previous`. An MCP server must connect before it is stored. Agents using the item are
   * recompiled; one that no longer compiles reports why through `agents.get`.
   */
  async function saveItem(input: Registry.Input, previous?: Registry.Item): Promise<SavedItem> {
    const fail = (path: FieldError["path"], text: string) => ({ errors: [{ path, message: text }] })
    if (previous && previous.kind !== input.kind)
      return fail(["kind"], `Cannot change '${previous.kind}' to '${input.kind}'`)
    const others = [...items.values()].filter((item) => item.id !== previous?.id && item.kind === input.kind)
    if (others.some((item) => item.name.toLowerCase() === input.name.toLowerCase()))
      return fail(["name"], `A ${input.kind} named '${input.name}' already exists`)
    if (input.kind === "mcp") {
      if (previous?.kind === "mcp" && previous.spec.prefix !== input.spec.prefix)
        return fail(["spec", "prefix"], "The prefix cannot change: policies name its tools by it")
      if (others.some((item) => item.kind === "mcp" && item.spec.prefix === input.spec.prefix))
        return fail(["spec", "prefix"], `Another MCP server uses the prefix '${input.spec.prefix}'`)
      const [name] = McpServers.refused(input.spec.transport, state.settings.registry.allowEnv)
      if (name)
        return fail(
          ["spec", "transport", "headers"],
          `Environment variable ${name} is not allowed; enable it in settings registry.allowEnv`,
        )
    }
    const now = new Date().toISOString()
    // The input passed its schema at the boundary, and the ID is made for its kind, so this is an item.
    const item = {
      ...input,
      // Files change only through uploads, so a skill keeps the ones it has.
      ...(input.kind === "skill"
        ? { spec: { ...input.spec, files: previous?.kind === "skill" ? previous.spec.files : [] } }
        : {}),
      id: previous?.id ?? Id.create(input.kind),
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
    try {
      const entry = previous
        ? await options.registry.update(item, itemRevisions.get(item.id) ?? 0)
        : await options.registry.create(item)
      items.set(item.id, entry.value)
      itemRevisions.set(item.id, entry.revision)
    } catch (cause) {
      if (!(cause instanceof Revision.ConflictError)) throw cause
      const current = cause.current as Revision.Entry<Registry.Item> | undefined
      if (current) {
        items.set(item.id, current.value)
        itemRevisions.set(item.id, current.revision)
      } else {
        items.delete(item.id)
        itemRevisions.delete(item.id)
      }
      refresh()
      return {
        conflict: {
          fields: conflictFields("The registry item changed in storage; reload and retry."),
          current: current?.value,
        },
      }
    }
    refresh()
    return { item }
  }

  function compile(spec: AgentSpecContract.Info, candidate?: AgentSpecContract.Info) {
    const { source: ceilingSource, ...defaults } = ceiling()
    const result = AgentSpec.compile(
      spec,
      {
        agent: (id) => (candidate?.id === id ? candidate : specs.get(id)),
        item: (id) => items.get(id),
        mcp: (id) => mcpForCompile(id),
        toolbox: (id, version) => toolboxCatalog(id, version),
        readFile: async (skillID, fileID) => {
          const blob = await options.files.get(keys(skillID, fileID)[1]!)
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
    return { ...result, ceilingSource }
  }

  /**
   * The ruleset that caps every agent, and its tools that are never remembered. A registry ceiling also covers every
   * key of settings `permission`, which the engine layers under each agent: otherwise a key only settings sets would
   * decide calls the ceiling leaves to its `*`.
   */
  function ceiling(): { policy: Permission.Ruleset; noRemember: string[]; source: AgentContract.Effective["ceiling"] } {
    const chosen = state.ceiling ? items.get(state.ceiling) : undefined
    if (chosen?.kind !== "policy")
      return { policy: state.settings.permission, noRemember: [], source: { source: "server" } }
    const rules = chosen.spec.rules
    const fallback = rules["*"] ?? "ask"
    const covered = Object.fromEntries(
      Object.keys(state.settings.permission).map((key) => [key, rules[key] ?? fallback]),
    )
    return {
      policy: { ...covered, ...rules, "*": fallback },
      noRemember: chosen.spec.noRemember,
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

  function latestReviewOf(id: string): ToolboxReview.Record | null {
    return summariesOfReviews(id)[0] ?? null
  }

  function rememberReview(record: ToolboxReview.Record) {
    const list = toolboxReviews.get(record.toolboxID) ?? []
    const index = list.findIndex((entry) => entry.id === record.id)
    if (index >= 0) list[index] = record
    else list.push(record)
    toolboxReviews.set(record.toolboxID, list)
  }

  async function supersedePendingReviews(toolboxID: string, now: string) {
    for (const review of summariesOfReviews(toolboxID).filter((entry) => entry.state === "pending")) {
      const next: ToolboxReview.Record = { ...review, state: "superseded", decidedAt: now }
      await toolboxStore.saveReview(next)
      rememberReview(next)
    }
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
      publishedOperations: published ? publishedOperations(published) : [],
      ownerID: head.ownerID,
      ownerName: ownerNameOf(head.ownerID),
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
      status: record.status,
      hash: record.hash,
      note: record.note === null ? null : redactData(record.note, record.spec, record.ownerID, record.envFallback),
      revertedFrom: record.revertedFrom,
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
    return [...specs.values()]
      .flatMap((spec) =>
        spec.tools.flatMap((ref) =>
          "toolbox" in ref && ref.toolbox === id
            ? [
                {
                  agentID: spec.id,
                  agentName: spec.name,
                  version: ref.version,
                  tools: ref.tools ?? [],
                },
              ]
            : [],
        ),
      )
      .toSorted((a, b) => a.agentName.localeCompare(b.agentName) || a.version - b.version)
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
      if (source.type !== "api") continue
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

  function mcpSourceOf(spec: Toolbox.Spec) {
    const index = spec.sources.findIndex((source) => source.type === "mcp")
    const source = spec.sources[index]
    return source?.type === "mcp" ? { index, source } : undefined
  }

  function mcpSourceKey(toolboxID: string, version: number, sourceID: string) {
    return `toolbox:${toolboxID}:${version}:${sourceID}`
  }

  function mcpTargetOf(spec: Toolbox.Spec, source: Toolbox.McpSource, toolboxID: string, version: number) {
    return {
      id: mcpSourceKey(toolboxID, version, source.id),
      prefix: spec.prefix,
      transport: source.transport,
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
    const safe = redactSpec(spec, ownerID, envFallback)
    const source = safe.sources[0]
    if (!source) throw new Error("Toolbox has no source")
    if (source.type === "native")
      return Native.tools({
        ...options.native,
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
    return HttpOperation.tools({
      ...(context.toolboxID === undefined ? {} : { toolboxID: context.toolboxID }),
      ...(context.toolboxVersion === undefined ? {} : { toolboxVersion: context.toolboxVersion }),
      prefix: safe.prefix,
      source,
      category: safe.category,
      resolveSecret: (name) => resolveSecretValue(name, ownerID, envFallback),
      approvedInternalHosts: approvedInternalHosts(),
      knownSecrets: knownSecrets(spec, ownerID, envFallback),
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

  function validateMcpSource(spec: Toolbox.Spec, source: Toolbox.McpSource): Toolbox.FieldError[] {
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
    }
    const seen = new Set<string>()
    source.tools?.forEach((name, index) => {
      if (seen.has(name)) fail(["sources", 0, "tools", index], `Tool '${name}' is listed twice`)
      seen.add(name)
    })
    return errors
  }

  function validateSpec(spec: Toolbox.Spec, ownerID: string | null = null, envFallback = true): Toolbox.FieldError[] {
    const source = spec.sources[0]
    if (source?.type === "mcp") return validateMcpSource(spec, source)
    const errors = source?.type === "native" ? Native.validateSpec(spec) : HttpOperation.validateSpec(spec)
    if (errors.length) return errors
    try {
      compileTools(spec, { ownerID, envFallback })
    } catch (cause) {
      return [{ path: ["sources"], message: message(cause) }]
    }
    return []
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
    const spec = redactSpec(parsed.data, ownerID, envFallback)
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
    } else await toolboxStore.create(head, version)
    if (previous) await supersedePendingReviews(id, now)
    toolboxHeads.set(id, head)
    toolboxVersions.set(
      id,
      [...versionsOf(id), version].sort((a, b) => a.version - b.version),
    )
    await startToolboxMcpVersion(id, version.version, spec)
    await scrubMcpDefinitions()
    refresh()
    return { detail: detailOf(head) }
  }

  function validateToolbox(head: ToolboxStore.HeadRecord): Toolbox.Validation {
    const draft = draftOf(head)
    if (!draft) return { ok: false, errors: [{ path: ["id"], message: "The toolbox has no draft" }], tools: [] }
    const errors = validateSpec(draft.spec, head.ownerID, head.envFallback)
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

  async function testMcpSource(
    head: ToolboxStore.HeadRecord,
    input: Toolbox.SourceTestInput,
    _actor: Auth.Actor,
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
    const staticErrors = validateMcpSource(draft.spec, source)
    if (staticErrors.length) return { errors: staticErrors }
    const discovered = await mcp.test(mcpTargetOf(draft.spec, source, head.id, draft.version)).then(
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
  ): Promise<SavedToolbox> {
    const errors = validateSpec(target.spec, head.ownerID, head.envFallback)
    if (errors.length) return { errors }
    const now = new Date().toISOString()
    const versionNumber = Math.max(0, ...versionsOf(head.id).map((entry) => entry.version)) + 1
    const version: ToolboxStore.VersionRecord = {
      id: head.id,
      version: versionNumber,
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
    const mcpSource = mcpSourceOf(target.spec)
    if (mcpSource) {
      const failed = await mcp.replace(mcpTargetOf(target.spec, mcpSource.source, head.id, versionNumber)).then(
        () => undefined,
        (cause: unknown) => message(cause),
      )
      if (failed)
        return {
          errors: [{ path: ["sources", mcpSource.index, "transport"], message: `Cannot connect: ${failed}` }],
        }
    }
    const snapshots = snapshotsOf(target.spec, head.id, versionNumber, head.ownerID, head.envFallback)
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

  async function publishToolbox(head: ToolboxStore.HeadRecord, input: Toolbox.PublishInput): Promise<SavedToolbox> {
    const stale = expectedConflict(head, input)
    if (stale) return stale
    const draft = draftOf(head)
    if (!draft) return { errors: [{ path: ["id"], message: "The toolbox has no draft" }] }
    return publishVersion(head, draft, input.note ?? null, null)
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
      Access.requireOwnerOrAdmin(head.ownerID, actor)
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
      const staticErrors = validateMcpSource(draft.spec, found)
      if (staticErrors.length) return { errors: staticErrors }
      const discovered = await mcp.test({ id: "sync", prefix: draft.spec.prefix, transport: found.transport }).then(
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
      await startToolboxMcpVersion(head.id, versionNumber, draft.spec)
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
    return publishVersion(head, target, null, target.version)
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
    const review = summariesOfReviews(head.id).find((entry) => entry.id === reviewID)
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
    const review = summariesOfReviews(head.id).find((entry) => entry.id === reviewID)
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
    const envFallback = effectiveEnvFallback(head.ownerID, head.envFallback)
    const missingSecrets: Toolbox.FieldError[] = []
    draft.spec.sources.forEach((source, sourceIndex) => {
      if (source.type !== "api") return
      source.credentials.forEach((credential, credentialIndex) => {
        if (secrets.has(head.ownerID, credential.secret, envFallback)) return
        missingSecrets.push({
          path: ["sources", sourceIndex, "credentials", credentialIndex, "secret"],
          message: `Secret '${credential.secret}' is not set for this toolbox owner`,
        })
      })
    })
    if (missingSecrets.length) return { errors: missingSecrets }
    const values = knownSecrets(draft.spec, head.ownerID, head.envFallback)
    const decisionNote = parsed.data.note === undefined ? null : redactText(parsed.data.note, values)
    return publishVersion(head, draft, decisionNote, null, { review, actor, decisionNote })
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

  function recoverAgent(info: { agentID: string; pins?: Toolbox.ToolPin[] }) {
    const pins = info.pins ?? []
    const errors = recoverPins(pins)
    if (errors.length) return { errors }
    const spec = specs.get(info.agentID)
    if (!spec) return { errors: [{ path: ["agentID"], message: `Agent '${info.agentID}' is missing` }] }
    const live = compiled.get(info.agentID)
    if (!live) {
      const brokenErrors = broken.get(info.agentID)
      return brokenErrors
        ? { errors: brokenErrors }
        : { errors: [{ path: ["agentID"], message: `Agent '${info.agentID}' cannot compile` }] }
    }
    const liveTools = [...live.agent.tools, ...(live.agent.deferred ?? [])]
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
    if (!pinnedByToolbox.size) return live.agent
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
    const result = compile({ ...spec, tools })
    return "errors" in result ? { errors: result.errors } : result.agent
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
      const source = redactSpec(published.spec, published.ownerID, published.envFallback).sources[0]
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
        const resource = source.type === "api" ? new URL(source.baseUrl).hostname : tool.name
        const pin = tool.pin
        if (!pin) continue
        tools.push({
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
          strict: tool.strict ?? true,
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
        })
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
      const copy: Tool.Info = {
        ...(rebound ?? live),
        name: baseline.name,
        description: baseline.description,
        parameters: baseline.parameters,
        strict: baseline.strict,
        readOnly: baseline.annotations?.readOnlyHint === true,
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
  ): Promise<{ ok: true } | { ok: false; conflict: Conflict<Registry.Item> }> {
    const updated = { ...item, updatedAt: new Date().toISOString() }
    try {
      const entry = await options.registry.update(updated, itemRevisions.get(updated.id) ?? 0)
      items.set(updated.id, entry.value)
      itemRevisions.set(updated.id, entry.revision)
      refresh()
      return { ok: true }
    } catch (cause) {
      if (!(cause instanceof Revision.ConflictError)) throw cause
      const current = cause.current as Revision.Entry<Registry.Item> | undefined
      if (current) {
        items.set(updated.id, current.value)
        itemRevisions.set(updated.id, current.revision)
      } else {
        items.delete(updated.id)
        itemRevisions.delete(updated.id)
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
  }

  function fileOf(id: string, fileID: string) {
    const item = items.get(id)
    return item?.kind === "skill" ? item.spec.files.find((file) => file.id === fileID) : undefined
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

  async function startToolboxMcpVersion(toolboxID: string, version: number, spec: Toolbox.Spec) {
    const found = mcpSourceOf(spec)
    if (!found) return
    await mcp.start(mcpTargetOf(spec, found.source, toolboxID, version))
  }

  async function reconnectToolboxMcpFor(toolboxID: string, skipVersion?: number) {
    const head = toolboxHeads.get(toolboxID)
    if (!head || head.deletedAt) return
    await Promise.all(
      versionsOf(toolboxID).flatMap((version) => {
        if (version.version === skipVersion) return []
        const found = mcpSourceOf(version.spec)
        if (!found) return []
        return [
          mcp.start({
            id: mcpSourceKey(toolboxID, version.version, found.source.id),
            prefix: version.spec.prefix,
            transport: found.source.transport,
          }),
        ]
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

/** Where a skill file's original and its extracted text are kept. */
function keys(skillID: string, fileID: string) {
  return [`skills/${skillID}/${fileID}/original`, `skills/${skillID}/${fileID}/text.txt`]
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
