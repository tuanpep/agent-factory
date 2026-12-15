export * as Builder from "./builder"

import type { Agent } from "@xone/agent/agent"
import { AgentSpec } from "@xone/agent/agent-spec"
import type { Config } from "@xone/agent/config"
import { Host } from "@xone/agent/host"
import type { Model } from "@xone/agent/model"
import type { Pack } from "@xone/agent/pack"
import type { Store } from "@xone/agent/store"
import type { Agent as AgentContract } from "@xone/contracts/agent"
import type { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import type { Catalog } from "@xone/contracts/catalog"
import { Id } from "@xone/contracts/id"
import type { Permission } from "@xone/contracts/permission"
import type { Registry } from "@xone/contracts/registry"
import { z } from "zod"

import type { AgentStore } from "./agent-store"
import { Extract } from "./extract"
import type { FileStore } from "./file-store"
import { McpServers } from "./mcp-servers"
import type { RegistryStore } from "./registry-store"

export interface Options {
  /** Runs, their events and sessions. The caller opens every store and closes it. */
  runs: Store.Store
  agents: AgentStore.Store
  registry: RegistryStore.Store
  /** Files attached to skills and their extracted text. */
  files: FileStore.Store
  packs: Pack.Info[]
  /**
   * Fills `${env:NAME}` in MCP server header values, for the names in `registry.allowEnv` of xone.json. The app passes
   * `process.env`; this package never reads it.
   */
  env?: Record<string, string | undefined>
  /** In place of the model the config names, for tests. */
  model?: Model.Info
}

type FieldError = AgentSpecContract.FieldError
export type Saved = { spec: AgentSpecContract.Info } | { errors: FieldError[] }
export type SavedItem = { item: Registry.Item } | { errors: FieldError[] }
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
  packs(): Catalog.Pack[]
  /** Closes the MCP connections. */
  close(): Promise<void>
}

export async function create(config: Config.Resolved, options: Options): Promise<Info> {
  const specs = new Map((await options.agents.list()).map((spec) => [spec.id, spec]))
  const items = new Map((await options.registry.list()).map((item) => [item.id, item]))
  const state = { ceiling: await options.registry.ceiling() }
  const mcp = McpServers.pool(options.env ?? {}, config.info.registry.allowEnv)
  await Promise.all(mcpItems().map((item) => mcp.start(item)))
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
      return primary.find((agent) => agent.name === config.info.defaultAgent) ?? primary[0]
    },
  }
  const host = Host.create(config, registry, { store: options.runs, model: options.model })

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
            ...(options.model ? {} : { completionTokenLimit: { value: config.info.maxTokens, source: "server" } }),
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
          if (item.kind === "mcp") await mcp.close(id)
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
    packs: () =>
      options.packs.map((pack) => ({
        name: pack.name,
        description: pack.description,
        tools: pack.tools({}).map((tool) => tool.name),
        options: z.toJSONSchema(pack.options) as Record<string, unknown>,
        defaults: {},
      })),
    close: () => mcp.closeAll(),
  }

  async function save(spec: AgentSpecContract.Info, write: AgentStore.Store["create"]): Promise<Saved> {
    const others = [...specs.values()].filter((other) => other.id !== spec.id)
    if (others.some((other) => other.name.toLowerCase() === spec.name.toLowerCase()))
      return { errors: [{ path: ["name"], message: `An agent named '${spec.name}' already exists` }] }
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
      const [name] = McpServers.refused(input.spec.transport, config.info.registry.allowEnv)
      if (name)
        return fail(
          ["spec", "transport", "headers"],
          `Environment variable ${name} is not allowed; list it in xone.json registry.allowEnv`,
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
        mcp: (id) => mcp.get(id),
        readFile: async (skillID, fileID) => {
          const blob = await options.files.get(keys(skillID, fileID)[1]!)
          if (!blob) throw new Error(`The text of file ${fileID} is missing from the file store`)
          return blob.text()
        },
      },
      { maxSteps: config.info.maxSteps, ...defaults },
    )
    return "errors" in result ? result : { ...result, ceilingSource }
  }

  /**
   * The ruleset that caps every agent, and its tools that are never remembered. A registry ceiling also covers every
   * key of xone.json's `permission`, which the engine layers under each agent: otherwise a key only xone.json sets
   * would decide calls the ceiling leaves to its `*`.
   */
  function ceiling(): { policy: Permission.Ruleset; noRemember: string[]; source: AgentContract.Effective["ceiling"] } {
    const chosen = state.ceiling ? items.get(state.ceiling) : undefined
    if (chosen?.kind !== "policy")
      return { policy: config.info.permission, noRemember: [], source: { source: "server" } }
    const rules = chosen.spec.rules
    const fallback = rules["*"] ?? "ask"
    const covered = Object.fromEntries(Object.keys(config.info.permission).map((key) => [key, rules[key] ?? fallback]))
    return {
      policy: { ...covered, ...rules, "*": fallback },
      noRemember: chosen.spec.noRemember,
      source: { source: "registry", name: chosen.name },
    }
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

function inUse(path: FieldError["path"], label: string, users: { name: string }[]) {
  return { errors: [{ path, message: `${label}: ${users.map((user) => user.name).join(", ")}` }] }
}

function message(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause)
}
