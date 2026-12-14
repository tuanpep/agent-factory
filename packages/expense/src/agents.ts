export * as Agents from "./agents"

import { Agent } from "@xone/agent/agent"

import { Prompt } from "./prompt"

export const EXPENSE = "expense"

/** The agents this product ships. `maxSteps` is the config's default step limit. */
export function all(options: { maxSteps: number }): Agent.Info[] {
  return [
    Agent.define({
      name: EXPENSE,
      description: "Reads receipts from the workspace, converts them with live rates and writes expense reports.",
      prompt: Prompt.SYSTEM,
      tools: "*",
      maxSteps: options.maxSteps,
    }),
  ]
}
