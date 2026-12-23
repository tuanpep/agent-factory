export * as Compaction from "./compaction"

import type { Model } from "./model"
import { Prompts } from "./prompts"

export const SUMMARY_PREFIX = "[Summary of earlier steps]"
const MIN_SUMMARY_CHARS = 40

type Measured = { tokens: number; messageCount: number }

/**
 * Shrinks the prompt once it is estimated to pass `triggerTokens`. First clears old tool result bodies to a
 * marker and only calls the model to summarize the oldest steps if the prompt is still over the trigger. Keeps
 * the system prompt, the task and the most recent `keepRecent` messages. The cut never separates an assistant
 * message from its tool results: the API rejects a tool message whose call is missing. An earlier summary is
 * summarized again and replaced, so summaries do not stack. A degenerate summary skips the summary and keeps the
 * history, with any cleared tool results still applied.
 *
 * `keep` is the index of a message that must survive word for word, such as the current task when earlier turns come
 * before it; `kept` says where it ended up. A summary call that would itself pass `maxRequestTokens` is not made.
 */
export async function compact(
  messages: Model.Message[],
  model: Model.Info,
  options: {
    triggerTokens: number
    keepRecent: number
    measured?: Measured
    signal?: AbortSignal
    keep?: number
    maxRequestTokens?: number
  },
): Promise<{ removed: number; messages: Model.Message[]; kept?: number } | undefined> {
  if (estimate(messages, options.measured) <= options.triggerTokens) return undefined
  const cut = boundary(messages, Math.max(2, messages.length - options.keepRecent))
  const inside = options.keep !== undefined && options.keep >= 2 && options.keep < cut
  const old = messages.slice(2, cut).filter((_, index) => index + 2 !== options.keep)
  const cleared = clearToolResults(messages, cut)
  const changed = cleared !== messages
  const adjusted = clearedMeasured(messages, cleared, options.measured)
  const unsummarized = changed ? { removed: 0, messages: cleared, ...keptAt(options.keep) } : undefined
  if (estimate(cleared, adjusted) <= options.triggerTokens)
    return { removed: 0, messages: cleared, ...keptAt(options.keep) }
  if (old.length < 2) return unsummarized

  const request: Model.Message[] = [
    { role: "system", content: Prompts.COMPACTION },
    { role: "user", content: JSON.stringify(cleared.slice(2, cut).filter((_, index) => index + 2 !== options.keep)) },
  ]
  if (options.maxRequestTokens !== undefined && estimate(request) > options.maxRequestTokens) return unsummarized
  const summary = await model.generate({ messages: request, signal: options.signal })
  const text = summary.message.content?.trim() ?? ""
  if (text.length < MIN_SUMMARY_CHARS) return unsummarized

  return {
    removed: old.length,
    messages: [
      ...cleared.slice(0, 2),
      { role: "user", content: `${SUMMARY_PREFIX}\n${text}` } satisfies Model.Message,
      ...(inside ? [cleared[options.keep!]!] : []),
      ...cleared.slice(cut),
    ],
    ...keptAt(options.keep === undefined || options.keep < 2 ? options.keep : inside ? 3 : options.keep - cut + 3),
  }
}

function keptAt(kept: number | undefined) {
  return kept === undefined ? {} : { kept }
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
