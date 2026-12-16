export * as Builder from "./builder"

import type { Agent } from "@xone/agent/agent"
import { AgentSpec } from "@xone/agent/agent-spec"
import type { Config } from "@xone/agent/config"
import { Host } from "@xone/agent/host"
import type { Model } from "@xone/agent/model"
import type { Pack } from "@xone/agent/pack"
import { PermissionPolicy } from "@xone/agent/permission/policy"
import type { Store } from "@xone/agent/store"
import { Tool } from "@xone/agent/tool"
import type { Agent as AgentContract } from "@xone/contracts/agent"
import type { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import type { Catalog } from "@xone/contracts/catalog"
import type { Event } from "@xone/contracts/event"
import { Id } from "@xone/contracts/id"
import type { McpReview } from "@xone/contracts/mcp-review"
import type { OpenApi as OpenApiContract } from "@xone/contracts/openapi"
import type { Permission } from "@xone/contracts/permission"
import type { Preferences } from "@xone/contracts/preferences"
import type { Registry } from "@xone/contracts/registry"
import { Settings } from "@xone/contracts/settings"
import { Toolbox } from "@xone/contracts/toolbox"
import { HttpOperation } from "@xone/tools/http-operation"
import { z } from "zod"

import type { AgentStore } from "./agent-store"
import { Extract } from "./extract"
import type { FileStore } from "./file-store"
import { Hash } from "./hash"
import { McpServers } from "./mcp-servers"
import type { RegistryStore } from "./registry-store"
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
  packs: Pack.Info[]
  /**
   * Fills `${env:NAME}` in MCP server header values, for the names in settings `registry.allowEnv`. The app passes
   * `process.env`; this package never reads it.
   */
  env?: Record<string, string | undefined>
  /** Versioned toolbox storage. Defaults to memory (tests and when nothing should be kept). */
  toolboxes?: ToolboxStore.Store
  /** Secret reference resolver. Defaults to the names in `env`, the app's environment. */
  secrets?: Secrets.Resolver
  /** How long a redacted test preview token stays valid. Defaults to five minutes. */
  confirmationTtlMs?: number
  /** In place of the model the config names, for tests. */
  model?: Model.Info
}

type FieldError = AgentSpecContract.FieldError
export type Saved = { spec: AgentSpecContract.Info } | { errors: FieldError[] }
export type SavedItem = { item: Registry.Item } | { errors: FieldError[] }
export type SavedToolbox =
  { detail: Toolbox.Detail } | { errors: Toolbox.FieldError[] } | { conflict: Toolbox.Conflict }
export type SavedImport =
  | { result: OpenApiContract.Result }
  | { errors: Toolbox.FieldError[] }
  | { conflict: Toolbox.Conflict }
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
    upload(id: string, upload: Upload): Promise<{ file: Registry.SkillFile } | { errors: FieldError[] } | undefined>
    /** The original file. Undefined when the skill or file does not exist. */
    download(id: string, fileID: string): Promise<{ file: Registry.SkillFile; blob: Blob } | undefined>
    /** The text the model reads. Undefined when the skill or file does not exist. */
    fileText(id: string, fileID: string): Promise<string | undefined>
    /** False when the skill or file does not exist. */
    removeFile(id: string, fileID: string): Promise<boolean>
  }
  ceiling: {
    get(): Registry.Ceiling
    set(input: Registry.Ceiling): Promise<Registry.Ceiling | { errors: FieldError[] }>
  }
  /** Chat preferences stored on the server, so every browser sees the same pins. */
  preferences: {
    get(): Promise<Preferences.Info>
    update(input: Preferences.UpdateInput): Promise<Preferences.Info>
  }
  /** Persisted platform behavior settings, managed through the admin settings API. */
  settings: {
    get(): Settings.Info
    update(input: Settings.Info): Promise<Settings.Info>
    /** Synchronous live view for tool factories and run/tool consumers; updates apply without restart. */
    current(): Settings.Info
  }
  /** Versioned API toolboxes: drafts edited here, published versions immutable, agents pin published versions. */
  toolboxes: {
    list(): Toolbox.Summary[]
    get(id: string): Toolbox.Detail | undefined
    create(input: Toolbox.Input): Promise<SavedToolbox>
    update(id: string, input: Toolbox.UpdateInput): Promise<SavedToolbox | undefined>
    remove(id: string): Promise<Removed>
    validate(id: string): Toolbox.Validation | undefined
    test(
      id: string,
      input: Toolbox.TestInput,
    ): Promise<Toolbox.TestResult | { errors: Toolbox.FieldError[] } | undefined>
    publish(id: string, input?: Toolbox.PublishInput): Promise<SavedToolbox | undefined>
    versions(id: string): Toolbox.VersionSummary[] | undefined
    version(id: string, version: number): Toolbox.VersionDetail | undefined
    rollback(id: string, input: Toolbox.RollbackInput): Promise<SavedToolbox | undefined>
    import(id: string, input: OpenApiContract.Input): Promise<SavedImport | undefined>
  }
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
  packs(): Catalog.Pack[]
  catalogTools(query?: Catalog.Query): Catalog.Tool[]
  catalogCategories(): Catalog.CategoryCount[]
  /** Closes the MCP connections. */
  close(): Promise<void>
}

export async function create(config: Config.Resolved, options: Options): Promise<Info> {
  const specs = new Map((await options.agents.list()).map((spec) => [spec.id, spec]))
  const items = new Map((await options.registry.list()).map((item) => [item.id, item]))
  const state = { ceiling: await options.registry.ceiling(), settings: await options.registry.settings() }
  const approvedInternalHosts = () => state.settings.egress.approvedInternalHosts
  const toolboxStore = options.toolboxes ?? ToolboxStore.memory()
  const toolboxState = await toolboxStore.load()
  // A server with no stored review records predates definition review; seed its tools as the approved baseline.
  const trackedMcpServers = new Set((toolboxState.mcpDefinitions ?? []).map((record) => record.serverID))
  const toolboxHeads = new Map(toolboxState.heads.map((head) => [head.id, head]))
  const toolboxVersions = new Map<string, ToolboxStore.VersionRecord[]>()
  const toolboxSnapshots = new Map<string, ToolboxStore.SnapshotRecord[]>()
  const toolboxTests = [...toolboxState.tests]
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
  const secretNames = () => [
    ...state.settings.registry.allowEnv,
    ...[...toolboxVersions.values()]
      .flat()
      .flatMap((version) => version.spec.sources)
      .flatMap((source) => source.credentials.map((credential) => credential.secret)),
  ]
  const secrets = options.secrets ?? Secrets.fromEnv(options.env ?? {}, secretNames)
  const mcp = McpServers.pool(
    options.env ?? {},
    () => state.settings.registry.allowEnv,
    () => secrets.values(),
  )
  await scrubMcpDefinitions()
  await reconnectMcp((item) => !trackedMcpServers.has(item.id))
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
  const redact = (value: unknown) => redactValue(value, secrets.values())
  const redactString = (text: string) => redactText(text, secrets.values())
  const runs: Store.Store = {
    ...options.runs,
    create: (input) => options.runs.create(redact(input) as Store.CreateInput),
    continueSession: (input, previousRunID, title) =>
      options.runs.continueSession(
        redact(input) as Parameters<Store.Store["continueSession"]>[0],
        previousRunID,
        title === undefined ? undefined : redactString(title),
      ),
    append: (runID, input) => options.runs.append(runID, redact(input) as Event.Input),
    finish: (runID, owner, outcome) => {
      const redacted = redact(outcome) as Store.Outcome
      return options.runs.finish(runID, owner, redacted)
    },
    checkpoint: (runID, snapshot) =>
      options.runs.checkpoint(runID, redact(snapshot) as Parameters<Store.Store["checkpoint"]>[1]),
    createSession: (input) => options.runs.createSession(redact(input) as Parameters<Store.Store["createSession"]>[0]),
    updateSession: (sessionID, input) =>
      options.runs.updateSession(sessionID, redact(input) as Parameters<Store.Store["updateSession"]>[1]),
    renameSession: (sessionID, from, to) => options.runs.renameSession(sessionID, redactString(from), redactString(to)),
  }
  const ephemeral = createEphemeralRedactor(() => secrets.values())
  const host = Host.create(config, registry, {
    store: runs,
    model: options.model,
    settings: () => state.settings,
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
            model: host.engine.model.id,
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
      create: (input) => serialize(() => save({ ...input, id: Id.agent() }, options.agents.create)),
      update: (id, input) =>
        serialize(async () => (specs.has(id) ? save({ ...input, id }, options.agents.update) : undefined)),
      remove: (id) =>
        serialize(async () => {
          if (!specs.has(id)) return false
          const users = [...specs.values()].filter((spec) => spec.id !== id && spec.subagents.includes(id))
          if (users.length) return inUse(["subagents"], "Used as a subagent by", users)
          await options.agents.remove(id)
          specs.delete(id)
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
          await replaceItem({ ...skill, spec: { ...skill.spec, files: [...skill.spec.files, file] } })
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
          await replaceItem({
            ...skill,
            spec: { ...skill.spec, files: skill.spec.files.filter((file) => file.id !== fileID) },
          })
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
          await options.registry.setCeiling(input.policyID)
          state.ceiling = input.policyID
          refresh()
          return { policyID: state.ceiling }
        }),
    },
    preferences: {
      get: () => options.registry.preferences(),
      update: (input) =>
        serialize(async () => {
          const current = await options.registry.preferences()
          const next = { pinnedAgentIDs: input.pinnedAgentIDs ?? current.pinnedAgentIDs }
          await options.registry.setPreferences(next)
          return next
        }),
    },
    settings: {
      get: () => structuredClone(state.settings),
      update: (input) =>
        serialize(async () => {
          const previous = state.settings
          const next = Settings.Info.parse(input)
          await options.registry.setSettings(next)
          state.settings = next
          await scrubMcpDefinitions()
          if (!sameAllowEnv(previous.registry.allowEnv, next.registry.allowEnv)) await reconnectMcp(() => false)
          refresh()
          return structuredClone(next)
        }),
      current: () => structuredClone(state.settings),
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
      create: (input) => serialize(() => saveToolbox(input)),
      update: (id, input) =>
        serialize(async () => {
          const head = activeHead(id)
          return head ? saveToolbox(input, head) : undefined
        }),
      remove: (id) =>
        serialize(async () => {
          const head = activeHead(id)
          if (!head) return false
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
      test: async (id, input) => {
        const head = activeHead(id)
        return head && testToolbox(head, input)
      },
      publish: (id, input = {}) =>
        serialize(async () => {
          const head = activeHead(id)
          return head ? publishToolbox(head, input) : undefined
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
      rollback: (id, input) =>
        serialize(async () => {
          const head = activeHead(id)
          return head ? rollbackToolbox(head, input) : undefined
        }),
      import: (id, input) =>
        serialize(async () => {
          const head = activeHead(id)
          return head ? importToolbox(head, input) : undefined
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
    packs: () =>
      options.packs.map((pack) => ({
        name: pack.name,
        description: pack.description,
        tools: pack.tools({}).map((tool) => tool.name),
        options: z.toJSONSchema(pack.options) as Record<string, unknown>,
        defaults: {},
      })),
    catalogTools: (query = {}) => filterCatalogTools(buildCatalogTools(), query),
    catalogCategories: () => {
      const grouped = Map.groupBy(buildCatalogTools(), (tool) => tool.category)
      return [...grouped]
        .map(([name, tools]) => ({ name, count: tools.length }))
        .toSorted((left, right) => left.name.localeCompare(right.name))
    },
    close: () => mcp.closeAll(),
  }

  async function save(spec: AgentSpecContract.Info, write: AgentStore.Store["create"]): Promise<Saved> {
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
    await write(spec)
    specs.set(spec.id, spec)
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
    await (previous ? options.registry.update(item) : options.registry.create(item))
    items.set(item.id, item)
    refresh()
    return { item }
  }

  function compile(spec: AgentSpecContract.Info, candidate?: AgentSpecContract.Info) {
    const { source: ceilingSource, ...defaults } = ceiling()
    const result = AgentSpec.compile(
      spec,
      {
        pack: (name) => options.packs.find((pack) => pack.name === name),
        agent: (id) => (candidate?.id === id ? candidate : specs.get(id)),
        item: (id) => items.get(id),
        mcp: (id) => mcpForCompile(id),
        toolbox: (id, version) => toolboxCatalog(id, version),
        readFile: async (skillID, fileID) => {
          const blob = await options.files.get(keys(skillID, fileID)[1]!)
          if (!blob) throw new Error(`The text of file ${fileID} is missing from the file store`)
          return blob.text()
        },
      },
      { maxSteps: state.settings.maxSteps, ...defaults },
    )
    return "errors" in result ? result : { ...result, ceilingSource }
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

  /** The head always materializes name and enabled from the active version's spec. */
  function withActiveSpec(
    head: ToolboxStore.HeadRecord,
    spec: Toolbox.Spec,
    patch: Partial<ToolboxStore.HeadRecord> = {},
  ): ToolboxStore.HeadRecord {
    return { ...head, ...patch, name: spec.name, enabled: spec.enabled }
  }

  function summarizeToolbox(head: ToolboxStore.HeadRecord): Toolbox.Summary {
    const draft = draftOf(head)
    const safe = draft ? redactSpec(draft.spec) : undefined
    const published = publishedOf(head)
    return {
      id: head.id as Toolbox.Summary["id"],
      name: safe?.name ?? head.name,
      description: safe?.description ?? "",
      category: safe?.category ?? "common",
      prefix: safe?.prefix ?? "",
      enabled: head.enabled,
      draftVersion: head.draftVersion,
      publishedVersion: head.publishedVersion,
      publishedOperations: published?.spec.sources[0]?.operations.map((operation) => operation.name) ?? [],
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
    const lastTest = foundTest ? redactData(foundTest, draft.spec) : null
    return {
      id: head.id as Toolbox.Detail["id"],
      spec: redactSpec(draft.spec),
      draftVersion: draft.version,
      draftHash: draft.hash,
      publishedVersion: published?.version ?? null,
      publishedHash: published?.hash ?? null,
      publishedAt: published?.publishedAt ?? null,
      lastTest,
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
      note: record.note === null ? null : redactData(record.note),
      revertedFrom: record.revertedFrom,
      createdAt: record.createdAt,
      publishedAt: record.publishedAt,
    }
  }

  function versionDetail(record: ToolboxStore.VersionRecord): Toolbox.VersionDetail {
    const snapshots = toolboxSnapshots.get(snapshotKey(record.id, record.version)) ?? []
    const spec = redactSpec(record.spec)
    return {
      ...toVersionSummary(record),
      spec,
      tools: snapshots.map((snapshot) => ({
        toolName: snapshot.toolName,
        definition: redactData(snapshot.definition, record.spec),
        hash: snapshot.hash,
      })),
      tests: toolboxTests
        .filter(
          (test) =>
            test.toolboxID === record.id &&
            versionsOf(record.id).some((entry) => entry.version === test.version && entry.hash === record.hash),
        )
        .map((test) => redactData(test, record.spec))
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

  /** Every plaintext secret currently known, including credentials referenced by `spec` itself. */
  function knownSecrets(spec?: Toolbox.Spec): string[] {
    const values = new Set(secrets.values())
    for (const source of spec?.sources ?? []) {
      for (const credential of source.credentials) {
        if (!secrets.has(credential.secret)) continue
        try {
          values.add(secrets.resolve(credential.secret))
        } catch {
          // An unresolved reference stays a name only; nothing to redact.
        }
      }
    }
    return [...values].filter((value) => value.length > 0).toSorted((a, b) => b.length - a.length)
  }

  function redactData<T>(value: T, spec?: Toolbox.Spec): T {
    const values = knownSecrets(spec)
    return values.length ? (redactValue(value, values) as T) : value
  }

  function redactSpec(spec: Toolbox.Spec): Toolbox.Spec {
    return redactData(spec, spec)
  }

  function redactedMcpTool(tool: Tool.Info, values: readonly string[] = secrets.values()): Tool.Info {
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
    const values = secrets.values()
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

  function resolveSecretValue(name: string) {
    try {
      return secrets.resolve(name)
    } catch (cause) {
      throw new Tool.Error(message(cause))
    }
  }

  function compileTools(spec: Toolbox.Spec, toolboxID?: string, toolboxVersion?: number): Tool.Info[] {
    const safe = redactSpec(spec)
    const source = safe.sources[0]
    if (!source) throw new Error("Toolbox has no API source")
    return HttpOperation.tools({
      ...(toolboxID === undefined ? {} : { toolboxID }),
      ...(toolboxVersion === undefined ? {} : { toolboxVersion }),
      prefix: safe.prefix,
      source,
      category: safe.category,
      resolveSecret: resolveSecretValue,
      approvedInternalHosts: approvedInternalHosts(),
      knownSecrets: knownSecrets(spec),
    })
  }

  function snapshotsOf(spec: Toolbox.Spec, toolboxID: string, version: number): ToolboxStore.SnapshotRecord[] {
    return compileTools(spec, toolboxID, version).map((tool) => ({
      toolboxID,
      version,
      toolName: tool.name,
      definition: Tool.definition(tool),
      hash: Tool.hash(tool),
    }))
  }

  function validateSpec(spec: Toolbox.Spec): Toolbox.FieldError[] {
    const errors = HttpOperation.validateSpec(spec)
    if (errors.length) return errors
    try {
      compileTools(spec)
    } catch (cause) {
      return [{ path: ["sources"], message: message(cause) }]
    }
    return []
  }

  async function saveToolbox(
    input: Toolbox.Input | Toolbox.UpdateInput,
    previous?: ToolboxStore.HeadRecord,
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
    const spec = redactSpec(parsed.data)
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
    errors.push(...validateSpec(spec))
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
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    }
    const head = withActiveSpec(baseHead, spec, {
      id,
      draftVersion: versionNumber,
      publishedVersion: previous?.publishedVersion ?? null,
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
    toolboxHeads.set(id, head)
    toolboxVersions.set(
      id,
      [...versionsOf(id), version].sort((a, b) => a.version - b.version),
    )
    await scrubMcpDefinitions()
    refresh()
    return { detail: detailOf(head) }
  }

  function validateToolbox(head: ToolboxStore.HeadRecord): Toolbox.Validation {
    const draft = draftOf(head)
    if (!draft) return { ok: false, errors: [{ path: ["id"], message: "The toolbox has no draft" }], tools: [] }
    const errors = validateSpec(draft.spec)
    const tools = errors.length
      ? []
      : snapshotsOf(draft.spec, head.id, draft.version).map((snapshot) => ({
          toolName: snapshot.toolName,
          definition: snapshot.definition,
          hash: snapshot.hash,
        }))
    return { ok: errors.length === 0, errors, tools }
  }

  async function testToolbox(
    head: ToolboxStore.HeadRecord,
    rawInput: Toolbox.TestInput,
  ): Promise<Toolbox.TestResult | { errors: Toolbox.FieldError[] }> {
    const input = Toolbox.TestInput.parse(rawInput)
    const draft = draftOf(head)
    const values = knownSecrets(draft?.spec)
    const safe = draft ? redactSpec(draft.spec) : undefined
    const source = safe?.sources[0]
    const baseRequest: Toolbox.TestRequest = {
      method: "GET",
      url: redactText(source?.baseUrl ?? "", values),
      headers: {},
    }
    if (!draft || !source) {
      return {
        passed: false,
        confirmationRequired: false,
        operation: input.operation,
        request: baseRequest,
        error: "The toolbox has no API source",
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
      resolveSecret: resolveSecretValue,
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
    const values = knownSecrets()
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
  ): Promise<SavedToolbox> {
    const errors = validateSpec(target.spec)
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
      createdAt: now,
      publishedAt: now,
    }
    const snapshots = snapshotsOf(target.spec, head.id, versionNumber)
    const updated = withActiveSpec(head, target.spec, { publishedVersion: versionNumber, updatedAt: now })
    const failed = await toolboxStore.publish(updated, version, snapshots, expectedOf(head)).then(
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

  async function rollbackToolbox(head: ToolboxStore.HeadRecord, input: Toolbox.RollbackInput): Promise<SavedToolbox> {
    const stale = expectedConflict(head, input)
    if (stale) return stale
    const target = versionsOf(head.id).find((entry) => entry.version === input.version && entry.status === "published")
    if (!target)
      return { errors: [{ path: ["version"], message: `Version ${input.version} is not a published version` }] }
    return publishVersion(head, target, null, target.version)
  }

  async function importToolbox(head: ToolboxStore.HeadRecord, input: OpenApiContract.Input): Promise<SavedImport> {
    const parsed = ToolboxOpenApi.importDocument(input.document)
    if ("errors" in parsed) return { errors: parsed.errors }
    const draft = draftOf(head)
    if (!draft) return { errors: [{ path: ["id"], message: "The toolbox has no draft" }] }
    const preview = (detail: Toolbox.Detail, imported: string[]): SavedImport => ({
      result: { detail, info: parsed.info, operations: parsed.operations, warnings: parsed.warnings, imported },
    })
    if (input.operations === undefined) return preview(detailOf(head), [])
    const errors: Toolbox.FieldError[] = []
    if (!input.operations.length) errors.push({ path: ["operations"], message: "Select at least one operation to import" })
    const byKey = new Map(parsed.operations.map((candidate) => [candidate.key, candidate]))
    const existingNames = new Set(draft.spec.sources[0]?.operations.map((entry) => entry.name) ?? [])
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
        errors.push({ path: ["operations", index], message: `Operation '${candidate.name}' already exists in the toolbox` })
        return
      }
      chosen.push(candidate.operation)
    })
    if (errors.length) return { errors }
    const source = draft.spec.sources[0]
    if (!source) return { errors: [{ path: ["sources"], message: "The toolbox has no API source" }] }
    const merged: Toolbox.UpdateInput = {
      ...draft.spec,
      sources: [{ ...source, operations: [...source.operations, ...chosen] }, ...draft.spec.sources.slice(1)],
      expectedDraftVersion: input.expectedDraftVersion ?? head.draftVersion,
    }
    const saved = await saveToolbox(merged, head)
    if ("errors" in saved) return { errors: saved.errors }
    if ("conflict" in saved) return { conflict: saved.conflict }
    return preview(saved.detail, input.operations)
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
    if (!source) return { error: `Toolbox '${head.name}' has no API source` }
    try {
      const safe = redactSpec(record.spec)
      const tools = compileTools(record.spec, id, version)
      const operations = Object.fromEntries(
        tools.map((tool) => {
          const operation = safe.sources[0]?.operations.find((entry) => `${safe.prefix}_${entry.name}` === tool.name)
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
      const safe = redactSpec(version.spec)
      const source = safe.sources[0]
      const operation = source?.operations.find((entry) => `${safe.prefix}_${entry.name}` === pin.toolName)
      if (!source || !operation) {
        errors.push({
          path: [...at, "toolName"],
          message: `Tool '${pin.toolName}' is no longer in toolbox '${head.name}' version ${pin.toolboxVersion}`,
        })
        return
      }
      try {
        const tool = HttpOperation.create({
          toolboxID: pin.toolboxID,
          toolboxVersion: pin.toolboxVersion,
          prefix: safe.prefix,
          source,
          operation,
          category: safe.category,
          resolveSecret: resolveSecretValue,
          approvedInternalHosts: approvedInternalHosts(),
          knownSecrets: knownSecrets(version.spec),
        })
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
      const operation = version?.spec.sources[0]?.operations.find(
        (entry) => `${version.spec.prefix}_${entry.name}` === pin.toolName,
      )
      if (!version || !operation) continue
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
        if (!existing.operations.includes(operation.name)) existing.operations.push(operation.name)
      } else {
        pinnedByToolbox.set(pin.toolboxID, { version: pin.toolboxVersion, operations: [operation.name] })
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

  function buildCatalogTools(): Catalog.Tool[] {
    const ruleset = ceiling().policy
    const tools: Catalog.Tool[] = []
    for (const head of toolboxHeads.values()) {
      if (head.deletedAt || !head.enabled) continue
      const published = publishedOf(head)
      if (!published) continue
      const source = redactSpec(published.spec).sources[0]
      if (!source) continue
      for (const tool of compileTools(published.spec, head.id, published.version)) {
        const risk = tool.risk ?? "read"
        const host = new URL(source.baseUrl).hostname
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
            patterns: permissionPatterns(ruleset, tool.name, host),
          },
        })
      }
    }
    for (const pack of options.packs) {
      let offered: Tool.Info[]
      try {
        offered = pack.tools({})
      } catch {
        continue
      }
      for (const tool of offered) {
        const hash = Tool.hash(tool)
        const risk = tool.risk ?? (tool.readOnly ? "read" : "write")
        tools.push({
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
          strict: tool.strict ?? true,
          source: { type: "pack", pack: pack.name },
          version: null,
          risk,
          category: "packs",
          pin: { sourceID: pack.name, toolName: tool.name, definitionHash: hash },
          review: { state: "approved", baselineHash: hash, currentHash: hash, reviewedAt: null },
          permission: {
            default: risk === "read" ? "allow" : "ask",
            patterns: permissionPatterns(ruleset, tool.name, tool.name),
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
    const values = secrets.values()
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
  async function replaceItem(item: Registry.Item) {
    const updated = { ...item, updatedAt: new Date().toISOString() }
    await options.registry.update(updated)
    items.set(updated.id, updated)
    refresh()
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

function filterCatalogTools(tools: Catalog.Tool[], query: Catalog.Query) {
  const category = query.category
  const tokens = (query.q ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!category && !tokens.length) return tools
  return tools.filter((tool) => {
    if (category && tool.category !== category) return false
    if (!tokens.length) return true
    const source = tool.source
    const names =
      source.type === "toolbox"
        ? [source.toolboxName, source.sourceID]
        : source.type === "pack"
          ? [source.pack]
          : [source.mcpName, source.remoteName]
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
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        redactText(key, secrets),
        redactValue(item, secrets),
      ]),
    )
  return value
}

/**
 * Redacts live streamed deltas without leaking a secret split across chunks. It holds back at most the longest
 * secret's length minus one character and flushes the rest when the run closes.
 */
function createEphemeralRedactor(knownSecrets: () => readonly string[]) {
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
      if (event.type !== "text.delta") return redactValue(event, knownSecrets()) as Event.EphemeralInput
      const secrets = ordered(knownSecrets())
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
      return { type: "text.delta", step: state.step, delta: redactText(state.text, knownSecrets()) }
    },
  }
}
