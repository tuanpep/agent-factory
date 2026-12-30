export * as Compaction from "./compaction"

import type { Model } from "./model"
import { Prompts } from "./prompts"

export const SUMMARY_PREFIX = "[Summary of earlier steps]"
const MIN_SUMMARY_CHARS = 40
/** The trigger when neither a setting nor a recorded context window gives one. */
export const DEFAULT_TRIGGER_TOKENS = 24_000
/** The share of a window's room for the prompt that is filled before compacting; the rest covers chars/4 error. */
const TRIGGER_SHARE = 0.7

/** The configured trigger, or else a share of `room`: the model's context window less what is kept for the reply. */
export function triggerFor(configured: number | undefined, room: number | undefined): number {
  if (configured !== undefined) return configured
  return room === undefined ? DEFAULT_TRIGGER_TOKENS : Math.max(0, Math.floor(room * TRIGGER_SHARE))
}

type Measured = { tokens: number; messageCount: number }

/**
 * Shrinks the prompt once it is estimated to pass `triggerTokens`. First clears old tool result bodies to a
 * marker and only calls the model to summarize the oldest steps if the prompt is still over the trigger. Keeps
 * the system prompt, the task and the most recent `keepRecent` messages. The cut never separates an assistant
 * message from its tool results: the API rejects a tool message whose call is missing. An earlier summary is
 * summarized again and replaced, so summaries do not stack. A degenerate summary, or one without the sections of
 * `Prompts.SUMMARY_SECTIONS`, skips the summary and keeps the history, with any cleared tool results still applied.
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
    /** What takes a result's place once cleared. Called in order, only for results about to be cleared. */
    clear?: (message: Model.ToolMessage, tool: string | undefined) => Promise<Model.ToolMessage>
  },
): Promise<{ removed: number; messages: Model.Message[]; kept?: number } | undefined> {
  if (estimate(messages, options.measured) <= options.triggerTokens) return undefined
  const cut = boundary(messages, Math.max(2, messages.length - options.keepRecent))
  const inside = options.keep !== undefined && options.keep >= 2 && options.keep < cut
  const old = messages.slice(2, cut).filter((_, index) => index + 2 !== options.keep)
  const cleared = await clearToolResults(messages, cut, options.clear)
  const kept = withoutStaleReasoning(messages, cleared)
  const changed = kept !== messages
  const adjusted = clearedMeasured(messages, kept, options.measured)
  const unsummarized = changed ? { removed: 0, messages: kept, ...keptAt(options.keep) } : undefined
  if (estimate(kept, adjusted) <= options.triggerTokens) return { removed: 0, messages: kept, ...keptAt(options.keep) }
  if (old.length < 2) return unsummarized

  const request: Model.Message[] = [
    { role: "system", content: Prompts.COMPACTION },
    { role: "user", content: JSON.stringify(kept.slice(2, cut).filter((_, index) => index + 2 !== options.keep)) },
  ]
  if (options.maxRequestTokens !== undefined && estimate(request) > options.maxRequestTokens) return unsummarized
  const summary = await model.generate({ messages: request, signal: options.signal })
  const text = summary.message.content?.trim() ?? ""
  // A cut-off or refused summary would silently replace history with part of it, or with none.
  if (summary.finishReason === "length" || summary.refusal !== undefined || text.length < MIN_SUMMARY_CHARS)
    return unsummarized
  if (!Prompts.SUMMARY_SECTIONS.every((name) => new RegExp(`^#{1,6}[ \\t]*\\**${name}\\b`, "im").test(text)))
    return unsummarized

  return {
    removed: old.length,
    messages: withoutStaleReasoning(messages, [
      ...kept.slice(0, 2),
      { role: "user", content: `${SUMMARY_PREFIX}\n${text}` } satisfies Model.Message,
      ...(inside ? [kept[options.keep!]!] : []),
      ...kept.slice(cut),
    ]),
    ...keptAt(options.keep === undefined || options.keep < 2 ? options.keep : inside ? 3 : options.keep - cut + 3),
  }
}

/**
 * Drops Claude thinking blocks from every assistant message. Call it when no original prefix is intact enough to keep any of them.
 */
export function withoutReasoning(messages: readonly Model.Message[]): Model.Message[] {
  const next = messages.map((message) => (message.role === "assistant" ? dropReasoning(message) : message))
  return next.some((message, index) => message !== messages[index]) ? next : (messages as Model.Message[])
}

/**
 * Claude thinking on an assistant reply belongs to the exact conversation prefix that produced it. Once a
 * rewrite moves or changes anything before a message, echoing it back fails the provider's prefix checks,
 * so drop it from every assistant message whose original prefix no longer precedes it unchanged.
 */
export function withoutStaleReasoning(
  original: readonly Model.Message[],
  messages: readonly Model.Message[],
): Model.Message[] {
  const origins = new Map(original.map((message, index) => [message, index] as const))
  let changed = false
  const next = messages.map((message, position) => {
    if (message.role !== "assistant") return message
    const origin = origins.get(message)
    const intact =
      origin === position &&
      messages.slice(0, position).every((earlier, index) => sameMessage(earlier, original[index]!))
    if (intact) return message
    const stripped = dropReasoning(message)
    if (stripped !== message) changed = true
    return stripped
  })
  return changed ? next : (messages as Model.Message[])
}

/** Whether a reply carries Claude thinking, which is bound to the conversation before it. */
export function hasThinking(message: Model.Message): message is Model.AssistantMessage {
  return message.role === "assistant" && message.extraContent?.thinking !== undefined
}

/** Gemini thought signatures and other providers' fields are not prefix-bound, and some are required: they stay. */
function dropReasoning(message: Model.AssistantMessage): Model.AssistantMessage {
  if (!hasThinking(message)) return message
  const { extraContent, ...reply } = message
  const { thinking: _, ...rest } = extraContent!
  return Object.keys(rest).length ? { ...reply, extraContent: rest } : reply
}

function sameMessage(left: Model.Message, right: Model.Message) {
  return left === right || JSON.stringify(left) === JSON.stringify(right)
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

/** Replaces tool result bodies older than `cut` with a cleared marker, keeping the call pairing intact. */
async function clearToolResults(
  messages: Model.Message[],
  cut: number,
  clear: (message: Model.ToolMessage, tool: string | undefined) => Promise<Model.ToolMessage> = async (message) => ({
    ...message,
    content: Prompts.CLEARED_TOOL_RESULT,
  }),
): Promise<Model.Message[]> {
  const next: Model.Message[] = []
  const names = new Map<string, string>()
  let changed = false
  // In order: what is kept first counts first against the run's limit.
  for (const [index, message] of messages.entries()) {
    if (message.role === "assistant") message.toolCalls?.forEach((call) => names.set(call.id, call.name))
    const due = index >= 2 && index < cut && message.role === "tool" && !isCleared(message)
    next.push(due ? await clear(message, names.get(message.callID)) : message)
    changed ||= due
  }
  return changed ? next : messages
}

function isCleared(message: Model.ToolMessage) {
  return (
    message.content === Prompts.CLEARED_TOOL_RESULT ||
    (message.resultID !== undefined && message.content === Prompts.clearedResult(message.resultID))
  )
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
