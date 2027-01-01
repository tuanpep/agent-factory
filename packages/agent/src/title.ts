export * as Title from "./title"

import type { Model } from "./model"
import { Prompts } from "./prompts"

export const MAX_LENGTH = 80
/** Only the start of a long task is read: it is enough to name the session. */
const TASK_MAX = 2000
/** Decoration a model wraps an answer in: quotes, markdown emphasis, list and heading marks. */
const LEADING_MARKS = /^[\s"'“”‘’`*#_-]+/
const TRAILING_MARKS = /[\s"'“”‘’`*_]+$/
/** Closing punctuation a title keeps out, including the full-width marks other languages use. */
const TRAILING_PUNCTUATION = /[.。?!？！:：;；…]+$/
const TITLE_LABEL = /^(?:session\s+)?title\s*:\s*/i

/** The title the model gives a session's first task, or undefined when the call fails or the reply is unusable. */
export async function generate(model: Model.Info, task: string, signal?: AbortSignal): Promise<string | undefined> {
  const response = await Promise.resolve()
    .then(() =>
      model.generate({
        messages: [
          { role: "system", content: Prompts.TITLE },
          { role: "user", content: task.slice(0, TASK_MAX) },
        ],
        signal,
      }),
    )
    .catch(() => undefined)
  if (!response || response.finishReason === "length" || response.message.toolCalls?.length) return undefined
  return clean(response.message.content ?? "")
}

/** The first usable line of a reply, without marks, an optional "Title:" label or closing punctuation. */
export function clean(reply: string): string | undefined {
  const title = reply
    .split("\n")
    .map((line) => cleanLine(line))
    .find((line) => line !== "")
  if (title === undefined) return undefined
  const cut = title.slice(0, MAX_LENGTH).trim()
  return cut === "" ? undefined : cut
}

/** Removes decoration from one line; empty when the line is only decoration or a label. */
function cleanLine(raw: string): string {
  return raw
    .replace(LEADING_MARKS, "")
    .replace(TITLE_LABEL, "")
    .replace(LEADING_MARKS, "")
    .replace(TRAILING_MARKS, "")
    .replace(TRAILING_PUNCTUATION, "")
    .replace(TRAILING_MARKS, "")
    .replace(/\s+/g, " ")
    .trim()
}
