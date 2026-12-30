export * as TaskTool from "./task"

import { z } from "zod"

import { Tool } from "../tool"

export const NAME = "task"

export const Mode = z.enum(["delegate", "handoff", "background"])
export type Mode = z.infer<typeof Mode>

/** What the engine needs to start a child run for one `task` call. */
export interface Call {
  /** The delegating run. */
  runID: string
  callID: string
  step: number
  /** The chosen agent's ID. The model picks by name. */
  agentID: string
  prompt: string
  /** Values for the chosen agent's declared input fields, not yet checked against them. */
  inputs?: Record<string, unknown>
  /**
   * `delegate` starts a fresh child run and waits for it; `handoff` lets the child continue the parent's session;
   * `background` starts a child run and returns at once.
   */
  mode: Mode
  signal?: AbortSignal
}

export interface Options {
  /** The agents the model may pick from. */
  agents: {
    id: string
    name: string
    description: string
    /** False when its terminal contract cannot stand in for the delegating agent's. */
    handoff?: boolean
    /** True when it may run beside the delegating run. */
    background?: boolean
    /** The agent's declared input schema. */
    inputs?: Record<string, unknown>
  }[]
  /** Runs the child to its end and returns what the model reads, or throws `Tool.Error`. */
  delegate: (call: Call) => Promise<string>
}

/** The `task` tool: hands a self-contained piece of work to another agent and returns its answer. */
export function create(options: Options): Tool.Info {
  const names = options.agents.map((agent) => agent.name)
  // Offered only when some agent may run so, so other rosters keep the same parameters.
  const background = options.agents.some((agent) => agent.background)
  const roster = options.agents
    .map((agent) => {
      const fields = agent.inputs ? ` Declared input fields (JSON Schema): ${JSON.stringify(agent.inputs)}` : ""
      const stays = agent.handoff === false ? " Cannot take over this conversation: use 'delegate'." : ""
      const waits = background && !agent.background ? " Cannot run in the background." : ""
      return `- ${agent.name}: ${agent.description}${fields}${stays}${waits}`
    })
    .join("\n")
  const base = z.strictObject({
    agent: z.enum(names, { error: `must be one of: ${names.join(", ")}` }),
    description: z.string().describe("A few words naming the task, for people watching."),
    prompt: z.string().describe("The full task for the agent."),
    mode: (background ? Mode : Mode.exclude(["background"]))
      .nullish()
      .describe("'handoff' continues this session with the agent; defaults to 'delegate'."),
  })
  // Offered only when some agent declares input fields, so other rosters keep the same parameters.
  const input = options.agents.some((agent) => agent.inputs)
    ? base.extend({
        inputs: z
          .string()
          .nullish()
          .describe("A JSON object with the agent's declared input fields, only for an agent that lists them."),
      })
    : base
  return Tool.define({
    name: NAME,
    description: [
      "Delegate a self-contained task to another agent and get its final answer back.",
      "The agent starts with no memory of this conversation, so the prompt must hold everything it needs.",
      "With mode 'handoff', the agent continues this session in your place and your run ends with its answer.",
      ...(background
        ? [
            "With mode 'background', you get the run ID at once and go on. The answer arrives before a later step, and you cannot finish without it.",
          ]
        : []),
      "Use it for work that is separate from your own steps; do small things yourself.",
      "Agents you may use:",
      roster,
    ].join("\n"),
    input: input as typeof base & z.ZodType<{ inputs?: string | null }>,
    resources: (input) => [input.agent],
    execute: (input, context) =>
      options.delegate({
        runID: context.runID,
        callID: context.callID,
        step: context.step,
        agentID: options.agents.find((agent) => agent.name === input.agent)!.id,
        prompt: input.prompt,
        ...(input.inputs ? { inputs: object(input.inputs) } : {}),
        mode: input.mode ?? "delegate",
        signal: context.signal,
      }),
  })
}

function object(json: string): Record<string, unknown> {
  const value = z.record(z.string(), z.unknown()).safeParse(parse(json))
  if (!value.success) throw new Tool.Error("'inputs' must be a JSON object.")
  return value.data
}

function parse(json: string): unknown {
  try {
    return JSON.parse(json)
  } catch {
    return undefined
  }
}
