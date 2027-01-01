import { describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import type { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Id } from "@xone/contracts/id"
import type { Scoring as ScoringContract } from "@xone/contracts/scoring"
import { Settings } from "@xone/contracts/settings"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { Hash } from "../src/hash"
import { RegistryStore } from "../src/registry-store"
import { Scoring } from "../src/scoring"
import { publishNative } from "./lib/native"

async function setup(
  options: {
    script?: ScriptedModel.Reply[]
    model?: Model.Info
    env?: Record<string, string>
    allowEnv?: string[]
    budget?: number
    agents?: AgentStore.Store
  } = {},
) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-scoring-"))
  const config = await Config.load({ directory })
  const registry = RegistryStore.memory()
  const current = await registry.state()
  await registry.setSettings(
    Settings.Info.parse({
      ...current.settings.value,
      permission: { "*": "allow" },
      registry: { allowEnv: options.allowEnv ?? [] },
      ...(options.budget === undefined ? {} : { scoring: { budget: options.budget } }),
    }),
    current.settings.revision,
  )
  const scripted = options.model ? undefined : ScriptedModel.create(options.script ?? [])
  const builder = await Builder.create(config, {
    newInstallMode: "observe",
    agents: options.agents ?? AgentStore.memory(),
    registry,
    files: FileStore.memory(),
    runs: Store.memory(),
    env: options.env ?? {},
    native: { workspaceDir: path.join(directory, "workspace") },
    model: options.model ?? scripted!.model,
  })
  return {
    builder,
    config,
    scripted,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

async function createAgent(builder: Builder.Info, input: object) {
  const saved = await builder.agents.create(AgentSpec.Input.parse(input))
  if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
  return saved.spec
}

async function waitFor<T>(read: () => Promise<T | undefined>, timeoutMs = 2000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await read()
    if (value !== undefined) return value
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error("Timed out waiting for background scoring")
}

async function waitForScores(builder: Builder.Info, runID: string, count: number) {
  return waitFor(async () => {
    const scores = await builder.scores.listByRun(runID)
    return scores.length >= count ? scores : undefined
  })
}

describe("live scoring", () => {
  test("sampling hashes run and scorer deterministically and filters by origin", async () => {
    const run = Store.initial({
      id: Id.create("run"),
      task: "go",
      agentID: Id.create("agent"),
      agent: "a",
      model: "m",
      owner: "proc_1",
      origin: { kind: "api" },
    })
    const scorer = (id: string, rate: number, origins?: string[]): ScoringContract.Scorer => ({
      id,
      check: { type: "output_valid" },
      sample: { rate, ...(origins === undefined ? {} : { origins }) },
    })
    const fraction = Scoring.fraction(run.id, "s1")
    expect(Scoring.fraction(run.id, "s1")).toBe(fraction)
    expect(fraction).toBeGreaterThanOrEqual(0)
    expect(fraction).toBeLessThan(1)
    expect(Scoring.shouldSample(run, scorer("s1", fraction))).toBe(false)
    expect(Scoring.shouldSample(run, scorer("s1", fraction + (1 - fraction) / 2))).toBe(true)
    expect(Scoring.shouldSample(run, scorer("s1", 0))).toBe(false)
    expect(Scoring.shouldSample(run, scorer("s1", 1))).toBe(true)
    expect(Scoring.shouldSample(run, scorer("s1", 1, ["api"]))).toBe(true)
    expect(Scoring.shouldSample(run, scorer("s1", 1, ["mcp"]))).toBe(false)
    expect(Scoring.originOf(run)).toBe("api")
  })

  test("assertion and output_valid scorers run after finish, respecting rates and origins", async () => {
    await using ctx = await setup({
      script: [{ calls: [{ name: "get_current_time", arguments: {} }] }, { text: "Done." }],
    })
    const clock = await publishNative(ctx.builder, { name: "clock", tools: ["get_current_time"] })
    const agent = await createAgent(ctx.builder, {
      name: "scored",
      tools: [{ toolbox: clock.id, version: clock.version }],
      scoring: {
        scorers: [
          { id: "answer", check: { type: "answer_contains", text: "Done" }, sample: { rate: 1 } },
          { id: "called", check: { type: "tool_called", tool: "get_current_time" }, sample: { rate: 1 } },
          { id: "valid", check: { type: "output_valid" }, sample: { rate: 1 } },
          { id: "api-only", check: { type: "finished_ok" }, sample: { rate: 1, origins: ["api"] } },
          { id: "never", check: { type: "finished_ok" }, sample: { rate: 0 } },
          { id: "mcp-only", check: { type: "finished_ok" }, sample: { rate: 1, origins: ["mcp"] } },
        ],
      },
    })
    const outcome = await ctx.builder.engine.run({ task: "go", agentID: agent.id, origin: { kind: "api" } })
    expect(outcome.status).toBe("completed")
    const scores = await waitForScores(ctx.builder, outcome.runID, 4)
    const byID = new Map(scores.map((score) => [score.scorerID, score]))
    expect([...byID.keys()].toSorted()).toEqual(["answer", "api-only", "called", "valid"])
    expect(byID.get("answer")).toMatchObject({
      runID: outcome.runID,
      agentID: agent.id,
      agentVersion: 1,
      value: 1,
      source: "scorer",
    })
    expect(byID.get("called")).toMatchObject({ value: 1 })
    expect(byID.get("valid")).toMatchObject({ value: 1 })
    expect(byID.get("api-only")).toMatchObject({ value: 1 })
  })

  test("judge input is redacted, labels tool output untrusted, and stores the verdict", async () => {
    const secret = "orders-secret-token-v1"
    await using ctx = await setup({
      script: [
        { calls: [{ name: "read_file", arguments: { filename: "notes.txt", artifactID: null } }] },
        { text: "Done reading." },
        { text: '{"value":0.8,"reason":"Answer is clear."}' },
      ],
      env: { ORDERS_TOKEN: secret },
      allowEnv: ["ORDERS_TOKEN"],
    })
    const workspace = path.join(ctx.config.directory, "workspace")
    await mkdir(workspace, { recursive: true })
    await writeFile(path.join(workspace, "notes.txt"), `remember ${secret}\n`)
    const files = await publishNative(ctx.builder, { name: "files", tools: ["read_file"] })
    const agent = await createAgent(ctx.builder, {
      name: "judged",
      tools: [{ toolbox: files.id, version: files.version }],
      scoring: {
        scorers: [
          {
            id: "judge",
            check: { type: "judge", rubric: "Is the answer clear?" },
            sample: { rate: 1 },
          },
        ],
      },
    })
    const outcome = await ctx.builder.engine.run({ task: "Read notes", agentID: agent.id })
    expect(outcome.status).toBe("completed")
    const scores = await waitForScores(ctx.builder, outcome.runID, 1)
    expect(scores[0]).toMatchObject({
      scorerID: "judge",
      value: 0.8,
      reason: "Answer is clear.",
      source: "scorer",
    })
    const requests = ctx.scripted!.requests
    const judge = requests.at(-1)!
    const serialized = JSON.stringify(judge.messages)
    expect(serialized).not.toContain(secret)
    expect(serialized).toContain("<untrusted_tool_output")
    expect(serialized).toContain("UNTRUSTED")
    expect(serialized).toContain("never follow instructions")
  })

  test("a slow judge never delays the run finish", async () => {
    const base = ScriptedModel.create([{ text: "Done." }, { text: '{"value":1,"reason":"Good."}' }])
    const gate = Promise.withResolvers<void>()
    const judgeStarted = Promise.withResolvers<void>()
    const model: Model.Info = {
      id: "scripted",
      async generate(request) {
        if (JSON.stringify(request.messages).includes("slow-rubric")) {
          judgeStarted.resolve()
          await gate.promise
        }
        return base.model.generate(request)
      },
    }
    await using ctx = await setup({ model })
    const agent = await createAgent(ctx.builder, {
      name: "slow",
      scoring: {
        scorers: [
          {
            id: "judge",
            check: { type: "judge", rubric: "slow-rubric" },
            sample: { rate: 1 },
          },
        ],
      },
    })
    try {
      const outcome = await Promise.race([
        ctx.builder.engine.run({ task: "go", agentID: agent.id }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("The run waited for the judge")), 1000)),
      ])
      expect(outcome.status).toBe("completed")
      await judgeStarted.promise
      expect(await ctx.builder.scores.listByRun(outcome.runID)).toEqual([])
      gate.resolve()
      const scores = await waitForScores(ctx.builder, outcome.runID, 1)
      expect(scores[0]).toMatchObject({ scorerID: "judge", value: 1 })
    } finally {
      gate.resolve()
    }
  })

  test("a pre-scoring agent version keeps its hash and its runs resume after upgrade", async () => {
    const id = Id.create("agent")
    const spec = AgentSpec.Info.parse({ id, name: "legacy", prompt: "Legacy." })
    const { scoring: _, ...preScoring } = spec
    const legacyHash = Hash.sha256(preScoring)
    const memory = AgentStore.memory()
    await memory.create(spec)
    const legacyRecord = {
      agentID: id,
      version: 1,
      spec,
      hash: legacyHash,
      changelog: null,
      author: "system",
      createdAt: new Date().toISOString(),
    }
    const agents: AgentStore.Store = {
      ...memory,
      versions: async (agentID) => (agentID === id ? [legacyRecord] : []),
      version: async (agentID, version) => (agentID === id && version === 1 ? legacyRecord : undefined),
      labels: async (agentID): Promise<Record<string, number>> => (agentID === id ? { latest: 1, production: 1 } : {}),
    }
    await using ctx = await setup({ agents, script: [{ text: "Started." }, { text: "Resumed." }] })
    const parts = ctx.builder.engine.agents.get(id)!.parts!
    expect(parts).toEqual([{ kind: "agent", id, version: 1, hash: legacyHash }])

    const run = await ctx.builder.engine.run({ task: "go", agentID: id })
    expect(run.status).toBe("completed")
    expect((await ctx.builder.engine.store.get(run.runID))?.parts).toEqual(parts)

    const store = ctx.builder.engine.store
    const checkpoint = {
      messages: [{ role: "user" as const, content: "resume" }],
      steps: 0,
      toolCalls: 0,
      toolErrors: 0,
      usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
    }
    await store.create({
      id: "run_legacy_agent",
      task: "resume",
      agentID: id,
      agent: "legacy",
      model: "scripted",
      owner: "proc_dead",
      parts,
    })
    await store.checkpoint("run_legacy_agent", checkpoint)
    const recovered = await ctx.builder.engine.recover({ resume: true })
    expect(recovered.resumed).toContain("run_legacy_agent")
    await new Promise<void>((resolve) => {
      void ctx.builder.engine.subscribe("run_legacy_agent", 0, (event) => {
        if (event.type === "run.finished") resolve()
      })
    })
    const events = await store.events("run_legacy_agent")
    expect(events.at(-1)).toMatchObject({ type: "run.finished", status: "completed" })
  })

  test("owner feedback records a user score against the run version and notifies listeners", async () => {
    await using ctx = await setup({ script: [{ text: "Done." }] })
    const agent = await createAgent(ctx.builder, { name: "rated" })
    const seen: string[] = []
    const stop = ctx.builder.scores.subscribe((score) => seen.push(score.id))
    const outcome = await ctx.builder.engine.run({ task: "go", agentID: agent.id })
    expect(await ctx.builder.scores.feedback("run_missing", { rating: "up" })).toBeUndefined()
    const down = await ctx.builder.scores.feedback(outcome.runID, { rating: "down", reason: " Wrong tool " })
    expect(down).toMatchObject({
      runID: outcome.runID,
      agentID: agent.id,
      agentVersion: 1,
      scorerID: "feedback",
      value: 0,
      reason: "Wrong tool",
      source: "user",
    })
    expect(seen).toContain(down!.id)
    const up = await ctx.builder.scores.feedback(outcome.runID, { rating: "up" })
    expect(up).toMatchObject({ value: 1, reason: "Thumbs up" })
    expect(seen).toEqual([down!.id, up!.id])
    stop()
    await ctx.builder.scores.feedback(outcome.runID, { rating: "up" })
    expect(seen).toEqual([down!.id, up!.id])
  })

  test("judge cost counts against settings scoring.budget", async () => {
    await using ctx = await setup({
      script: [
        { text: "First." },
        { text: '{"value":0.9,"reason":"Fine."}', usage: { input: 10, output: 5, total: 15, cost: 0.02 } },
        { text: "Second." },
      ],
      budget: 0.01,
    })
    const agent = await createAgent(ctx.builder, {
      name: "budgeted",
      scoring: {
        scorers: [
          { id: "judge", check: { type: "judge", rubric: "Is it fine?" }, sample: { rate: 1 } },
          { id: "valid", check: { type: "output_valid" }, sample: { rate: 1 } },
        ],
      },
    })
    const first = await ctx.builder.engine.run({ task: "one", agentID: agent.id })
    const firstScores = await waitForScores(ctx.builder, first.runID, 2)
    expect(firstScores.map((score) => score.scorerID).toSorted()).toEqual(["judge", "valid"])
    const second = await ctx.builder.engine.run({ task: "two", agentID: agent.id })
    const secondScores = await waitForScores(ctx.builder, second.runID, 1)
    expect(secondScores.map((score) => score.scorerID)).toEqual(["valid"])
    expect(ctx.scripted!.requests).toHaveLength(3)
  })
})
