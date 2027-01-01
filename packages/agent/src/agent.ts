export * as Agent from "./agent"

import type { Provider } from "@xone/contracts/provider"
import type { ProviderSwitch } from "@xone/contracts/provider-switch"
import type { Agent as AgentContract } from "@xone/contracts/agent"
import type { AgentSpec } from "@xone/contracts/agent-spec"
import type { Inputs } from "@xone/contracts/inputs"
import type { Memory } from "@xone/contracts/memory"
import type { Permission } from "@xone/contracts/permission"
import type { Run } from "@xone/contracts/run"
import type { Presentation } from "@xone/contracts/presentation"
import type { Transform } from "@xone/contracts/transform"
import type { Toolbox } from "@xone/contracts/toolbox"

import type { Completion } from "./completion"
import type { Guard } from "./guard"
import type { Tool } from "./tool"

/** Limits for one run of the agent. A run that passes one ends as `budget_exceeded`. */
export interface Budget {
  maxTokens?: number
  /** US-dollar cost limit for the run. */
  maxCost?: number
}

/** An agent is data: a prompt, the tools it may use, and limits. The engine runs any of them. */
export interface Info {
  /** Unique and stable: runs, sessions and saved approvals refer to it, so a rename breaks nothing. */
  id: string
  /** Unique. What people and the delegating model see. */
  name: string
  /** What the agent is for: shown to people and to agents choosing whom to delegate to. */
  description: string
  prompt: string
  /** Parts of `prompt` that the context inspector accounts apart from the other instructions. */
  promptSections?: {
    category: "skills" | "knowledge"
    text: string
    /** The knowledge bases `text` names, so a run can name only those its account may read. */
    bases?: { id: string; name: string; description: string }[]
  }[]
  /** The tools this agent may call. */
  tools: Tool.Info[]
  /** Hidden tools activated through `tool_search` on demand. */
  deferred?: Tool.Info[]
  /** Rules layered over the engine's base ruleset: for the keys they set, these win. */
  permission?: Permission.Ruleset
  /** Tools whose `always` reply counts as `once`: never saved, never granted for the rest of the run. */
  noRemember?: string[]
  /** Long-term memory scope and read-only switch for the agent. */
  memory?: Memory.Settings
  /** Gives runs of a session its task list and the `update_tasks` tool. */
  taskList?: boolean
  /** Knowledge base IDs the agent's knowledge tools may search. */
  knowledgeBases?: string[]
  maxSteps: number
  mode: AgentContract.Mode
  /** The Studio-managed model provider this agent selects; unset uses the platform default model. */
  provider?: string
  /** The model this agent uses from its provider; unset uses the provider's first model. */
  model?: string
  /** Reasoning effort, for a model that lists the level. */
  effort?: Provider.Effort
  /** Thinking token budget, for a model that takes one. */
  thinkingBudget?: number
  /** Most tokens of one model reply; unset uses the platform setting. */
  maxOutputTokens?: number
  /** Backup provider models, tried in order when the selected one cannot answer. */
  fallbacks?: { provider: string; model: string }[]
  /** The alternatives of an approved provider switch, in the order tried. Never together with `fallbacks`. */
  approvedSwitch?: { alternatives: ProviderSwitch.Alternative[] }
  budget?: Budget
  /** IDs of the agents this one may delegate to through the `task` tool. */
  subagents?: string[]
  /** How many child runs one run of this agent may start. Unset leaves only the step and budget limits. */
  maxDelegations?: number
  /** Declared input contract: a field schema and/or accepted files. */
  input?: Inputs.Spec
  /** Declared output contract: a machine result schema and/or expected workspace files. */
  output?: AgentSpec.Output
  /** The agent, prompt, skill, policy and guardrail versions compiled into this agent, recorded on its runs. */
  parts?: Run.PartPin[]
  /** The saved draft or published version this was compiled from; set by registries that version agents. */
  target?: Run.Target
  /** The delegation targets resolved together with this agent. Without them the registry is asked when delegating. */
  children?: readonly Info[]
  /** Resolved content guardrails applied to this agent's runs, in evaluation order. */
  guards?: readonly Guard.Guard[]
  /** Declarative changes to what this agent's runs read, send and return. */
  transforms?: readonly Transform.Info[]
  /** What an answer of this agent's runs must meet before it is published. Unset when the policy is off. */
  completion?: Completion.Rules
  /**
   * Turns a finished model reply into a stored presentation and a Markdown fallback. Undefined keeps the reply as
   * the text answer. Set by registries for agents that opt in.
   */
  presentAnswer?: (answer: string) => { presentation: Presentation.Info; answer: string } | undefined
  /**
   * Picks this run's prompt and model from facts about it, returning the given agent with only those replaced. It
   * throws when the selection is not approved. Set by registries for agents that declare routing.
   */
  route?: (agent: Info, facts: RouteFacts) => Promise<Info>
  /** The choice `route` made, recorded on the run. */
  routed?: Run.Route
}

/** What routing may read: who the run is for and where it came from, as the server knows them, and its inputs. */
export interface RouteFacts {
  userID?: string
  origin?: Run.Origin
  inputs?: Record<string, unknown>
}

export type Input = Omit<Info, "id" | "maxSteps" | "mode"> & Partial<Pick<Info, "id" | "maxSteps" | "mode">>

export const DEFAULT_MAX_STEPS = 10

/** An agent defined in code (tests) has no stored ID, so its name is its ID. */
export function define(input: Input): Info {
  return {
    ...input,
    id: input.id ?? input.name,
    maxSteps: input.maxSteps ?? DEFAULT_MAX_STEPS,
    mode: input.mode ?? "primary",
  }
}

export type RecoveryErrors = { path: (string | number)[]; message: string }[]
export type Recovery = Info | { errors: RecoveryErrors }

export interface Registry {
  get(id: string): Info | undefined
  list(): Info[]
  /** The first agent that takes tasks from people. Undefined while there is none. */
  default(): Info | undefined
  /** Recompiles a stored run's pinned dependencies when the registry supports pins. */
  recover?(input: {
    id: string
    agentID: string
    pins?: Toolbox.ToolPin[]
    parts?: Run.PartPin[]
    snapshot?: Run.Snapshot
    userID?: string
    origin?: Run.Origin
    inputs?: Record<string, unknown>
  }): Recovery | Promise<Recovery> | undefined
}

/** Throws on duplicate IDs or names, and when no agent can take a task from a person. */
export function registry(agents: Info[]) {
  const byID = new Map(agents.map((agent) => [agent.id, agent]))
  if (byID.size !== agents.length) throw new globalThis.Error("Duplicate agent IDs")
  if (new Set(agents.map((agent) => agent.name)).size !== agents.length) {
    throw new globalThis.Error("Duplicate agent names")
  }
  const first = agents.find((agent) => agent.mode !== "subagent")
  if (!first) throw new globalThis.Error("At least one agent must have mode 'primary' or 'all'")

  return {
    get: (id: string) => byID.get(id),
    list: () => [...agents],
    default: () => first,
  } satisfies Registry
}
