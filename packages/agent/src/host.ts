export * as Host from "./host"

import path from "node:path"

import type { Permission } from "@xone/contracts/permission"

import { Agent } from "./agent"
import { AgentFiles } from "./agent/files"
import { Chat } from "./chat"
import type { Config } from "./config"
import { Engine } from "./engine"
import { Instructions } from "./instructions"
import type { Model } from "./model"
import { OpenAIModel } from "./model/openai"
import { RetryModel } from "./model/retry"
import { Skill } from "./skill"
import type { Store } from "./store"
import { SqliteStore } from "./store/sqlite"
import { Tool } from "./tool"

/** What a product brings: its code-defined agents and its tools. Everything else is the same for every product. */
export interface Product {
  agents: Agent.Info[]
  tools: Tool.Info[]
}

/** Swap any adapter: tests and evals pass a scripted or replayed model and a memory store. */
export interface Overrides {
  model?: Model.Info
  store?: Store.Store
  ruleset?: Permission.Ruleset
  /** Extra tools joined to the product's, such as MCP tools connected by the app. */
  tools?: Tool.Info[]
  /** Agents joined to the product's. A name that is already taken is an error. */
  agents?: Agent.Info[]
  /** Put in front of every agent's prompt, such as instruction files. */
  promptPrefix?: string
  /** Put after every agent's prompt, such as the skill catalog. */
  promptSuffix?: string
}

/** A product wired to the engine: what apps serve. */
export interface Info {
  config: Config.Resolved
  engine: Engine.Engine
  chat: Chat.Session
}

/**
 * `create` plus what lives next to xone.json: agent files, instruction files and skills. Evals call `create`, so
 * their requests never change because of files on disk. Apps call this.
 */
export async function load(config: Config.Resolved, product: Product, overrides: Overrides = {}): Promise<Info> {
  const [files, instructions, skills] = await Promise.all([
    AgentFiles.load(path.resolve(config.directory, config.info.agentsDir)),
    Instructions.load({ directory: config.directory, files: config.info.instructions }),
    Skill.load(path.resolve(config.directory, config.info.skillsDir)),
  ])
  const reader = skills.length ? [Skill.tool(skills)] : []
  return create(config, product, {
    ...overrides,
    agents: [...files.map((agent) => withTools(agent, reader)), ...(overrides.agents ?? [])],
    tools: [...(overrides.tools ?? []), ...reader],
    promptPrefix: [overrides.promptPrefix, instructions].filter(Boolean).join("\n\n") || undefined,
    promptSuffix: [overrides.promptSuffix, Skill.catalog(skills)].filter(Boolean).join("\n\n") || undefined,
  })
}

/** The generic engine wired with a product's agents and tools and the config's model, store and policy. */
export function create(config: Config.Resolved, product: Product, overrides: Overrides = {}): Info {
  const chosen = overrides.model ?? model(config)
  const engine = Engine.create({
    model: chosen,
    agents: Agent.registry(ordered(agents(product, overrides), config.info.defaultAgent)),
    tools: Tool.registry(unique([...product.tools, ...(overrides.tools ?? [])])),
    store: overrides.store ?? SqliteStore.open(path.join(config.dataDir, "xone.db")),
    ruleset: overrides.ruleset ?? config.info.permission,
    permissionTimeoutMs: config.info.permissionTimeoutSeconds * 1000,
    compaction: config.info.compaction,
    toolOutputMaxChars: config.info.toolOutputMaxChars,
    repeatLimit: config.info.repeatLimit,
  })
  return { config, engine, chat: Chat.session(chosen) }
}

/** The real model the config names, with retries. */
export function model(config: Config.Resolved): Model.Info {
  return RetryModel.wrap(
    OpenAIModel.create({
      apiKey: config.apiKey,
      baseURL: config.baseURL,
      model: config.model,
      maxTokens: config.info.maxTokens,
    }),
    config.info.retry,
  )
}

/** An agent with a fixed tool list gets the extra tools too; one with `"*"` already has them. */
function withTools(agent: Agent.Info, extra: Tool.Info[]): Agent.Info {
  return agent.tools === "*" ? agent : { ...agent, tools: [...agent.tools, ...extra.map((tool) => tool.name)] }
}

function agents(product: Product, overrides: Overrides) {
  const defined = [...product.agents, ...(overrides.agents ?? [])]
  const taken = defined.find((agent, index) => defined.findIndex((other) => other.name === agent.name) !== index)
  if (taken) throw new Error(`Agent '${taken.name}' is defined twice: rename the file agent or the code agent`)
  const { promptPrefix, promptSuffix } = overrides
  if (!promptPrefix && !promptSuffix) return defined
  return defined.map((agent) => ({
    ...agent,
    prompt: [promptPrefix, agent.prompt, promptSuffix].filter(Boolean).join("\n\n"),
  }))
}

/** The configured default agent goes first, because the registry's default is its first primary agent. */
function ordered(agents: Agent.Info[], defaultAgent?: string) {
  if (defaultAgent === undefined) return agents
  const chosen = agents.find((agent) => agent.name === defaultAgent)
  if (!chosen)
    throw new Error(
      `defaultAgent '${defaultAgent}' is not an agent. Available: ${agents.map((agent) => agent.name).join(", ")}`,
    )
  return [chosen, ...agents.filter((agent) => agent !== chosen)]
}

/**
 * Keeps the first tool of each name. Extra tools come from outside (MCP servers name their own tools), so a clash
 * skips that tool with a warning instead of stopping the app.
 */
function unique(tools: Tool.Info[]) {
  return tools.filter((tool, index) => {
    const first = tools.findIndex((other) => other.name === tool.name) === index
    if (!first) console.error(`[tools] skipping a second tool named '${tool.name}'`)
    return first
  })
}
