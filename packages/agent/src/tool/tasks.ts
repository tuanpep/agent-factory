export * as TasksTool from "./tasks"

import { TaskList } from "@xone/contracts/task-list"
import { z } from "zod"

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
