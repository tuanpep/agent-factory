import { describe, expect, test } from "bun:test"

import { Agent } from "@xone/agent/agent"
import type { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { Id } from "@xone/contracts/id"
import { Memory } from "@xone/contracts/memory"
import type { Run } from "@xone/contracts/run"
import { Settings } from "@xone/contracts/settings"
import { TokenUsage } from "@xone/contracts/token-usage"

import { tmpDatabase } from "../../agent/test/lib/postgres"
import { AgentStore } from "../src/agent-store"
import { MemoryExtraction } from "../src/memory-extraction"
import { MemoryStore } from "../src/memory-store"
import { Jobs } from "../src/memory-store/jobs"
import { PostgresMemoryStore } from "../src/memory-store/postgres"

const TOPICS: Memory.Topic[] = [
  {
    label: "budget",
    instructions: "Amounts and currency limits the user mentions.",
    kind: "fact",
    examples: ["Budget is 1,000 USD"],
  },
  { label: "seat", instructions: "Seating preferences.", kind: "preference" },
]

function agentWith(extraction: Partial<Memory.Extraction> = {}, scope: Memory.Settings["scope"] = "user_agent") {
  return Agent.define({
    name: "assistant",
    description: "Test assistant",
    prompt: "Be helpful.",
    tools: [],
    memory: {
      scope,
      shared: { access: "none" },
      extraction: { ...Memory.DEFAULT_EXTRACTION, enabled: true, topics: TOPICS, consolidate: true, ...extraction },
    },
  })
}

function setup(
  options: {
    script?: ScriptedModel.Reply[]
    agents?: Agent.Info[]
    settings?: Settings.Info
    start?: string
  } = {},
) {
  const agents = options.agents ?? [agentWith()]
  const registry = Agent.registry(agents)
  const runs = Store.memory()
  const memories = MemoryStore.memory()
  const jobs = Jobs.memory()
  const scripted = ScriptedModel.create(options.script ?? [])
  let now = new Date(options.start ?? "2026-12-20T00:00:00.000Z")
  const settings = options.settings ?? Settings.Info.parse({})
  const extractor = MemoryExtraction.create({
    runs,
    memories,
    agents: registry,
    jobs,
    settings: () => settings,
    modelFor: () => scripted.model,
    owner: "proc_test",
    now: () => now,
    log: () => {},
  })
  return {
    agents,
    registry,
    runs,
    memories,
    jobs,
    scripted,
    extractor,
    settings,
    setNow: (value: string) => {
      now = new Date(value)
    },
  }
}

async function finishRun(
  runs: Store.Store,
  agent: Agent.Info,
  input: {
    status?: Run.Status
    answer?: string
    messages?: Model.Message[]
    userID?: string
    parentRunID?: string
    principalID?: string
    origin?: Run.Origin
  } = {},
) {
  const id = Id.create("run")
  await runs.create({
    id,
    task: "Task",
    agentID: agent.id,
    agent: agent.name,
    model: "scripted",
    owner: "proc_test",
    ...(input.userID === undefined ? {} : { userID: input.userID }),
    ...(input.parentRunID === undefined ? {} : { parentRunID: input.parentRunID }),
    ...(input.principalID === undefined ? {} : { principalID: input.principalID }),
    ...(input.origin === undefined ? {} : { origin: input.origin }),
  })
  await runs.finish(id, "proc_test", {
    status: input.status ?? "completed",
    answer: input.answer ?? "",
    steps: 1,
    toolCalls: 0,
    toolErrors: 0,
    usage: TokenUsage.empty(),
    messages: input.messages ?? [],
  })
  return id
}

describe("background memory extraction", () => {
  test("a pass never overlaps itself, and close cancels its model call and leaves the job to be retried", async () => {
    const ctx = setup()
    const [agent] = ctx.agents
    const started = Promise.withResolvers<void>()
    let calls = 0
    const hanging: Model.Info = {
      id: "hanging",
      generate: ({ signal }) => {
        calls++
        started.resolve()
        return new Promise((_, reject) => signal?.addEventListener("abort", () => reject(new Error("aborted"))))
      },
    }
    const extractor = MemoryExtraction.create({
      runs: ctx.runs,
      memories: ctx.memories,
      agents: ctx.registry,
      jobs: ctx.jobs,
      settings: () => ctx.settings,
      modelFor: () => hanging,
      owner: "proc_test",
      log: () => {},
    })
    const messages: Model.Message[] = [{ role: "user", content: "My budget is 1,000 USD." }]
    const first = await finishRun(ctx.runs, agent!, { userID: "usr_alice", messages })
    const second = await finishRun(ctx.runs, agent!, { userID: "usr_alice", messages })

    const pass = extractor.runDue()
    await started.promise
    expect(await extractor.runDue()).toEqual({ processed: 0, failed: 0 })
    expect(calls).toBe(1)

    await extractor.close()
    expect(await pass).toEqual({ processed: 0, failed: 0 })
    const jobs = await Promise.all([first, second].map((id) => ctx.jobs.get(id)))
    expect(jobs.flatMap((job) => (job ? [job.status] : []))).toEqual(["running"])
    expect(await extractor.runDue()).toEqual({ processed: 0, failed: 0 })
    expect(calls).toBe(1)
  })

  test("extracts from user messages, the final answer and the compaction summary, never tool results", async () => {
    const ctx = setup({
      script: [
        {
          text: JSON.stringify({
            candidates: [
              { topic: "budget", text: "Budget is 1,000 USD" },
              { topic: "seat", text: "Prefers window seats" },
            ],
          }),
        },
      ],
    })
    const [agent] = ctx.agents
    const runID = await finishRun(ctx.runs, agent!, {
      userID: "usr_alice",
      answer: "Your budget is 1,000 USD.",
      messages: [
        { role: "system", content: "System" },
        { role: "user", content: "My budget is 1000 USD and I prefer window seats." },
        {
          role: "assistant",
          content: null,
          toolCalls: [{ id: "call_1", name: "read_file", arguments: '{"filename":"secret.txt"}' }],
        },
        { role: "tool", callID: "call_1", content: "TOOL RESULT SECRET: I prefer aisle seats" },
        { role: "user", content: "[Summary of earlier steps]\n## Goal\nKeep the trip within budget" },
        { role: "assistant", content: "Your budget is 1,000 USD." },
      ],
    })

    expect(await ctx.extractor.runDue()).toEqual({ processed: 1, failed: 0 })
    const namespace = `user:usr_alice/agent:${agent!.id}`
    const saved = await ctx.memories.list(namespace)
    expect(saved.toSorted((a, b) => a.text.localeCompare(b.text))).toMatchObject([
      {
        text: "Budget is 1,000 USD",
        kind: "fact",
        topic: "budget",
        source: { by: "extractor", runID, userID: "usr_alice" },
      },
      {
        text: "Prefers window seats",
        kind: "preference",
        topic: "seat",
        source: { by: "extractor", runID, userID: "usr_alice" },
      },
    ])

    expect(ctx.scripted.requests).toHaveLength(1)
    const [system, user] = ctx.scripted.requests[0]!.messages
    expect(system?.content).toContain("Amounts and currency limits")
    expect(system?.content).toContain("Budget is 1,000 USD")
    const supplied = String(user?.content ?? "")
    expect(supplied).toContain("My budget is 1000 USD and I prefer window seats.")
    expect(supplied).toContain("Keep the trip within budget")
    expect(supplied).toContain("Your budget is 1,000 USD.")
    expect(supplied).not.toContain("TOOL RESULT SECRET")
    expect(supplied).not.toContain("read_file")
    expect(supplied).not.toContain("I prefer aisle seats")

    expect(await ctx.extractor.runDue()).toEqual({ processed: 0, failed: 0 })
    expect(ctx.scripted.requests).toHaveLength(1)
  })

  test("a cut-off extraction reply saves nothing and marks the job failed", async () => {
    const ctx = setup({
      script: [
        {
          text: JSON.stringify({ candidates: [{ topic: "budget", text: "Budget is 1,000 USD" }] }),
          finishReason: "length",
        },
      ],
    })
    const [agent] = ctx.agents
    const runID = await finishRun(ctx.runs, agent!, {
      userID: "usr_alice",
      messages: [{ role: "user", content: "My budget is 1,000 USD." }],
    })

    expect(await ctx.extractor.runDue()).toEqual({ processed: 0, failed: 1 })
    expect((await ctx.jobs.get(runID))?.status).toBe("failed")
    expect(await ctx.memories.list(`user:usr_alice/agent:${agent!.id}`)).toEqual([])
  })

  test("skips failed runs, disabled extraction, read-only memory and subagent runs", async () => {
    const disabled = Agent.define({
      name: "disabled",
      description: "Disabled extraction",
      prompt: "",
      tools: [],
      memory: {
        scope: "user_agent",
        shared: { access: "none" },
        extraction: { ...Memory.DEFAULT_EXTRACTION, enabled: false, topics: TOPICS, consolidate: true },
      },
    })
    const readOnly = Agent.define({
      name: "read-only",
      description: "Read-only memory",
      prompt: "",
      tools: [],
      memory: {
        scope: "user_agent",
        shared: { access: "none" },
        readOnly: true,
        extraction: { ...Memory.DEFAULT_EXTRACTION, enabled: true, topics: TOPICS, consolidate: true },
      },
    })
    const ctx = setup({ agents: [agentWith(), disabled, readOnly], script: [] })
    const [enabled, off, read] = ctx.agents
    await finishRun(ctx.runs, enabled!, { status: "failed", userID: "usr_alice", messages: [] })
    await finishRun(ctx.runs, enabled!, { status: "interrupted", userID: "usr_alice", messages: [] })
    await finishRun(ctx.runs, off!, { userID: "usr_alice", messages: [{ role: "user", content: "Disabled" }] })
    await finishRun(ctx.runs, read!, { userID: "usr_alice", messages: [{ role: "user", content: "Read only" }] })
    await finishRun(ctx.runs, enabled!, {
      userID: "usr_alice",
      parentRunID: "run_parent",
      messages: [{ role: "user", content: "Subagent task" }],
    })

    expect(await ctx.extractor.runDue()).toEqual({ processed: 3, failed: 0 })
    expect(ctx.scripted.requests).toHaveLength(0)
    expect(await ctx.memories.all()).toEqual([])
  })

  test("learns nothing from a run an agent made alone for the person on record", async () => {
    const ctx = setup()
    await finishRun(ctx.runs, ctx.agents[0]!, {
      userID: "usr_alice",
      principalID: "usr_agent",
      origin: { kind: "cron", triggerID: "trg_nightly" },
      messages: [{ role: "user", content: "My budget is 1,000 USD." }],
    })

    expect(await ctx.extractor.runDue()).toEqual({ processed: 1, failed: 0 })
    expect(ctx.scripted.requests).toEqual([])
    expect(await ctx.memories.list(`user:usr_alice/agent:${ctx.agents[0]!.id}`)).toEqual([])
  })

  test("consolidates per candidate with add, update, invalidate and noop", async () => {
    const ctx = setup()
    const [agent] = ctx.agents
    const namespace = `user:usr_alice/agent:${agent!.id}`
    const budget = await ctx.memories.save(namespace, "Budget is 1,000 USD", { kind: "fact", topic: "budget" })
    const seat = await ctx.memories.save(namespace, "Prefers window seats", {
      kind: "preference",
      topic: "seat",
    })
    const scripted = ScriptedModel.create([
      {
        text: JSON.stringify({
          candidates: [
            { topic: "budget", text: "Budget is 2,000 USD" },
            { topic: "seat", text: "Prefers window seats" },
            { topic: "budget", text: "Budget is 1,000 USD" },
            { topic: "budget", text: "Favorite color is blue" },
          ],
        }),
      },
      { text: JSON.stringify({ action: "update", id: budget.id, text: "Budget is 2,000 USD" }) },
      { text: JSON.stringify({ action: "invalidate", id: seat.id }) },
      { text: JSON.stringify({ action: "noop" }) },
    ])
    const extractor = MemoryExtraction.create({
      runs: ctx.runs,
      memories: ctx.memories,
      agents: ctx.registry,
      jobs: Jobs.memory(),
      settings: () => ctx.settings,
      modelFor: () => scripted.model,
      owner: "proc_test",
      now: () => new Date("2026-12-20T00:00:00.000Z"),
      log: () => {},
    })
    const runID = await finishRun(ctx.runs, agent!, {
      userID: "usr_alice",
      answer: "Noted.",
      messages: [{ role: "user", content: "My budget is now 2000 USD and I prefer window seats." }],
    })

    expect(await extractor.runDue()).toEqual({ processed: 1, failed: 0 })
    expect(scripted.requests).toHaveLength(4)
    expect(String(scripted.requests[1]?.messages[1]?.content ?? "")).toContain(budget.id)
    expect(String(scripted.requests[2]?.messages[1]?.content ?? "")).toContain(seat.id)
    const active = await ctx.memories.list(namespace, { status: "active" })
    expect(active.toSorted((a, b) => a.text.localeCompare(b.text))).toMatchObject([
      { text: "Budget is 2,000 USD", id: budget.id, revision: 2, source: { by: "extractor", runID } },
      { text: "Favorite color is blue", kind: "fact", topic: "budget" },
    ])
    expect(await ctx.memories.list(namespace, { status: "invalid" })).toMatchObject([
      { id: seat.id, text: "Prefers window seats", status: "invalid", source: { by: "extractor", runID } },
    ])
  })

  test("consolidate=false only adds with dedupe and never updates or invalidates", async () => {
    const ctx = setup({
      script: [
        {
          text: JSON.stringify({
            candidates: [
              { topic: "budget", text: "budget is 1,000 usd" },
              { topic: "budget", text: "Budget is 2,000 USD" },
            ],
          }),
        },
      ],
    })
    // Re-create the extraction configuration with consolidation turned off.
    const noConsolidate = Agent.define({
      name: "add-only",
      description: "Add-only extraction",
      prompt: "",
      tools: [],
      memory: {
        scope: "user_agent",
        shared: { access: "none" },
        extraction: { ...Memory.DEFAULT_EXTRACTION, enabled: true, topics: TOPICS, consolidate: false },
      },
    })
    const registry = Agent.registry([noConsolidate])
    const namespace = `user:usr_bob/agent:${noConsolidate.id}`
    const existing = await ctx.memories.save(namespace, "Budget is 1,000 USD", { kind: "fact", topic: "budget" })
    const extractor = MemoryExtraction.create({
      runs: ctx.runs,
      memories: ctx.memories,
      agents: registry,
      jobs: Jobs.memory(),
      settings: () => ctx.settings,
      modelFor: () => ctx.scripted.model,
      owner: "proc_test",
      now: () => new Date("2026-12-20T00:00:00.000Z"),
      log: () => {},
    })
    await finishRun(ctx.runs, noConsolidate, {
      userID: "usr_bob",
      answer: "Noted.",
      messages: [{ role: "user", content: "My budget is now 2000 USD." }],
    })

    expect(await extractor.runDue()).toEqual({ processed: 1, failed: 0 })
    expect(ctx.scripted.requests).toHaveLength(1)
    const active = await ctx.memories.list(namespace, { status: "active" })
    expect(active.map((entry) => entry.text).toSorted()).toEqual(["Budget is 1,000 USD", "Budget is 2,000 USD"])
    expect(active.find((entry) => entry.id === existing.id)).toMatchObject({ revision: 1, text: "Budget is 1,000 USD" })
  })

  test("skips background extraction for users who opted out", async () => {
    const ctx = setup({
      script: [{ text: JSON.stringify({ candidates: [{ topic: "budget", text: "Budget is 1,000 USD" }] }) }],
    })
    const [agent] = ctx.agents
    await ctx.memories.setPreferences("usr_alice", { optedOut: true })
    await finishRun(ctx.runs, agent!, {
      userID: "usr_alice",
      answer: "Your budget is 1,000 USD.",
      messages: [{ role: "user", content: "My budget is 1,000 USD." }],
    })
    expect(await ctx.extractor.runDue()).toEqual({ processed: 1, failed: 0 })
    expect(ctx.scripted.requests).toHaveLength(0)
    expect(await ctx.memories.all()).toEqual([])
  })

  test("applies retentionDays and maxEntriesPerNamespace maintenance", async () => {
    const ctx = setup({
      settings: Settings.Info.parse({ memory: { retentionDays: 2, maxEntriesPerNamespace: 2 } }),
      script: [
        {
          text: JSON.stringify({
            candidates: [
              { topic: "budget", text: "Favorite color is blue" },
              { topic: "budget", text: "Likes tea" },
              { topic: "budget", text: "Lives in Hanoi" },
            ],
          }),
        },
        { text: JSON.stringify({ candidates: [] }) },
      ],
    })
    const [agent] = ctx.agents
    const namespace = `user:usr_alice/agent:${agent!.id}`
    await finishRun(ctx.runs, agent!, {
      userID: "usr_alice",
      answer: "Noted.",
      messages: [{ role: "user", content: "Some facts about me." }],
    })
    expect(await ctx.extractor.runDue()).toEqual({ processed: 1, failed: 0 })
    const active = await ctx.memories.list(namespace, { status: "active" })
    expect(active).toHaveLength(2)
    expect((await ctx.memories.list(namespace, { status: "invalid" })).length).toBe(1)

    ctx.setNow("2026-12-23T00:00:00.000Z")
    await finishRun(ctx.runs, agent!, {
      userID: "usr_alice",
      answer: "Done.",
      messages: [{ role: "user", content: "Another run." }],
    })
    expect(await ctx.extractor.runDue()).toEqual({ processed: 1, failed: 0 })
    expect(await ctx.memories.list(namespace, { status: "active" })).toEqual([])
  })

  test("repeated instruction corrections open one agent draft with evidence runs and never change the published agent", async () => {
    const prompt = "Be helpful."
    const agentID = Id.agent()
    const agent = Agent.define({
      id: agentID,
      name: "procedure",
      description: "Procedural memory agent",
      prompt,
      tools: [],
      memory: {
        scope: "user_agent",
        shared: { access: "none" },
        extraction: {
          enabled: true,
          consolidate: true,
          procedural: "agent",
          proceduralThreshold: 2,
          topics: [
            {
              label: "procedure",
              instructions: "Corrections about how the agent should behave.",
              kind: "instruction",
              examples: ["Always cite sources"],
            },
          ],
        },
      },
    })
    const agentStore = AgentStore.memory()
    await agentStore.create({
      id: agentID,
      name: "procedure",
      description: "Procedural memory agent",
      category: "general",
      prompts: [],
      prompt,
      tools: [],
      skills: [],
      subagents: [],
      policies: [],
      guardrails: [],
      permission: {},
      memory: agent.memory ?? Memory.DEFAULT_SETTINGS,
      limits: {},
      mode: "primary",
      fallbacks: [],
      scoring: { scorers: [] },
    })
    const published = await agentStore.publish(agentID, { author: "maintainer", changelog: "baseline" })
    const scripted = ScriptedModel.create([
      { text: JSON.stringify({ candidates: [{ topic: "procedure", text: "Always cite sources" }] }) },
      { text: JSON.stringify({ candidates: [{ topic: "procedure", text: "Always cite sources" }] }) },
      { text: JSON.stringify({ candidates: [{ topic: "procedure", text: "Always cite sources" }] }) },
    ])
    const runs = Store.memory()
    const memories = MemoryStore.memory()
    const extractor = MemoryExtraction.create({
      runs,
      memories,
      agents: Agent.registry([agent]),
      agentStore,
      jobs: Jobs.memory(),
      settings: () => Settings.Info.parse({}),
      modelFor: () => scripted.model,
      owner: "proc_test",
      now: () => new Date("2026-12-20T00:00:00.000Z"),
      log: () => {},
    })

    const run1 = await finishRun(runs, agent, {
      userID: "usr_alice",
      answer: "Noted.",
      messages: [{ role: "user", content: "Please always cite sources." }],
    })
    expect(await extractor.runDue()).toEqual({ processed: 1, failed: 0 })
    expect(await agentStore.instructionDrafts(agentID)).toHaveLength(1)
    expect((await agentStore.instructionDrafts(agentID))[0]).toMatchObject({
      text: "Always cite sources",
      evidenceRunIDs: [run1],
      status: "pending",
    })
    expect(await memories.all()).toEqual([])

    const run2 = await finishRun(runs, agent, {
      userID: "usr_bob",
      answer: "Will do.",
      messages: [{ role: "user", content: "Again: always cite sources." }],
    })
    expect(await extractor.runDue()).toEqual({ processed: 1, failed: 0 })
    const drafts = await agentStore.instructionDrafts(agentID)
    expect(drafts).toHaveLength(1)
    expect(drafts[0]).toMatchObject({
      text: "Always cite sources",
      evidenceRunIDs: [run1, run2],
      status: "pending",
    })

    await finishRun(runs, agent, {
      userID: "usr_carol",
      answer: "OK.",
      messages: [{ role: "user", content: "Cite sources every time." }],
    })
    expect(await extractor.runDue()).toEqual({ processed: 1, failed: 0 })
    expect(await agentStore.instructionDrafts(agentID)).toHaveLength(1)
    expect((await agentStore.instructionDrafts(agentID))[0]!.evidenceRunIDs).toHaveLength(3)

    // The live draft and published version stay untouched until a maintainer publishes.
    const head = (await agentStore.entries()).find((entry) => entry.value.id === agentID)
    expect(head?.value.prompt).toBe(prompt)
    const versions = await agentStore.versions(agentID)
    expect(versions).toHaveLength(1)
    expect(versions[0]).toMatchObject({ version: published.version, hash: published.hash })
    expect(versions[0]!.spec.prompt).toBe(prompt)
    expect(await memories.all()).toEqual([])
  })

  test("repeated instruction corrections in personal scope become one ordinary instruction entry", async () => {
    const agentID = Id.agent()
    const agent = Agent.define({
      id: agentID,
      name: "personal-procedure",
      description: "Personal procedural memory",
      prompt: "Be helpful.",
      tools: [],
      memory: {
        scope: "user_agent",
        shared: { access: "none" },
        extraction: {
          enabled: true,
          consolidate: true,
          procedural: "personal",
          proceduralThreshold: 2,
          topics: [
            {
              label: "rule",
              instructions: "How the user wants answers formatted.",
              kind: "instruction",
            },
          ],
        },
      },
    })
    const scripted = ScriptedModel.create([
      { text: JSON.stringify({ candidates: [{ topic: "rule", text: "Answer in bullet points" }] }) },
      { text: JSON.stringify({ candidates: [{ topic: "rule", text: "Answer in bullet points" }] }) },
    ])
    const runs = Store.memory()
    const memories = MemoryStore.memory()
    const agentStore = AgentStore.memory()
    const extractor = MemoryExtraction.create({
      runs,
      memories,
      agents: Agent.registry([agent]),
      agentStore,
      jobs: Jobs.memory(),
      settings: () => Settings.Info.parse({}),
      modelFor: () => scripted.model,
      owner: "proc_test",
      now: () => new Date("2026-12-20T00:00:00.000Z"),
      log: () => {},
    })
    const namespace = `user:usr_alice/agent:${agentID}`

    await finishRun(runs, agent, {
      userID: "usr_alice",
      answer: "Noted.",
      messages: [{ role: "user", content: "Please answer in bullet points." }],
    })
    expect(await extractor.runDue()).toEqual({ processed: 1, failed: 0 })
    expect(await memories.list(namespace, { status: "all" })).toMatchObject([
      { text: "Answer in bullet points", kind: "instruction", status: "pending" },
    ])
    expect(await agentStore.instructionDrafts(agentID)).toEqual([])

    await finishRun(runs, agent, {
      userID: "usr_alice",
      answer: "Done.",
      messages: [{ role: "user", content: "Bullet points again please." }],
    })
    expect(await extractor.runDue()).toEqual({ processed: 1, failed: 0 })
    const entries = await memories.list(namespace, { status: "all" })
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      text: "Answer in bullet points",
      kind: "instruction",
      status: "active",
    })
    expect(await agentStore.instructionDrafts(agentID)).toEqual([])
  })

  test("personal proceduralThreshold above 2 accumulates intermediate runs before promoting", async () => {
    const agentID = Id.agent()
    const agent = Agent.define({
      id: agentID,
      name: "personal-procedure-threshold",
      description: "Personal procedural memory with threshold 3",
      prompt: "Be helpful.",
      tools: [],
      memory: {
        scope: "user_agent",
        shared: { access: "none" },
        extraction: {
          enabled: true,
          consolidate: true,
          procedural: "personal",
          proceduralThreshold: 3,
          topics: [
            {
              label: "rule",
              instructions: "How the user wants answers formatted.",
              kind: "instruction",
            },
          ],
        },
      },
    })
    const scripted = ScriptedModel.create([
      { text: JSON.stringify({ candidates: [{ topic: "rule", text: "Answer in bullet points" }] }) },
      { text: JSON.stringify({ candidates: [{ topic: "rule", text: "Answer in bullet points" }] }) },
      { text: JSON.stringify({ candidates: [{ topic: "rule", text: "Answer in bullet points" }] }) },
    ])
    const runs = Store.memory()
    const memories = MemoryStore.memory()
    const extractor = MemoryExtraction.create({
      runs,
      memories,
      agents: Agent.registry([agent]),
      agentStore: AgentStore.memory(),
      jobs: Jobs.memory(),
      settings: () => Settings.Info.parse({}),
      modelFor: () => scripted.model,
      owner: "proc_test",
      now: () => new Date("2026-12-20T00:00:00.000Z"),
      log: () => {},
    })
    const namespace = `user:usr_alice/agent:${agentID}`

    await finishRun(runs, agent, {
      userID: "usr_alice",
      answer: "Noted.",
      messages: [{ role: "user", content: "Please answer in bullet points." }],
    })
    expect(await extractor.runDue()).toEqual({ processed: 1, failed: 0 })
    expect(await memories.list(namespace, { status: "all" })).toMatchObject([
      { text: "Answer in bullet points", kind: "instruction", status: "pending" },
    ])

    await finishRun(runs, agent, {
      userID: "usr_alice",
      answer: "Still pending.",
      messages: [{ role: "user", content: "Bullet points please." }],
    })
    expect(await extractor.runDue()).toEqual({ processed: 1, failed: 0 })
    expect(await memories.list(namespace, { status: "all" })).toMatchObject([
      { text: "Answer in bullet points", kind: "instruction", status: "pending" },
    ])

    await finishRun(runs, agent, {
      userID: "usr_alice",
      answer: "Done.",
      messages: [{ role: "user", content: "Bullet points again." }],
    })
    expect(await extractor.runDue()).toEqual({ processed: 1, failed: 0 })
    const entries = await memories.list(namespace, { status: "all" })
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      text: "Answer in bullet points",
      kind: "instruction",
      status: "active",
    })
  })

  test("retention only invalidates old extractor-owned entries and honors explicit expiresAt", async () => {
    const ctx = setup({
      start: "2027-01-10T00:00:00.000Z",
      settings: Settings.Info.parse({ memory: { retentionDays: 2 } }),
      script: [{ text: JSON.stringify({ candidates: [] }) }],
    })
    const [agent] = ctx.agents
    const namespace = `user:usr_alice/agent:${agent!.id}`
    const userEntry = await ctx.memories.save(namespace, "User saved this fact", { source: { by: "user" } })
    const oldExtracted = await ctx.memories.save(namespace, "Old extracted fact", {
      source: { by: "extractor", runID: "run_old" },
    })
    const futureExpiry = await ctx.memories.save(namespace, "Extracted fact with future expiry", {
      source: { by: "extractor", runID: "run_old" },
      expiresAt: "2027-02-01T00:00:00.000Z",
    })
    const expired = await ctx.memories.save(namespace, "Expired fact", {
      source: { by: "user" },
      expiresAt: "2027-01-01T00:00:00.000Z",
    })
    await finishRun(ctx.runs, agent!, {
      userID: "usr_alice",
      answer: "Done.",
      messages: [{ role: "user", content: "Just checking." }],
    })

    expect(await ctx.extractor.runDue()).toEqual({ processed: 1, failed: 0 })
    const activeIDs = (await ctx.memories.list(namespace, { status: "active" })).map((entry) => entry.id).toSorted()
    expect(activeIDs).toEqual([userEntry.id, futureExpiry.id].toSorted())
    const invalidIDs = (await ctx.memories.list(namespace, { status: "invalid" })).map((entry) => entry.id).toSorted()
    expect(invalidIDs).toEqual([oldExtracted.id, expired.id].toSorted())
  })
})

describe("memory extraction jobs contract", () => {
  const databaseURL = process.env.XONE_TEST_DATABASE_URL
  if (!databaseURL) {
    console.log("Skipping the PostgreSQL memory extraction jobs test: XONE_TEST_DATABASE_URL is not set")
  }

  const adapters: [string, boolean, () => Promise<{ jobs: Jobs.Store; dispose: () => Promise<void> }>][] = [
    [
      "memory",
      false,
      async () => {
        const jobs = Jobs.memory()
        return { jobs, dispose: () => jobs.close() }
      },
    ],
    [
      "postgres",
      !databaseURL,
      async () => {
        const database = await tmpDatabase()
        const sql = Database.open(database.url)
        await Migrations.applyAll(sql, [PostgresMemoryStore.migration])
        const jobs = PostgresMemoryStore.connectJobs(sql)
        return {
          jobs,
          dispose: async () => {
            await jobs.close()
            await sql.close()
            await database[Symbol.asyncDispose]()
          },
        }
      },
    ],
  ]

  for (const [name, skip, open] of adapters) {
    describe.skipIf(skip)(`memory extraction jobs: ${name}`, () => {
      test("claims once, takes over a stale running claim, and records done and failed jobs", async () => {
        const { jobs, dispose } = await open()
        try {
          const t0 = new Date("2026-12-20T00:00:00.000Z")
          expect(await jobs.claim("run_1", "proc_a", t0, new Date(t0.getTime() - 60_000))).toBe(true)
          expect(await jobs.get("run_1")).toEqual({
            runID: "run_1",
            status: "running",
            owner: "proc_a",
            attempts: 1,
            updatedAt: t0.toISOString(),
          })

          expect(await jobs.claim("run_1", "proc_b", new Date(t0.getTime() + 10_000), t0)).toBe(false)
          expect(await jobs.get("run_1")).toMatchObject({ status: "running", owner: "proc_a", attempts: 1 })

          const later = new Date("2026-12-20T00:02:00.000Z")
          expect(await jobs.claim("run_1", "proc_b", later, new Date(t0.getTime() + 1))).toBe(true)
          expect(await jobs.get("run_1")).toEqual({
            runID: "run_1",
            status: "running",
            owner: "proc_b",
            attempts: 2,
            updatedAt: later.toISOString(),
          })

          const doneAt = new Date("2026-12-20T00:02:30.000Z")
          await jobs.complete("run_1", doneAt)
          expect(await jobs.get("run_1")).toMatchObject({
            runID: "run_1",
            status: "done",
            owner: "proc_b",
            attempts: 2,
            updatedAt: doneAt.toISOString(),
          })
          expect(
            await jobs.claim(
              "run_1",
              "proc_c",
              new Date("2026-12-21T00:00:00.000Z"),
              new Date("2026-12-20T23:00:00.000Z"),
            ),
          ).toBe(false)

          const t1 = new Date("2026-12-20T00:03:00.000Z")
          expect(await jobs.claim("run_2", "proc_a", t1, new Date(t1.getTime() - 60_000))).toBe(true)
          const failedAt = new Date("2026-12-20T00:03:30.000Z")
          await jobs.fail("run_2", "model failed", failedAt)
          expect(await jobs.get("run_2")).toEqual({
            runID: "run_2",
            status: "failed",
            owner: "proc_a",
            attempts: 1,
            error: "model failed",
            updatedAt: failedAt.toISOString(),
          })
          expect(
            await jobs.claim(
              "run_2",
              "proc_b",
              new Date("2026-12-21T00:00:00.000Z"),
              new Date("2026-12-20T23:00:00.000Z"),
            ),
          ).toBe(false)
        } finally {
          await dispose()
        }
      })
    })
  }
})
