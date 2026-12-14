export * as Assistant from "./assistant"

import path from "node:path"

import { Agent } from "@xone/agent/agent"
import { AgentFiles } from "@xone/agent/agent/files"
import { Chat } from "@xone/agent/chat"
import { Engine } from "@xone/agent/engine"
import { Instructions } from "@xone/agent/instructions"
import type { Model } from "@xone/agent/model"
import { OpenAIModel } from "@xone/agent/model/openai"
import { RetryModel } from "@xone/agent/model/retry"
import type { Store } from "@xone/agent/store"
import { Skill } from "@xone/agent/skill"
import { SqliteStore } from "@xone/agent/store/sqlite"
import { Tool } from "@xone/agent/tool"
import type { Permission } from "@xone/contracts/permission"

import { Agents } from "./agents"
import type { Config } from "./config"
import { Rates } from "./rates"
import { Tools } from "./tools"
import { Weather } from "./weather"

/** Swap any adapter: tests and evals pass a scripted or replayed model, fixture rates and weather, a memory store. */
export interface Overrides {
  model?: Model.Info
  rates?: Rates.Provider
  weather?: Weather.Provider
  store?: Store.Store
  workspaceDir?: string
  ruleset?: Permission.Ruleset
  /** Extra tools joined to the pool, such as MCP tools connected by the app. */
  tools?: Tool.Info[]
  /** Agents joined to the code-defined ones. A name that is already taken is an error. */
  agents?: Agent.Info[]
  /** Put in front of every agent's prompt, such as instruction files. */
  promptPrefix?: string
  /** Put after every agent's prompt, such as the skill catalog. */
  promptSuffix?: string
}

/**
 * `create` plus what lives next to xone.json: agent files, instruction files and skills. Evals call `create`, so
 * their requests never change because of files on disk. Apps call this.
 */
export async function load(config: Config.Resolved, overrides: Overrides = {}) {
  const [files, instructions, skills] = await Promise.all([
    AgentFiles.load(path.resolve(config.directory, config.info.agentsDir)),
    Instructions.load({ directory: config.directory, files: config.info.instructions }),
    Skill.load(path.resolve(config.directory, config.info.skillsDir)),
  ])
  const reader = skills.length ? [Skill.tool(skills)] : []
  return create(config, {
    ...overrides,
    agents: [...files.map((agent) => withTools(agent, reader)), ...(overrides.agents ?? [])],
    tools: [...(overrides.tools ?? []), ...reader],
    promptPrefix: [overrides.promptPrefix, instructions].filter(Boolean).join("\n\n") || undefined,
    promptSuffix: [overrides.promptSuffix, Skill.catalog(skills)].filter(Boolean).join("\n\n") || undefined,
  })
}

/** An agent with a fixed tool list gets the extra tools too; one with `"*"` already has them. */
function withTools(agent: Agent.Info, extra: Tool.Info[]): Agent.Info {
  return agent.tools === "*" ? agent : { ...agent, tools: [...agent.tools, ...extra.map((tool) => tool.name)] }
}

/** The expense assistant: the generic engine wired with this product's model, tools, prompt and policy. */
export function create(config: Config.Resolved, overrides: Overrides = {}) {
  const model =
    overrides.model ??
    RetryModel.wrap(
      OpenAIModel.create({
        apiKey: config.apiKey,
        baseURL: config.baseURL,
        model: config.model,
        maxTokens: config.info.maxTokens,
      }),
      config.info.retry,
    )
  const engine = Engine.create({
    model,
    agents: Agent.registry(ordered(agents(config, overrides), config.info.defaultAgent)),
    tools: Tool.registry(
      unique([
        ...Tools.all({
          workspaceDir: overrides.workspaceDir ?? config.workspaceDir,
          rates: overrides.rates ?? Rates.frankfurter(),
          weather: overrides.weather ?? Weather.openMeteo(),
        }),
        ...(overrides.tools ?? []),
      ]),
    ),
    store: overrides.store ?? SqliteStore.open(path.join(config.dataDir, "xone.db")),
    ruleset: overrides.ruleset ?? config.info.permission,
    permissionTimeoutMs: config.info.permissionTimeoutSeconds * 1000,
    compaction: config.info.compaction,
    toolOutputMaxChars: config.info.toolOutputMaxChars,
    repeatLimit: config.info.repeatLimit,
  })
  return { config, engine, chat: Chat.session(model) }
}
export type Assistant = ReturnType<typeof create>

function agents(config: Config.Resolved, overrides: Overrides) {
  const defined = [...Agents.all({ maxSteps: config.info.maxSteps }), ...(overrides.agents ?? [])]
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
