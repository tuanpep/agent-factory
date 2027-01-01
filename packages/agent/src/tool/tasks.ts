export * as TasksTool from "./tasks"

import { TaskList } from "@xone/contracts/task-list"
import { z } from "zod"

import type { Guard } from "../guard"
import { Screen } from "../screen"
import { Tool } from "../tool"

export const NAME = "update_tasks"

/** What a call writes: the whole list. Who wrote it, its taint and its revision are never the model's to say. */
export const Input = z.object({
  objective: z.string().max(TaskList.OBJECTIVE_CHARS).describe("What the conversation is working towards."),
  items: z
    .array(
      z.object({
        text: z.string().max(TaskList.ITEM_CHARS),
        status: TaskList.Status,
      }),
    )
    .max(TaskList.MAX_ITEMS)
    .describe("Every task, in order. This replaces the stored list."),
})
export type Input = z.infer<typeof Input>

/** A list as it may be saved and shown, or why it may not be. `findings` are what the guards reported either way. */
export type Screened = { findings: Guard.Finding[] } & ({ value: Input } | { refusal: string; trip: boolean })

/**
 * The guards of `stage` over a list's text (`output` for the agent's, `input` for a person's), then known secrets, then
 * its limits again, since a redaction can lengthen it.
 */
export async function screen(
  policy: Screen.Policy,
  list: Input,
  stage: "input" | "output",
  context: Screen.Context,
): Promise<Screened> {
  const guards = policy.guards.filter((guard) => guard.stages.includes(stage) && !guard.answerOnly)
  const raw = JSON.stringify({ objective: list.objective, items: list.items })
  const outcome: Guard.Outcome = guards.length
    ? await Screen.json(policy, guards, stage, raw, context)
    : { action: "allow", content: raw, findings: [] }
  const { findings } = outcome
  if (outcome.action === "block" || outcome.action === "trip")
    return {
      findings,
      refusal: `Blocked by guardrail: ${findings.at(-1)?.reason ?? "Blocked by a guardrail."}`,
      trip: outcome.action === "trip",
    }
  const checked = Input.safeParse(parse(Screen.secrets(policy, outcome.content)))
  return checked.success
    ? { findings, value: checked.data }
    : { findings, refusal: "The task list was not recorded: redacting it broke its limits.", trip: false }
}

function parse(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

/**
 * The `update_tasks` tool. It saves nothing itself: `asked` takes what the call wants stored, and the loop screens,
 * saves and answers it.
 */
export function create(asked: (callID: string, input: Input) => void): Tool.Info {
  return Tool.define({
    name: NAME,
    effect: "read",
    trust: "trusted",
    keepResult: false,
    description: [
      "Keep the objective and task list of this conversation, which stay across messages and restarts.",
      "Send the whole list each time: it replaces the stored one. Mark tasks doing or done as you go, and dropped",
      "rather than removed when no longer needed. A save is refused when the list changed since you last saw it.",
      "Call it at most once per reply.",
    ].join(" "),
    input: Input,
    async execute(input, context) {
      asked(context.callID, input)
      return ""
    },
  })
}
