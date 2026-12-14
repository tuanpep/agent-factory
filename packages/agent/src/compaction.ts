export * as Compaction from "./compaction"

import type { Model } from "./model"
import { Prompts } from "./prompts"

const SUMMARY_PREFIX = "[Summary of earlier steps]"
const MIN_SUMMARY_CHARS = 40

type Measured = { tokens: number; messageCount: number }

/**
 * Replaces the oldest steps with a summary once the prompt is estimated to pass `triggerTokens`. Keeps the
 * system prompt, the task and the most recent `keepRecent` messages. The cut never separates an assistant
 * message from its tool results: the API rejects a tool message whose call is missing. An earlier summary is
 * summarized again and replaced, so summaries do not stack. A degenerate summary leaves the history alone.
 */
export async function compact(
  messages: Model.Message[],
  model: Model.Info,
  options: { triggerTokens: number; keepRecent: number; measured?: Measured; signal?: AbortSignal },
): Promise<{ removed: number; messages: Model.Message[] } | undefined> {
  if (estimate(messages, options.measured) <= options.triggerTokens) return undefined
  const cut = boundary(messages, Math.max(2, messages.length - options.keepRecent))
  const old = messages.slice(2, cut)
  if (old.length < 2) return undefined

  const summary = await model.generate({
    messages: [
      { role: "system", content: Prompts.COMPACTION },
      { role: "user", content: JSON.stringify(old) },
    ],
    signal: options.signal,
  })
  const text = summary.message.content?.trim() ?? ""
  if (text.length < MIN_SUMMARY_CHARS) return undefined

  return {
    removed: old.length,
    messages: [
      ...messages.slice(0, 2),
      { role: "user", content: `${SUMMARY_PREFIX}\n${text}` } satisfies Model.Message,
      ...messages.slice(cut),
    ],
  }
}

/** Prompt size in tokens: the last measured size plus chars/4 of what came after it, or chars/4 of everything. */
export function estimate(messages: Model.Message[], measured?: Measured): number {
  return measured ? measured.tokens + chars(messages.slice(measured.messageCount)) : chars(messages)
}

function chars(messages: Model.Message[]) {
  return messages.length === 0 ? 0 : Math.ceil(JSON.stringify(messages).length / 4)
}

/** Moves a cut back until it starts a step rather than landing on a tool result. */
function boundary(messages: Model.Message[], cut: number): number {
  if (cut <= 2 || messages[cut]?.role !== "tool") return cut
  return boundary(messages, cut - 1)
}
