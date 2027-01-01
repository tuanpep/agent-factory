export * as ContextSelect from "./context-select"

import type { ContextBudget } from "@xone/contracts/context-budget"
import { Knowledge } from "@xone/contracts/knowledge"

import { Compaction } from "./compaction"
import { Model } from "./model"
import { Prompts } from "./prompts"
import { SkillTool } from "./tool/skill"

/** The model's context window and the part of it kept free for the reply, in estimated tokens. */
export interface Window {
  windowTokens: number
  responseTokens: number
}

/** A recalled memory as the line it takes in the system prompt. */
export interface Preference {
  id?: string
  line: string
  pinned?: boolean
}

export interface Input {
  window: Window
  /** The whole conversation: the system prompt, earlier turns, the task at `task`, then this run's steps. */
  messages: readonly Model.Message[]
  task: number
  tools: readonly Model.ToolDefinition[]
  /** The recalled memories whose section is part of the system prompt. */
  preferences?: readonly Preference[]
  sections?: readonly { category: "skills" | "knowledge"; text: string }[]
  /** Estimated size of each attached file's content, by artifact ID. */
  attachments?: ReadonlyMap<string, number>
  /** Knowledge passages each call's result holds, by call ID. */
  passages?: Readonly<Record<string, ContextBudget.Passage[]>>
}

export interface Output {
  /** What to send. The input messages are not changed. */
  messages: Model.Message[]
  entries: ContextBudget.Entry[]
  /** The mandatory content does not fit: nothing may be sent. */
  overflow: boolean
  /** Estimated tokens of the mandatory content, with the room for the reply. */
  required: number
}

/** Optional content in the order it is given room. */
const RANK = { latest: 1, attachment: 2, pinned: 3, step: 4, result: 5, preference: 6, turn: 7 } as const
const RESULT_ORDER: readonly ContextBudget.Category[] = ["skills", "knowledge", "tool_results"]

const size = (message: Model.Message) => Compaction.estimate([message])
const textSize = (text: string) => Math.ceil(text.length / 4)

/** A message that stays or goes with its neighbours: a step with its results, or an earlier turn. */
interface Unit {
  indexes: number[]
  kept: boolean
}

interface Candidate {
  rank: number
  /** Ties within a rank, lower first. */
  order: number
  /** Asked when its turn comes, since what a memory adds depends on those already taken. */
  tokens: number | (() => number)
  take: () => void
  /** A group that must stay contiguous: once one member does not fit, none after it is taken. */
  chain?: string
  allowed?: () => boolean
}

/**
 * Chooses what of a conversation goes into one request. Mandatory content (instructions, tool definitions, the current
 * task and later user messages, the latest step's calls, the latest task list notice and the room for the reply) is
 * reserved first. An earlier task list notice goes with its step. The rest is
 * taken in a fixed order: the latest results, the task's attachments, pinned memories, earlier steps and their
 * results, other memories, then earlier turns, newest first. A call and its result are never separated: a result
 * without room is replaced by a marker. The same input always gives the same selection.
 */
export function select(input: Input): Output {
  const chosen = choose(input)
  if (!input.messages.some(Compaction.hasThinking) || sameConversation(input.messages, chosen.messages)) return chosen
  // Selection rewrote the prefix, so provider reasoning bound to it cannot be sent back; choose again without it
  // so the reported sizes match exactly what is sent.
  return choose({ ...input, messages: Compaction.withoutReasoning(input.messages) })
}

function choose(input: Input): Output {
  const { messages } = input
  const system = messages[0]?.role === "system" ? messages[0].content : ""
  const preferences = input.preferences ?? []
  const section = Prompts.memorySection(preferences.map((preference) => preference.line))
  const block = section ? `\n\n${section}` : ""
  const holds = block !== "" && system.includes(block)
  const bare = holds ? system.replace(block, () => "") : system
  const withMemories = (lines: readonly string[]) =>
    lines.length ? system.replace(block, () => `\n\n${Prompts.memorySection(lines)}`) : bare

  const calls = new Map(
    messages.flatMap((message) =>
      message.role === "assistant" ? (message.toolCalls ?? []).map((call) => [call.id, call.name] as const) : [],
    ),
  )
  const isSummary = (message: Model.Message) =>
    message.role === "user" &&
    typeof message.content === "string" &&
    message.content.startsWith(Compaction.SUMMARY_PREFIX)
  const indexes = messages.map((_, index) => index).slice(1)
  // The latest task list is mandatory whatever becomes of the step it follows, so it belongs to no unit.
  const list = indexes.findLast((index) => Model.isTaskList(messages[index]!))
  const listSizes =
    list === undefined
      ? 0
      : size({ role: "user", content: Prompts.taskList((messages[list] as Model.TaskListMessage).taskList) })
  const before = indexes.filter((index) => index < input.task && index !== list)
  const after = indexes.filter((index) => index > input.task && index !== list)
  const summaries = indexes.filter((index) => index !== input.task && isSummary(messages[index]!))
  // A turn starts at a user message, so a request never opens on a reply whose question was left out.
  const turns = group(
    before.filter((index) => !summaries.includes(index)),
    (index) => messages[index]!.role === "user",
  )
  const ran = after.filter((index) => !summaries.includes(index))
  // Earlier task lists ahead of everything else have no step to follow, so they go with the first one.
  const opening = ran.find((index) => !Model.isTaskList(messages[index]!))
  const own = group(
    ran,
    // A notice belongs to the step it follows.
    (index) => index !== opening && messages[index]!.role !== "tool" && messages[index]!.role !== "system",
  )
  const head = (unit: Unit) => unit.indexes.find((index) => !Model.isTaskList(messages[index]!)) ?? unit.indexes[0]!
  const followUps = own.filter((unit) => messages[head(unit)]!.role === "user")
  const steps = own.filter((unit) => !followUps.includes(unit))
  const latest = steps.at(-1)

  const results = new Set<number>()
  const files = new Set<string>()
  const memories = new Set<number>()
  const summarized = new Set<number>()
  const resultSize = (index: number) => {
    const message = messages[index]!
    if (message.role !== "tool") return undefined
    const full = size(message)
    const marker = size({ ...message, content: Prompts.OMITTED_TOOL_RESULT })
    // A result shorter than its marker is simply part of its step.
    return full > marker ? { full, marker } : undefined
  }
  const skeleton = (unit: Unit) =>
    unit.indexes.reduce((total, index) => total + (resultSize(index)?.marker ?? size(messages[index]!)), 0)
  const attached = (index: number) => {
    const content = messages[index]!.content
    return typeof content === "string" || content === null
      ? []
      : content.flatMap((part) => (part.type === "text" ? [] : [part]))
  }
  const fileSize = (artifactID: string) => input.attachments?.get(artifactID) ?? 0
  const turnSize = (unit: Unit) =>
    unit.indexes.reduce(
      (total, index) =>
        total + size(messages[index]!) + attached(index).reduce((sum, part) => sum + fileSize(part.artifactID), 0),
      0,
    )

  const memorySize = (kept: ReadonlySet<number>) =>
    size({
      role: "system",
      content: withMemories(preferences.filter((_, at) => kept.has(at)).map((preference) => preference.line)),
    })
  const taskMessage = messages[input.task]!
  /** The task with a note in place of each file it has no room for. */
  const taskWith = (kept: ReadonlySet<string>): Model.Message =>
    taskMessage.role !== "user" || typeof taskMessage.content === "string"
      ? taskMessage
      : {
          ...taskMessage,
          content: taskMessage.content.map((part): Model.Part =>
            part.type === "text" || kept.has(part.artifactID)
              ? part
              : { type: "text", text: Prompts.omittedAttachment(part.filename) },
          ),
        }
  const tools = textSize(JSON.stringify(input.tools))
  const base = size({ role: "system", content: bare })
  if (latest) latest.kept = true
  const required =
    base +
    tools +
    input.window.responseTokens +
    Math.max(size(taskMessage), size(taskWith(new Set()))) +
    listSizes +
    followUps.reduce((total, unit) => total + skeleton(unit), 0) +
    (latest ? skeleton(latest) : 0)
  const overflow = required > input.window.windowTokens
  let free = input.window.windowTokens - required

  const resultCandidates = (unit: Unit, rank: number, age: number): Candidate[] =>
    unit.indexes.flatMap((index, position) => {
      const sizes = resultSize(index)
      if (!sizes) return []
      const category = resultCategory(calls.get((messages[index] as Model.ToolMessage).callID))
      return [
        {
          rank,
          order: RESULT_ORDER.indexOf(category) * 1e9 + age * 1e4 + position,
          tokens: sizes.full - sizes.marker,
          allowed: () => unit.kept,
          take: () => results.add(index),
        },
      ]
    })
  const newestFirst = <T>(list: readonly T[]) => [...list].reverse()
  const whole = (units: readonly Unit[], rank: number, chain: string, tokens: (unit: Unit) => number): Candidate[] =>
    newestFirst(units).map((unit, age) => ({
      rank,
      order: age,
      chain,
      tokens: tokens(unit),
      take: () => void (unit.kept = true),
    }))
  const candidates: Candidate[] = [
    ...(latest ? resultCandidates(latest, RANK.latest, 0) : []),
    ...attached(input.task).map((part, position) => ({
      rank: RANK.attachment,
      order: position,
      tokens: fileSize(part.artifactID),
      take: () => void files.add(part.artifactID),
    })),
    ...(holds
      ? preferences.map((preference, position) => ({
          rank: preference.pinned ? RANK.pinned : RANK.preference,
          order: position,
          tokens: () => memorySize(new Set(memories).add(position)) - memorySize(memories),
          take: () => void memories.add(position),
        }))
      : []),
    ...summaries.map((index, position) => ({
      rank: RANK.step,
      order: -1 - position,
      tokens: size(messages[index]!),
      take: () => void summarized.add(index),
    })),
    ...whole(steps.slice(0, -1), RANK.step, "steps", skeleton),
    ...newestFirst(steps.slice(0, -1)).flatMap((unit, age) => resultCandidates(unit, RANK.result, age)),
    ...whole(turns, RANK.turn, "turns", turnSize),
  ]
  if (!overflow) {
    const broken = new Set<string>()
    for (const candidate of candidates.sort((a, b) => a.rank - b.rank || a.order - b.order)) {
      if (candidate.allowed?.() === false || (candidate.chain && broken.has(candidate.chain))) continue
      const tokens = typeof candidate.tokens === "number" ? candidate.tokens : candidate.tokens()
      if (tokens > free) {
        if (candidate.chain) broken.add(candidate.chain)
        continue
      }
      free -= tokens
      candidate.take()
    }
  }

  const entries: ContextBudget.Entry[] = []
  const add = (
    category: ContextBudget.Category,
    source: string,
    tokens: number,
    included: boolean,
    reason: ContextBudget.Reason,
    passages?: ContextBudget.Passage[],
  ) =>
    entries.push({
      category,
      source,
      tokens,
      included: included && !overflow,
      reason: overflow ? "over_budget" : reason,
      ...(passages?.length ? { knowledge: passages } : {}),
    })
  const chosen = (
    category: ContextBudget.Category,
    source: string,
    tokens: number,
    kept: boolean,
    passages?: ContextBudget.Passage[],
  ) => add(category, source, tokens, kept, kept ? "fits" : "over_budget", passages)
  const must = (category: ContextBudget.Category, source: string, tokens: number) =>
    add(category, source, tokens, true, "required")

  const listed = (input.sections ?? []).filter((part) => bare.includes(part.text))
  const listSize = (text: string) => Math.ceil((JSON.stringify(text).length - 2) / 4)
  must("instructions", "instructions", base - listed.reduce((sum, part) => sum + listSize(part.text), 0))
  listed.forEach((part) => must(part.category, `${part.category}_list`, listSize(part.text)))
  must("tools", "tool_definitions", tools)
  must("response", "response", input.window.responseTokens)

  if (holds) {
    const lines: string[] = []
    let used = base
    preferences.forEach((preference, position) => {
      const source = preference.id ? `memory:${preference.id}` : `memory:${position + 1}`
      if (!memories.has(position)) return chosen("preferences", source, textSize(`- ${preference.line}\n`), false)
      lines.push(preference.line)
      const next = size({ role: "system", content: withMemories(lines) })
      chosen("preferences", source, next - used, true)
      used = next
    })
  }

  const turnEntries = (unit: Unit, position: number) =>
    chosen("history", `turn:${position + 1}`, turnSize(unit), unit.kept)
  turns.forEach(turnEntries)
  summaries.forEach((index) => chosen("history", "summary", size(messages[index]!), summarized.has(index)))
  must("task", "task", size(taskWith(files)))
  if (list !== undefined) must("task", "task_list", listSizes)
  attached(input.task).forEach((part) =>
    chosen("attachments", `artifact:${part.artifactID}`, fileSize(part.artifactID), files.has(part.artifactID)),
  )
  own.forEach((unit) => {
    const first = head(unit)
    if (followUps.includes(unit)) return must("task", `message:${first}`, skeleton(unit))
    // A step's calls, and the markers that stand for results left out.
    const calling = unit.indexes.reduce((total, index) => {
      const sizes = resultSize(index)
      if (!sizes) return total + size(messages[index]!)
      return total + (results.has(index) ? 0 : sizes.marker)
    }, 0)
    if (unit === latest) must("history", `message:${first}`, calling)
    else {
      // Left out whole: its results are reported on their own below.
      const others = unit.indexes.filter((index) => !resultSize(index))
      const omitted = others.reduce((total, index) => total + size(messages[index]!), 0)
      chosen("history", `message:${first}`, unit.kept ? calling : omitted, unit.kept)
    }
    unit.indexes.forEach((index) => {
      const sizes = resultSize(index)
      if (!sizes) return
      const { callID } = messages[index] as Model.ToolMessage
      const name = calls.get(callID)
      chosen(resultCategory(name), `tool:${name}:${callID}`, sizes.full, results.has(index), input.passages?.[callID])
    })
  })

  const included = new Set(
    [
      ...[...turns, ...own].filter((unit) => unit.kept || followUps.includes(unit)).flatMap((unit) => unit.indexes),
      ...summarized,
      input.task,
      ...(list === undefined ? [] : [list]),
    ].sort((a, b) => a - b),
  )
  const earlier = new Set(turns.flatMap((unit) => unit.indexes))
  const trimmed = messages.flatMap((message, index): Model.Message[] => {
    if (index === 0)
      return [
        {
          role: "system",
          content: holds ? withMemories(preferences.filter((_, at) => memories.has(at)).map((p) => p.line)) : system,
        },
      ]
    if (!included.has(index)) return []
    if (message.role === "tool" && !earlier.has(index) && resultSize(index) && !results.has(index))
      return [{ ...message, content: Prompts.OMITTED_TOOL_RESULT }]
    return [index === input.task ? taskWith(files) : message]
  })
  return {
    messages: trimmed,
    entries,
    overflow,
    required,
  }
}

function sameConversation(left: readonly Model.Message[], right: readonly Model.Message[]) {
  return (
    left.length === right.length &&
    left.every((message, index) => {
      const other = right[index]
      return message === other || (other !== undefined && JSON.stringify(message) === JSON.stringify(other))
    })
  )
}

function resultCategory(tool: string | undefined): ContextBudget.Category {
  if (tool === SkillTool.NAME) return "skills"
  return tool === Knowledge.TOOL_NAMES.search || tool === Knowledge.TOOL_NAMES.read ? "knowledge" : "tool_results"
}

function group(indexes: readonly number[], starts: (index: number) => boolean): Unit[] {
  return indexes.reduce<Unit[]>((units, index) => {
    const last = units.at(-1)
    if (!last || starts(index)) units.push({ indexes: [index], kept: false })
    else last.indexes.push(index)
    return units
  }, [])
}
