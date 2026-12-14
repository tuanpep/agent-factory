export * as PlanMode from "./plan"

import { z } from "zod"

import type { Hooks } from "../hooks"
import { Tool } from "../tool"

export const SUBMIT = "submit_plan"

export interface Options {
  /** True for tools that change nothing. Those stay available while planning. */
  readOnly: (toolName: string) => boolean
}

/**
 * Plan mode: until a person approves a plan, the agent may only use read-only tools.
 *
 * Use: add `plan.tools` to the agent's tools, put `submit_plan: "ask"` in its permission rules and add `plan.hook`
 * to its hooks:
 *
 * ```ts
 * const plan = PlanMode.create({ readOnly: (name) => tools.get(name)?.readOnly === true })
 * Agent.define({ ..., tools: [..., "submit_plan"], permission: { submit_plan: "ask" }, hooks: [plan.hook] })
 * ```
 *
 * Any other tool is denied with a message that tells the model to call `submit_plan` first. The approval goes
 * through the normal permission flow: when the call executes it was approved, and the run switches to approved.
 * A rejected plan gets the loop's usual rejection message and the run stays in plan mode. State is kept per run.
 */
export function create(options: Options): { hook: Hooks.Info; tools: Tool.Info[] } {
  const approved = new Set<string>()

  const hook: Hooks.Info = {
    name: "plan-mode",
    beforeTool(call, context) {
      if (approved.has(context.runID) || call.name === SUBMIT || options.readOnly(call.name)) return
      return {
        action: "deny",
        message: `Plan mode: '${call.name}' changes things. Investigate with read-only tools, then call ${SUBMIT} with your plan and wait for approval.`,
      }
    },
    onRunEnd(context) {
      approved.delete(context.runID)
    },
  }

  const submit = Tool.define({
    name: SUBMIT,
    description:
      "Submit your plan for approval before you change anything. Until it is approved only read-only tools work.",
    parameters: {
      type: "object",
      properties: { plan: { type: "string", description: "The steps you will take, in order." } },
      required: ["plan"],
      additionalProperties: false,
    },
    input: z.object({ plan: z.string() }),
    resources: () => ["plan"],
    async execute(_input, context) {
      approved.add(context.runID)
      return "Plan approved. Carry it out."
    },
  })

  return { hook, tools: [submit] }
}
