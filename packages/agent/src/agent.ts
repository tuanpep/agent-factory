export * as Agent from "./agent"

import type { Agent as AgentContract } from "@xone/contracts/agent"
import type { Permission } from "@xone/contracts/permission"
import type { z } from "zod"

import type { Hooks } from "./hooks"

/** A typed final answer: the agent gets a `finish` tool with these parameters, and the run ends when it succeeds. */
export interface Output {
  /** Validates the `finish` arguments. Failures go back to the model. */
  schema: z.ZodType
  /** Strict-mode JSON Schema for the `finish` tool. */
  parameters: Record<string, unknown>
  /** Shown to the model as the `finish` tool's description. */
  description?: string
}

/** Limits for one run of the agent. A run that passes one ends as `budget_exceeded`. */
export interface Budget {
  maxTokens?: number
  /** Needs a price for the agent's model in the engine's `pricing`. */
  maxCostUsd?: number
}

/** An agent is data: a prompt, the tools it may use, and limits. The engine runs any of them. */
export interface Info {
  /** Unique key. Runs record it. */
  name: string
  /** What the agent is for: shown to people and, later, to agents choosing whom to delegate to. */
  description: string
  prompt: string
  /** Names from the engine's tool pool, or `"*"` for all of them. */
  tools: string[] | "*"
  /** Rules layered over the engine's base ruleset: for the keys they set, these win. */
  permission?: Permission.Ruleset
  /** A key of the engine's `models`. The engine's default model when unset. */
  model?: string
  maxSteps: number
  mode: AgentContract.Mode
  output?: Output
  budget?: Budget
  /** Run after the engine's own hooks. */
  hooks?: Hooks.Info[]
  /** Agents this one may delegate to through the `task` tool. */
  subagents?: string[]
}

export type Input = Omit<Info, "maxSteps" | "mode"> & Partial<Pick<Info, "maxSteps" | "mode">>

export const DEFAULT_MAX_STEPS = 10

export function define(input: Input): Info {
  return { ...input, maxSteps: input.maxSteps ?? DEFAULT_MAX_STEPS, mode: input.mode ?? "primary" }
}

export interface Registry {
  get(name: string): Info | undefined
  list(): Info[]
  /** The first agent that takes tasks from people. */
  default(): Info
}

/** Throws on duplicate names, and when no agent can take a task from a person. */
export function registry(agents: Info[]): Registry {
  const byName = new Map(agents.map((agent) => [agent.name, agent]))
  if (byName.size !== agents.length) throw new globalThis.Error("Duplicate agent names")
  const first = agents.find((agent) => agent.mode !== "subagent")
  if (!first) throw new globalThis.Error("At least one agent must have mode 'primary' or 'all'")

  return {
    get: (name) => byName.get(name),
    list: () => [...agents],
    default: () => first,
  }
}
