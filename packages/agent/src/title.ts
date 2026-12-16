export * as Title from "./title"

import type { Model } from "./model"
import { Prompts } from "./prompts"

export const MAX_LENGTH = 80
/** Only the start of a long task is read: it is enough to name the session. */
const TASK_MAX = 2000

/** The title the model gives a session's first task, or undefined when the call fails or the reply is unusable. */
export async function generate(model: Model.Info, task: string, signal?: AbortSignal): Promise<string | undefined> {
  const response = await model
    .generate({
      messages: [
        { role: "system", content: Prompts.TITLE },
        { role: "user", content: task.slice(0, TASK_MAX) },
      ],
      signal,
    })
    .catch(() => undefined)
  return response?.message.toolCalls?.length ? undefined : clean(response?.message.content ?? "")
}

/** The first line of a reply, without quotes, markdown marks or a closing full stop. Undefined when nothing is left. */
export function clean(reply: string): string | undefined {
  const title = (reply.split("\n").find((line) => line.trim() !== "") ?? "")
    .replace(/^\s*(title\s*:\s*)?/i, "")
    .replace(/^[\s"'“”‘’`*#_-]+|[\s"'“”‘’`*_]+$/g, "")
    .replace(/[.。]+$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_LENGTH)
    .trim()
  return title === "" ? undefined : title
}
