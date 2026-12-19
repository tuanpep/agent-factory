export * as Compaction from "./compaction"

import type { Model } from "./model"
import { Prompts } from "./prompts"

const SUMMARY_PREFIX = "[Summary of earlier steps]"
const MIN_SUMMARY_CHARS = 40

type Measured = { tokens: number; messageCount: number }

/**
 * Shrinks the prompt once it is estimated to pass `triggerTokens`. First clears old tool result bodies to a
 * marker and only calls the model to summarize the oldest steps if the prompt is still over the trigger. Keeps
 * the system prompt, the task and the most recent `keepRecent` messages. The cut never separates an assistant
 * message from its tool results: the API rejects a tool message whose call is missing. An earlier summary is
 * summarized again and replaced, so summaries do not stack. A degenerate summary skips the summary and keeps the
 * history, with any cleared tool results still applied.
 */
export async function compact(
  messages: Model.Message[],
  model: Model.Info,
  options: { triggerTokens: number; keepRecent: number; measured?: Measured; signal?: AbortSignal },
): Promise<{ removed: number; messages: Model.Message[] } | undefined> {
  if (estimate(messages, options.measured) <= options.triggerTokens) return undefined
  const cut = boundary(messages, Math.max(2, messages.length - options.keepRecent))
  const old = messages.slice(2, cut)
  const cleared = clearToolResults(messages, cut)
  const changed = cleared !== messages
  const adjusted = clearedMeasured(messages, cleared, options.measured)
  if (estimate(cleared, adjusted) <= options.triggerTokens) return { removed: 0, messages: cleared }
  if (old.length < 2) return changed ? { removed: 0, messages: cleared } : undefined

  const summary = await model.generate({
    messages: [
      { role: "system", content: Prompts.COMPACTION },
      { role: "user", content: JSON.stringify(cleared.slice(2, cut)) },
    ],
    signal: options.signal,
  })
  const text = summary.message.content?.trim() ?? ""
  if (text.length < MIN_SUMMARY_CHARS) return changed ? { removed: 0, messages: cleared } : undefined

  return {
    removed: old.length,
    messages: [
      ...cleared.slice(0, 2),
      { role: "user", content: `${SUMMARY_PREFIX}\n${text}` } satisfies Model.Message,
      ...cleared.slice(cut),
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

/** Replaces tool result bodies older than `cut` with the cleared marker, keeping the call pairing intact. */
function clearToolResults(messages: Model.Message[], cut: number): Model.Message[] {
  const next = messages.map((message, index) =>
    index >= 2 && index < cut && message.role === "tool" && message.content !== Prompts.CLEARED_TOOL_RESULT
      ? { ...message, content: Prompts.CLEARED_TOOL_RESULT }
      : message,
  )
  return next.some((message, index) => message !== messages[index]) ? next : messages
}

/** Lowers the measured prefix by the chars/4 saved by clearing; tail chars are already recomputed by `estimate`. */
function clearedMeasured(
  original: Model.Message[],
  cleared: Model.Message[],
  measured?: Measured,
): Measured | undefined {
  if (!measured) return undefined
  const end = Math.min(measured.messageCount, original.length)
  const saved = chars(original.slice(0, end)) - chars(cleared.slice(0, end))
  return { ...measured, tokens: Math.max(0, measured.tokens - saved) }
}

/** Moves a cut back until it starts a step rather than landing on a tool result. */
function boundary(messages: Model.Message[], cut: number): number {
  if (cut <= 2 || messages[cut]?.role !== "tool") return cut
  return boundary(messages, cut - 1)
}
