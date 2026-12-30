/** AGE-21: a request stays within the model's window, and the record says what was left out and why. */
import { describe, expect, test } from "bun:test"
import { z } from "zod"

import { ContextBudget } from "@xone/contracts/context-budget"
import type { Event } from "@xone/contracts/event"
import { RunTimeline } from "@xone/contracts/run-timeline"

import { Agent } from "../src/agent"
import { Compaction } from "../src/compaction"
import { ContextSelect } from "../src/context-select"
import { Engine } from "../src/engine"
import type { Model } from "../src/model"
import { ScriptedModel } from "../src/model/scripted"
import { Prompts } from "../src/prompts"
import { Store } from "../src/store"
import { Tool } from "../src/tool"

const SKILL_LIST = "Skills you can load with the `skill` tool:\n- travel: travel rules"
const PROMPT = `Always follow the mandatory rule MANDATORY-7.\n\n${SKILL_LIST}`
const TASK = "Current task: TASK-9, add up the receipts."
const ANSWER = "Done."

/** Text of a recognisable size: `name` repeated to about `tokens` estimated tokens. */
const filler = (name: string, tokens: number) => `${name} `.repeat(Math.ceil((tokens * 4) / (name.length + 1)))

const reader = (name: string) =>
  Tool.define({
    name,
    description: `Reads through ${name}.`,
    input: z.object({ tokens: z.number() }),
    readOnly: true,
    execute: async (input) => filler(name, input.tokens),
  })

const agent = Agent.define({
  name: "clerk",
  description: "clerk",
  prompt: PROMPT,
  promptSections: [{ category: "skills", text: SKILL_LIST }],
  tools: [reader("read_file"), reader("knowledge_search"), reader("skill")],
  maxSteps: 6,
})

const call = (name: string, tokens: number) => ({ name, arguments: { tokens } })
/** What a provider would report for a prompt of this size; compaction goes by it. */
const measured = (input: number) => ({ input, output: 5, total: input + 5 })
const say = (text = ANSWER): ScriptedModel.Reply => ({ text })

const memories = [
  { id: "mem_pinned", text: filler("pinned-preference", 40), pinned: true },
  { id: "mem_first", text: filler("first-preference", 60) },
  { id: "mem_second", text: filler("second-preference", 200) },
]

const attachments = (tokens: number) => ({
  info: async () => ({ filename: "receipt.txt", mediaType: "text/plain" }),
  read: async () => ({
    filename: "receipt.txt",
    mediaType: "text/plain",
    bytes: new Uint8Array(),
    text: filler("receipt", tokens),
  }),
})

function boot(script: ScriptedModel.Reply[], options: Partial<Engine.Options> & { window?: number } = {}) {
  const { window, ...rest } = options
  const scripted = ScriptedModel.create(script)
  const store = rest.store ?? Store.memory()
  const engine = Engine.create({
    model: scripted.model,
    agents: Agent.registry([agent]),
    store,
    ruleset: { "*": "allow" },
    permissionTimeoutMs: 60_000,
    memory: async () => memories,
    ...(window === undefined ? {} : { context: { windowTokens: window, responseTokens: 100 } }),
    ...rest,
  })
  return { engine, store, requests: scripted.requests }
}

const selections = (events: Event.Info[]) => events.filter((event) => event.type === "context.selected")

/** What one request actually holds, by category, measured from the request the model received. */
function measure(request: Model.Request, attached = 0) {
  const size = (message: Model.Message) => Compaction.estimate([message])
  const messages = request.messages
  const total =
    messages.reduce((sum, message) => sum + size(message), 0) +
    Math.ceil(JSON.stringify(request.tools).length / 4) +
    attached
  return { total, task: messages.filter((m) => m.role === "user" && JSON.stringify(m).includes("TASK-9")).map(size) }
}

/** Every call has its result and every result its call. */
function expectPaired(messages: Model.Message[]) {
  const calls = messages.flatMap((m) => (m.role === "assistant" ? (m.toolCalls ?? []).map((c) => c.id) : []))
  const results = messages.flatMap((m) => (m.role === "tool" ? [m.callID] : []))
  expect(results).toEqual(calls)
}

const sent = (entries: ContextBudget.Entry[]) =>
  ContextBudget.totals(entries)
    .filter((total) => total.category !== "response")
    .reduce((sum, total) => sum + total.included, 0)

const totalOf = (entries: ContextBudget.Entry[], category: ContextBudget.Category) =>
  ContextBudget.totals(entries).find((total) => total.category === category)

/** A session whose first turn is long, so the second run has history. */
async function session(world: ReturnType<typeof boot>) {
  const created = await world.engine.createSession({ agentID: agent.id })
  await world.engine.run({ task: filler("earlier-question", 300), sessionID: created.id })
  return created.id
}

describe("context budget", () => {
  test("without a known window nothing is recorded or left out", async () => {
    const world = boot([{ calls: [call("read_file", 3000)] }, say()])
    const run = await world.engine.run({ task: TASK })
    expect(run.status).toBe("completed")
    expect(selections(await world.store.events(run.runID))).toEqual([])
    expect(JSON.stringify(world.requests[1]!.messages)).toContain(filler("read_file", 3000))
    for (const memory of memories) expect(world.requests[0]!.messages[0]!.content).toContain(memory.text.trim())
  })

  test("a short input is sent whole, and the recorded totals match the request", async () => {
    const world = boot([{ calls: [call("read_file", 20)] }, say()], {
      window: 100_000,
      attachments: attachments(50),
    })
    const run = await world.engine.run({ task: TASK, attachments: ["art_receipt"] })
    const events = await world.store.events(run.runID)
    const recorded = selections(events)
    expect(recorded).toHaveLength(2)
    for (const [index, event] of recorded.entries()) {
      const actual = measure(world.requests[index]!, Math.ceil(filler("receipt", 50).length / 4))
      expect(event.entries.every((entry) => entry.included)).toBe(true)
      expect(sent(event.entries)).toBe(actual.total)
      expect(totalOf(event.entries, "task")!.included).toBe(actual.task[0]!)
      expect(totalOf(event.entries, "response")!.included).toBe(100)
      expect(totalOf(event.entries, "skills")!.included).toBeGreaterThan(0)
      expect(totalOf(event.entries, "preferences")!.omittedCount).toBe(0)
    }
    // Replayed from the stored events alone, the inspector's view holds the same entries.
    const view = RunTimeline.fold((await world.store.get(run.runID))!, events)
    expect(view.context!.map((selection) => ContextBudget.totals(selection.entries))).toEqual(
      recorded.map((event) => ContextBudget.totals(event.entries)),
    )
    // Sizes and references only.
    for (const content of ["MANDATORY-7", "TASK-9", "preference ", "receipt ", "read_file read_file"])
      expect(JSON.stringify(recorded)).not.toContain(content)
  })

  test("an oversized input is trimmed: rules and the task survive and no result is orphaned", async () => {
    const world = boot(
      [
        say("Noted. " + filler("earlier-answer", 300)),
        { calls: [call("knowledge_search", 400), call("skill", 100)] },
        { calls: [call("read_file", 700)] },
        { calls: [call("read_file", 2000)] },
        say(),
      ],
      { window: 2200, attachments: attachments(3000) },
    )
    const sessionID = await session(world)
    const run = await world.engine.run({ task: TASK, sessionID, attachments: ["art_receipt"] })
    expect(run.status).toBe("completed")
    const recorded = selections(await world.store.events(run.runID))
    const requests = world.requests.slice(1)
    expect(recorded).toHaveLength(requests.length)
    for (const [index, event] of recorded.entries()) {
      const request = requests[index]!
      const system = request.messages[0]!.content as string
      expect(system).toContain("MANDATORY-7")
      expect(system).toContain(SKILL_LIST)
      expect(JSON.stringify(request.messages)).toContain("TASK-9")
      expectPaired(request.messages)
      expect(sent(event.entries)).toBe(measure(request).total)
      expect(sent(event.entries) + 100).toBeLessThanOrEqual(2200)
      expect(event.entries.filter((e) => e.category === "attachments")).toMatchObject([
        { source: "artifact:art_receipt", included: false, reason: "over_budget" },
      ])
      expect(JSON.stringify(request.messages)).toContain("[Attachment 'receipt.txt' omitted")
    }
    const last = recorded.at(-1)!.entries
    // The newest result alone cannot fit: its call stays, its body is replaced by a marker.
    expect(last.findLast((e) => e.source.startsWith("tool:read_file"))).toMatchObject({
      category: "tool_results",
      included: false,
      reason: "over_budget",
    })
    expect(requests.at(-1)!.messages.at(-1)).toMatchObject({ role: "tool", content: Prompts.OMITTED_TOOL_RESULT })
    // Skills come before knowledge, knowledge before other results, and earlier turns come last.
    expect(totalOf(last, "skills")!.omittedCount).toBe(0)
    expect(totalOf(last, "preferences")!.included).toBeGreaterThan(0)
    expect(totalOf(last, "history")!.omitted).toBeGreaterThan(0)
    expect(last.find((e) => e.source === "turn:1")).toMatchObject({ included: false })
    // What the run keeps is whole: only the requests were trimmed.
    const stored = JSON.stringify(await world.store.messages(run.runID))
    expect(stored).toContain("earlier-question")
    expect(stored).not.toContain(Prompts.OMITTED_TOOL_RESULT)
  })

  test("optional memories are left out one by one, pinned ones last", async () => {
    const world = boot([say()], { window: 100_000 })
    const run = await world.engine.run({ task: TASK })
    const [first] = selections(await world.store.events(run.runID))
    const floor = first!.entries.filter((e) => e.category !== "preferences").reduce((sum, e) => sum + e.tokens, 0)

    const tight = boot([say()], { window: floor + 130 })
    const trimmed = await tight.engine.run({ task: TASK })
    const [event] = selections(await tight.store.events(trimmed.runID))
    expect(event!.entries.filter((e) => e.category === "preferences")).toMatchObject([
      { source: "memory:mem_pinned", included: true },
      { source: "memory:mem_first", included: true },
      { source: "memory:mem_second", included: false, reason: "over_budget" },
    ])
    const system = tight.requests[0]!.messages[0]!.content as string
    expect(system).toContain("first-preference")
    expect(system).not.toContain("second-preference")
    expect(sent(event!.entries)).toBe(measure(tight.requests[0]!).total)
  })

  test("mandatory content that cannot fit stops the run before any model call, the title's included", async () => {
    const world = boot([say(), say()], { window: 300, titles: true })
    const created = await world.engine.createSession({ agentID: agent.id })
    const run = await world.engine.run({ task: TASK, sessionID: created.id })
    expect(world.requests).toHaveLength(0)
    expect(run).toMatchObject({ status: "failed", stopReason: "context", steps: 0 })
    expect(run.answer).toContain("context holds 300")
    const events = await world.store.events(run.runID)
    const [event] = selections(events)
    expect(event).toMatchObject({ overflow: true, windowTokens: 300 })
    expect(event!.entries.every((entry) => !entry.included)).toBe(true)
    expect(events.at(-1)).toMatchObject({ type: "run.finished", stopReason: "context" })
  })

  test("a small window compacts with the existing compaction and keeps the current task", async () => {
    const summary =
      "## Goal\n- add up\n## Decisions\n- none\n## Open work\n- none\n## Identifiers\n- SUMMARY-5 total 42.50 EUR"
    const world = boot(
      [
        say("Noted. " + filler("earlier-answer", 200)),
        { calls: [call("read_file", 500)], usage: measured(900) },
        { calls: [call("read_file", 500)], usage: measured(2600) },
        say(summary),
        say(),
      ],
      // The trigger alone would never be reached: the window is what forces it.
      { window: 2000, compaction: { triggerTokens: 1_000_000, keepRecent: 2 }, memory: async () => [] },
    )
    const sessionID = await session(world)
    const run = await world.engine.run({ task: TASK, sessionID })
    expect(run.status).toBe("completed")
    const events = await world.store.events(run.runID)
    expect(events.filter((event) => event.type === "context.compacted").length).toBeGreaterThan(0)
    const compaction = world.requests.filter((r) => r.messages[0]!.content === Prompts.COMPACTION)
    expect(compaction).toHaveLength(1)
    expect(Compaction.estimate(compaction[0]!.messages)).toBeLessThanOrEqual(1900)
    const final = world.requests.at(-1)!
    expect(JSON.stringify(final.messages)).toContain("SUMMARY-5")
    expect(final.messages.filter((m) => m.role === "user" && m.content === TASK)).toHaveLength(1)
    expectPaired(final.messages)
    expect(sent(selections(events).at(-1)!.entries)).toBe(measure(final).total)
  })

  test.each([
    { name: "something is left out", read: 2000, window: 1900, reported: 10, omits: true, compacts: false },
    // Only the size the provider reported, which the checkpoint keeps, calls for compaction here.
    { name: "the provider's measure compacts", read: 100, window: 8000, reported: 7950, omits: false, compacts: true },
  ])("a restarted run selects exactly what an uninterrupted one does: $name", async (scenario) => {
    const script = (): ScriptedModel.Reply[][] => [
      [
        { calls: [call("knowledge_search", 500), call("skill", 100)] },
        { calls: [call("read_file", scenario.read)], usage: measured(scenario.reported) },
      ],
      [say()],
    ]
    const options = {
      window: scenario.window,
      compaction: { triggerTokens: 1_000_000, keepRecent: 2 },
      ruleset: { "*": "allow", read_file: "ask" },
      waitPollMs: 20,
    } as const
    const run = async (restart: boolean) => {
      const [before, after] = script()
      const store = Store.memory()
      const first = boot(restart ? before! : [...before!, ...after!], {
        ...options,
        store: restart ? { ...store, heartbeat: (id: string) => store.heartbeat(id, 0) } : store,
      })
      const info = await first.engine.start({ task: TASK })
      const wait = await pending(store)
      const owner = { id: "usr_admin", admin: true }
      let second = first
      if (restart) {
        first.engine.close()
        second = boot(after!, { ...options, store })
        expect((await second.engine.recover({ resume: true })).resumed).toEqual([info.id])
      }
      await second.engine.answer(wait, { action: "once" }, owner)
      await ended(store, info.id)
      const events = await store.events(info.id)
      return {
        selected: selections(events).map((event) => event.entries),
        compacted: events.filter((event) => event.type === "context.compacted").length,
        last: second.requests.at(-1)!.messages,
      }
    }
    const uninterrupted = await run(false)
    const restarted = await run(true)
    expect(uninterrupted.selected).toHaveLength(3)
    expect(uninterrupted.selected.at(-1)!.some((entry) => !entry.included)).toBe(scenario.omits)
    if (scenario.compacts) expect(uninterrupted.compacted).toBeGreaterThan(0)
    expect(restarted.compacted).toBe(uninterrupted.compacted)
    expect(restarted.selected).toEqual(uninterrupted.selected)
    // Each of the two runs stores its cleared results under IDs of its own.
    const unnamed = (messages: unknown) => JSON.stringify(messages).replaceAll(/res_[0-9a-f-]+/g, "res")
    expect(unnamed(restarted.last)).toEqual(unnamed(uninterrupted.last))
  })
})

describe("context budget and task list notices", () => {
  const list = (revision: number): Model.Message => ({
    role: "system",
    content: "",
    taskList: { revision, objective: `OBJECTIVE-${revision}`, items: [{ text: "add up", status: "doing" }] },
  })
  const step = (id: string, tokens: number): Model.Message[] => [
    { role: "assistant", content: filler(id, tokens), toolCalls: [{ id, name: "read_file", arguments: "{}" }] },
    { role: "tool", callID: id, content: "ok" },
  ]
  const conversation: Model.Message[] = [
    { role: "system", content: "rules" },
    { role: "user", content: TASK },
    // Ahead of every step, so it goes with the first one.
    list(1),
    ...step("first", 400),
    ...step("second", 400),
    list(2),
    ...step("third", 400),
    list(3),
    ...step("last", 20),
  ]
  const select = (windowTokens: number, messages = conversation) =>
    ContextSelect.select({ window: { windowTokens, responseTokens: 50 }, messages, task: 1, tools: [] })
  const revisions = (messages: readonly Model.Message[]) =>
    messages.flatMap((message) => (message.role === "system" && message.taskList ? [message.taskList.revision] : []))
  const reported = (output: ContextSelect.Output) => output.entries.filter((entry) => entry.source === "task_list")

  test("everything that fits is sent as it was", () => {
    const output = select(100_000)
    expect(output.messages).toEqual(conversation)
    expect(reported(output)).toMatchObject([{ category: "task", included: true, reason: "required" }])
  })

  test("the latest survives a window that drops its step, and earlier ones leave with theirs", () => {
    const output = select(400)
    expect(output.overflow).toBe(false)
    expect(revisions(output.messages)).toEqual([3])
    expect(JSON.stringify(output.messages)).not.toContain("third third")
    expect(reported(output)).toHaveLength(1)
    expectPaired(output.messages)
  })

  test("an earlier one stays while its step does", () => {
    // Room for the two newest of the three long steps.
    const output = select(select(100_000).required + 1000)
    expect(revisions(output.messages)).toEqual([2, 3])
    expect(JSON.stringify(output.messages)).not.toContain("first first")
  })

  test("the latest is part of what must fit", () => {
    const without = select(
      100_000,
      conversation.filter((message) => !(message.role === "system" && message.taskList)),
    )
    const tokens = reported(select(100_000))[0]!.tokens
    expect(select(100_000).required).toBe(without.required + tokens)
  })
})

async function pending(store: Store.Store) {
  for (let tries = 0; tries < 500; tries++) {
    const [wait] = await store.waits({ status: "pending" })
    if (wait) return wait.id
    await Bun.sleep(5)
  }
  throw new Error("Nothing is waiting")
}

async function ended(store: Store.Store, runID: string) {
  for (let tries = 0; tries < 500; tries++) {
    const info = await store.get(runID)
    if (info && info.status !== "running") return
    await Bun.sleep(5)
  }
  throw new Error("The run did not end")
}
