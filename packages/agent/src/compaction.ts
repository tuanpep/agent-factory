export * as Compaction from "./compaction"

import { Model } from "./model"
import { Prompts } from "./prompts"

export const SUMMARY_PREFIX = "[Summary of earlier steps]"
const MIN_SUMMARY_CHARS = 40
/** The trigger when neither a setting nor a recorded context window gives one. */
export const DEFAULT_TRIGGER_TOKENS = 24_000
/** The share of a window's room for the prompt that is filled before compacting; the rest covers chars/4 error. */
const TRIGGER_SHARE = 0.7
/** Start preparing a summary once the prompt reaches this share of the trigger, so the run need not wait at it. */
export const PREPARE_SHARE = 0.8
/** A split message is read in pieces of at least this many characters, or a quarter as many as a call has tokens. */
const MIN_PIECE_CHARS = 200

/** The configured trigger, or else a share of `room`: the model's context window less what is kept for the reply. */
export function triggerFor(configured: number | undefined, room: number | undefined): number {
  if (configured !== undefined) return configured
  return room === undefined ? DEFAULT_TRIGGER_TOKENS : Math.max(0, Math.floor(room * TRIGGER_SHARE))
}

/** The size at which a summary is prepared, before the trigger itself. */
export function prepareAt(triggerTokens: number): number {
  return Math.floor(triggerTokens * PREPARE_SHARE)
}

/** A summary written ahead of the trigger, bound to the messages it covers. */
export type Prepared = { summary: string; covered: string }

type Measured = { tokens: number; messageCount: number }

/**
 * Shrinks the prompt once it is estimated to pass `triggerTokens`. First replaces the old tool results that `clear`
 * can give a way to read again; one it returns unchanged stays word for word. Only if the prompt is still over the
 * trigger are the oldest steps summarized, from the results themselves and not their markers. Keeps the system
 * prompt, the task and the most recent `keepRecent` messages. The cut never separates an assistant message from its
 * tool results: the API rejects a tool message whose call is missing. An earlier summary is summarized again and
 * replaced, so summaries do not stack. A degenerate summary, or one without the sections of
 * `Prompts.SUMMARY_SECTIONS`, skips the summary and keeps the history, with any cleared tool results still applied.
 *
 * `keep` is the index of a message that must survive word for word, such as the current task when earlier turns come
 * before it; `kept` says where it ended up. Task list notices are neither summarized nor kept in a rewritten history:
 * the caller appends the current list again. No summary call passes `maxRequestTokens`: what does not fit one call is
 * summarized in parts, oldest first, each merged into the summary of those before it.
 */
type CompactOptions = {
  triggerTokens: number
  keepRecent: number
  measured?: Measured
  signal?: AbortSignal
  keep?: number
  maxRequestTokens?: number
  /**
   * What takes a result's place once it can be read again, or the result itself when it cannot: the default. Called
   * in order, only for results not yet cleared.
   */
  clear?: (message: Model.ToolMessage, tool: string | undefined) => Promise<Model.ToolMessage>
  /** A result cleared earlier, as the summarizer is to read it. */
  restore?: (message: Model.ToolMessage, tool: string | undefined) => Promise<Model.ToolMessage>
  /** Checks the summary of one part before the next call is handed it. */
  screen?: (summary: string) => Promise<string>
  /** A summary prepared earlier. Used only when it still covers the same messages. */
  prepared?: Prepared
}

export async function compact(
  messages: Model.Message[],
  model: Model.Info,
  options: CompactOptions,
): Promise<{ removed: number; messages: Model.Message[]; kept?: number } | undefined> {
  if (estimate(messages, options.measured) <= options.triggerTokens) return undefined
  const cut = boundary(messages, Math.max(2, messages.length - options.keepRecent))
  const inside = options.keep !== undefined && options.keep >= 2 && options.keep < cut
  const cleared = await clearToolResults(messages, cut, options.clear)
  const kept = withoutStaleReasoning(messages, cleared)
  const changed = kept !== messages
  const adjusted = clearedMeasured(messages, kept, options.measured)
  const unsummarized = changed ? { removed: 0, ...rewritten(messages, kept, options.keep) } : undefined
  if (estimate(kept, adjusted) <= options.triggerTokens) return unsummarized
  const old = await originals(messages, cleared, cut, options.keep, options.restore)
  if (old.length < 2) return unsummarized

  // Bind to the conversation as prepare saw it, before this call cleared results and named their IDs.
  const now = await covered(messages, options)
  const ready =
    now !== undefined && options.prepared?.covered === now && usable(options.prepared.summary)
      ? options.prepared.summary
      : undefined
  const summary = ready ?? (await summarize(model, old, options))
  if (summary === undefined) return unsummarized

  const history: Model.Message[] = [
    ...kept.slice(0, 2),
    { role: "user", content: `${SUMMARY_PREFIX}\n${summary}` },
    ...(inside ? [kept[options.keep!]!] : []),
    ...kept.slice(cut),
  ]
  const at = options.keep === undefined || options.keep < 2 ? options.keep : inside ? 3 : options.keep - cut + 3
  return { removed: old.length, ...rewritten(messages, history, at) }
}

/**
 * Writes the summary compact would need, without changing the conversation. Does not store or clear results: the run
 * still uses them until the trigger. Undefined when there is nothing to summarize or the reply is unusable.
 */
export async function prepare(
  messages: Model.Message[],
  model: Model.Info,
  options: Omit<CompactOptions, "triggerTokens" | "measured" | "clear" | "prepared">,
): Promise<Prepared | undefined> {
  const cut = boundary(messages, Math.max(2, messages.length - options.keepRecent))
  const old = await originals(messages, messages, cut, options.keep, options.restore)
  if (old.length < 2) return undefined
  const summary = await summarize(model, old, options)
  return summary === undefined ? undefined : { summary, covered: JSON.stringify(old) }
}

/** The messages a summary prepared now would cover, as `prepare` records them. */
export async function covered(
  messages: Model.Message[],
  options: Pick<CompactOptions, "keepRecent" | "keep" | "restore">,
): Promise<string | undefined> {
  const cut = boundary(messages, Math.max(2, messages.length - options.keepRecent))
  const old = await originals(messages, messages, cut, options.keep, options.restore)
  return old.length < 2 ? undefined : JSON.stringify(old)
}

/** A new history without its task list notices, and where the message at `keep` is in it. */
function rewritten(original: Model.Message[], history: Model.Message[], keep: number | undefined) {
  const messages = history.filter((message) => !Model.isTaskList(message))
  return {
    messages: withoutStaleReasoning(original, messages),
    ...(keep === undefined ? {} : { kept: keep - history.slice(0, keep).filter(Model.isTaskList).length }),
  }
}

/**
 * The messages before `cut` to summarize, their results as they were, not as their markers, with the ID each can be
 * read by. A result named by several markers is restored once.
 */
async function originals(
  messages: Model.Message[],
  cleared: Model.Message[],
  cut: number,
  keep: number | undefined,
  restore: (message: Model.ToolMessage, tool: string | undefined) => Promise<Model.ToolMessage> = async (message) =>
    message,
) {
  const old: Model.Message[] = []
  const names = new Map<string, string>()
  const restored = new Set<string>()
  for (const [index, message] of messages.slice(0, cut).entries()) {
    if (message.role === "assistant") message.toolCalls?.forEach((call) => names.set(call.id, call.name))
    if (index < 2 || index === keep || Model.isTaskList(message)) continue
    if (message.role !== "tool") old.push(message)
    else if (!isCleared(message)) {
      const { resultID } = cleared[index] as Model.ToolMessage
      old.push(resultID ? { ...message, resultID } : message)
    } else if (message.resultID && !restored.has(message.resultID)) {
      restored.add(message.resultID)
      old.push(await restore(message, names.get(message.callID)))
    } else old.push(message)
  }
  return withoutReasoning(old)
}

/**
 * One summary of `old`, from one call, or from several when `maxRequestTokens` holds less: whole steps while they fit,
 * and a message too long for a call of its own in pieces. Undefined when any reply is unusable or nothing more fits.
 */
async function summarize(
  model: Model.Info,
  old: Model.Message[],
  options: { maxRequestTokens?: number; signal?: AbortSignal; screen?: (summary: string) => Promise<string> },
): Promise<string | undefined> {
  // The same margin as the trigger keeps: the estimate may be short of what the provider counts.
  const limit = Math.floor((options.maxRequestTokens ?? Infinity) * TRIGGER_SHARE)
  const request = (messages: Model.Message[]): Model.Message[] => [
    { role: "system", content: Prompts.COMPACTION },
    { role: "user", content: JSON.stringify(messages) },
  ]
  const fits = (messages: Model.Message[]) => summarySize(request(messages)) <= limit
  const piece = (text: string): Model.Message => ({
    role: "user",
    content: `[Part of a message too long to read at once]\n${text}`,
  })
  const rest = [...old]
  let split = ""
  let summary: string | undefined
  while (split || rest.length) {
    const before: Model.Message[] =
      summary === undefined ? [] : [{ role: "user", content: `${SUMMARY_PREFIX}\n${summary}` }]
    const part = split
      ? []
      : rest.splice(
          0,
          fitting(rest, (next) => fits([...before, ...next])),
        )
    if (!part.length) {
      split ||= JSON.stringify(rest.shift())
      let length = split.length
      while (length > 0 && !fits([...before, piece(split.slice(0, length))])) length = Math.floor(length * 0.75)
      // Never half of a surrogate pair.
      if (/[\uD800-\uDBFF]/.test(split[length - 1] ?? "")) length--
      if (length < Math.min(split.length, Math.max(MIN_PIECE_CHARS, limit / 4))) return undefined
      part.push(piece(split.slice(0, length)))
      split = split.slice(length)
    }
    const reply = await model.generate({ messages: request([...before, ...part]), signal: options.signal })
    const text = reply.message.content?.trim() ?? ""
    // A cut-off or refused summary would silently replace history with part of it, or with none.
    if (reply.finishReason === "length" || reply.refusal !== undefined || !usable(text)) return undefined
    summary = (split || rest.length) && options.screen ? await options.screen(text) : text
  }
  return summary
}

/** A summary long enough and with every required section; one without them never replaces history. */
function usable(text: string) {
  return (
    text.length >= MIN_SUMMARY_CHARS &&
    Prompts.SUMMARY_SECTIONS.every((name) => new RegExp(`^#{1,6}[ \\t]*\\**${name}\\b`, "im").test(text))
  )
}

/** How many of the oldest messages go in one call: all, else whole steps, else one message, else none. */
function fitting(messages: Model.Message[], fits: (part: Model.Message[]) => boolean) {
  if (fits(messages)) return messages.length
  const starts = messages.flatMap((message, index) => (index && message.role !== "tool" ? [index] : []))
  const steps = starts.findLast((end) => fits(messages.slice(0, end)))
  return steps ?? (fits(messages.slice(0, 1)) ? 1 : 0)
}

/** `estimate`, with every character outside ASCII counted as a token of its own, as some scripts are. */
function summarySize(messages: Model.Message[]) {
  const text = JSON.stringify(messages)
  return Math.ceil((text.length + 3 * (text.match(/[^\x20-\x7e]/g)?.length ?? 0)) / 4)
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

/** Prompt size in tokens: the last measured size plus chars/4 of what came after it, or chars/4 of everything. */
export function estimate(messages: Model.Message[], measured?: Measured): number {
  return measured ? measured.tokens + chars(messages.slice(measured.messageCount)) : chars(messages)
}

function chars(messages: Model.Message[]) {
  return messages.length === 0 ? 0 : Math.ceil(JSON.stringify(messages).length / 4)
}

/** Replaces the tool result bodies older than `cut` that `clear` can name, keeping the call pairing intact. */
async function clearToolResults(
  messages: Model.Message[],
  cut: number,
  clear: (message: Model.ToolMessage, tool: string | undefined) => Promise<Model.ToolMessage> = async (message) =>
    message,
): Promise<Model.Message[]> {
  const next: Model.Message[] = []
  const names = new Map<string, string>()
  let changed = false
  // In order: what is kept first counts first against the run's limit.
  for (const [index, message] of messages.entries()) {
    if (message.role === "assistant") message.toolCalls?.forEach((call) => names.set(call.id, call.name))
    const due = index >= 2 && index < cut && message.role === "tool" && !isCleared(message)
    const replaced = due ? await clear(message, names.get(message.callID)) : message
    next.push(replaced)
    changed ||= replaced !== message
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
