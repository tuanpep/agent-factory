export * as TaskTool from "./task"

import { z } from "zod"

import { Tool } from "../tool"

export const NAME = "task"

/** What the engine needs to start a child run for one `task` call. */
export interface Call {
  /** The delegating run. */
  runID: string
  callID: string
  step: number
  /** The chosen agent's ID. The model picks by name. */
  agentID: string
  prompt: string
  signal?: AbortSignal
}

export interface Options {
  /** The agents the model may pick from. */
  agents: { id: string; name: string; description: string }[]
  /** Runs the child to its end and returns what the model reads, or throws `Tool.Error`. */
  delegate: (call: Call) => Promise<string>
}

/** The `task` tool: hands a self-contained piece of work to another agent and returns its answer. */
export function create(options: Options): Tool.Info {
  const names = options.agents.map((agent) => agent.name)
  const roster = options.agents.map((agent) => `- ${agent.name}: ${agent.description}`).join("\n")
  return Tool.define({
    name: NAME,
    description: [
      "Delegate a self-contained task to another agent and get its final answer back.",
      "The agent starts with no memory of this conversation, so the prompt must hold everything it needs.",
      "Use it for work that is separate from your own steps; do small things yourself.",
      "Agents you may use:",
      roster,
    ].join("\n"),
    parameters: {
      type: "object",
      properties: {
        agent: { type: "string", enum: names },
        description: { type: "string", description: "A few words naming the task, for people watching." },
        prompt: { type: "string", description: "The full task for the agent." },
      },
      required: ["agent", "description", "prompt"],
      additionalProperties: false,
    },
    input: z.object({
      agent: z.string().refine((value) => names.includes(value), { message: `must be one of: ${names.join(", ")}` }),
      description: z.string(),
      prompt: z.string(),
    }),
    resources: (input) => [input.agent],
    execute: (input, context) =>
      options.delegate({
        runID: context.runID,
        callID: context.callID,
        step: context.step,
        agentID: options.agents.find((agent) => agent.name === input.agent)!.id,
        prompt: input.prompt,
        signal: context.signal,
      }),
  })
}
