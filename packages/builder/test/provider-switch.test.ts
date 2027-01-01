/** AGE-28 through the builder: what may be enabled, what a release pins and what today's approvals take away. */
import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Provider } from "@xone/contracts/provider"
import type { ProviderSwitch } from "@xone/contracts/provider-switch"
import { Settings } from "@xone/contracts/settings"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { ProviderStore } from "../src/provider-store"
import { RegistryStore } from "../src/registry-store"
import { adminActor } from "./lib/native"

/** An OpenAI-compatible provider that answers, or fails with 500 while `down`. */
function provider(answer: string) {
  const state = { down: false, calls: 0 }
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      state.calls += 1
      if (state.down) return Response.json({ error: { message: "upstream failed" } }, { status: 500 })
      const body = (await request.json()) as { stream?: boolean }
      const usage = { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 }
      const base = { id: "c", created: 0, model: "m" }
      if (!body.stream)
        return Response.json({
          ...base,
          object: "chat.completion",
          choices: [{ index: 0, message: { role: "assistant", content: answer }, finish_reason: "stop" }],
          usage,
        })
      const chunk = {
        ...base,
        object: "chat.completion.chunk",
        choices: [{ index: 0, delta: { content: answer }, finish_reason: "stop" }],
        usage,
      }
      return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
        headers: { "content-type": "text/event-stream" },
      })
    },
  })
  return { state, server, url: `http://127.0.0.1:${server.port}` }
}

const price = { inputPerMTok: 1, outputPerMTok: 1 }
const evidence = {
  samples: 200,
  successes: 198,
  measuredFrom: "2026-01-01T00:00:00.000Z",
  measuredTo: "2026-02-01T00:00:00.000Z",
  source: "load test report",
}

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-switch-"))
  const config = await Config.load({ directory })
  const main = provider("from main")
  const spare = provider("from spare")
  const builder = await Builder.create(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    files: FileStore.memory(),
    runs: Store.memory(),
    env: {},
    providers: ProviderStore.memory(),
    secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 1).toString("base64") } },
    native: { workspaceDir: path.join(directory, "workspace") },
  })
  const add = async (name: string, model: string, baseUrl: string) => {
    const saved = await builder.providers.create(
      Provider.CreateInput.parse({
        name,
        models: [model],
        baseUrl,
        apiKey: `key-${name}`,
        pricing: { [model]: price },
      }),
      adminActor,
    )
    if (!("provider" in saved)) throw new Error(JSON.stringify(saved))
    return saved.provider.id
  }
  const mainID = await add("main", "model-main", main.url)
  const spareID = await add("spare", "model-spare", spare.url)

  const settings = async (patch: Partial<Settings.Info>) => {
    const current = builder.settings.get()
    const saved = await builder.settings.update({ ...current, ...patch })
    if ("errors" in saved) throw new Error(JSON.stringify(saved.errors))
  }
  const approvals = (patch: Partial<ProviderSwitch.Platform> = {}): ProviderSwitch.Platform => ({
    threshold: { minimumSamples: 100, minimumSuccessRate: 0.95 },
    destinations: [{ id: "eu", providers: [spareID] }],
    pairs: [
      {
        from: { provider: mainID, model: "model-main" },
        to: { provider: spareID, model: "model-spare" },
        evidence,
        supports: { tools: true, strictSchemas: true, attachments: false },
      },
    ],
    ...patch,
  })
  await settings({
    retry: { attempts: 0, baseMs: 1, maxMs: 1 },
    modelProfiles: [{ id: "spare", provider: spareID, model: "model-spare", fallbacks: [] }],
  })

  const spec = (input: object = {}) =>
    AgentSpec.Input.parse({
      name: "clerk",
      provider: mainID,
      providerSwitch: { profiles: ["spare"], destinations: ["eu"] },
      ...input,
    })
  return {
    builder,
    main,
    spare,
    mainID,
    spareID,
    settings,
    approvals,
    spec,
    async create(input: object = {}) {
      const saved = await builder.agents.create(spec(input), adminActor)
      if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
      return saved.spec
    },
    async refusal(input: object = {}) {
      const saved = await builder.agents.create(spec(input), adminActor)
      return "errors" in saved ? saved.errors.map((error) => error.message).join("; ") : undefined
    },
    async [Symbol.asyncDispose]() {
      await builder.close()
      main.server.stop(true)
      spare.server.stop(true)
      await rm(directory, { recursive: true, force: true })
    },
  }
}

type Context = Awaited<ReturnType<typeof setup>>

/** Runs once and reads the run's stored events and audit. */
async function ran(ctx: Context, agentID: string) {
  const events: { type: string; runID: string }[] = []
  const stop = ctx.builder.engine.subscribeAll((event) => {
    if ("seq" in event) events.push(event)
  })
  const result = await ctx.builder.engine.run({ task: "go", agentID })
  stop?.()
  const audit = await ctx.builder.auditRun(events[0]!.runID, adminActor)
  return { result, events, audit: audit!.run }
}

describe("enabling an approved provider switch", () => {
  test("is refused without an approved pair, without a threshold and below it", async () => {
    await using ctx = await setup()
    expect(await ctx.refusal()).toContain("No provider pair is approved")

    await ctx.settings({ providerSwitch: ctx.approvals({ threshold: undefined }) })
    expect(await ctx.refusal()).toContain("No reliability threshold is set")

    await ctx.settings({
      providerSwitch: ctx.approvals({ threshold: { minimumSamples: 500, minimumSuccessRate: 0.5 } }),
    })
    expect(await ctx.refusal()).toContain("does not reach the threshold")

    await ctx.settings({ providerSwitch: ctx.approvals({ destinations: [] }) })
    expect(await ctx.refusal()).toContain("none of the permitted destinations")

    await ctx.settings({ providerSwitch: ctx.approvals() })
    expect(await ctx.refusal()).toBeUndefined()
  })

  test("has no default threshold and no default pair", () => {
    expect(Settings.Info.parse({}).providerSwitch).toBeUndefined()
    expect(Settings.Info.parse({ providerSwitch: {} }).providerSwitch).toEqual({ destinations: [], pairs: [] })
  })

  test("is not combined with plain fallbacks", () => {
    expect(() =>
      AgentSpec.Input.parse({
        name: "clerk",
        provider: "prv_0190a000-0000-7000-8000-000000000000",
        fallbacks: [{ provider: "prv_0190a000-0000-7000-8000-000000000000", model: "m" }],
        providerSwitch: { profiles: ["spare"], destinations: ["eu"] },
      }),
    ).toThrow("replaces them")
  })
})

describe("a released agent with an approved provider switch", () => {
  test("pins its alternatives, switches once and accounts for the failed attempt", async () => {
    await using ctx = await setup()
    await ctx.settings({ providerSwitch: ctx.approvals() })
    const clerk = await ctx.create()
    expect(ctx.builder.agents.release(clerk.id, 1)?.manifest.agent.model.alternatives).toEqual([
      { profile: "spare", provider: ctx.spareID, model: "model-spare", destination: "eu" },
    ])

    ctx.main.state.down = true
    const { result, events, audit } = await ran(ctx, clerk.id)
    expect(result.answer).toBe("from spare")
    expect(events.filter((event) => event.type === "model.switched")).toMatchObject([
      { fromProvider: ctx.mainID, toProvider: ctx.spareID, to: "model-spare", reason: "provider", approved: true },
    ])
    expect(audit.attempts).toMatchObject([{ model: "model-main", provider: ctx.mainID, billing: "unknown" }])
    expect(audit.steps).toMatchObject([{ model: "model-spare", provider: ctx.spareID }])
    expect(audit.usage).toMatchObject({ tokens: "partial", cost: "partial", unreportedAttempts: 1 })
    expect(audit.usage.total.cost).toBeGreaterThan(0)
  })

  test.each([
    ["the destination", "destination_revoked", { destinations: [] }],
    ["the pair", "pair_revoked", { pairs: [] }],
    ["the threshold", "evidence_insufficient", { threshold: undefined }],
  ])("stops when %s is revoked after publishing", async (_name, kept, patch) => {
    await using ctx = await setup()
    await ctx.settings({ providerSwitch: ctx.approvals() })
    const clerk = await ctx.create()
    await ctx.settings({ providerSwitch: ctx.approvals(patch) })

    ctx.main.state.down = true
    const { result, events, audit } = await ran(ctx, clerk.id)
    expect(result.status).toBe("failed")
    expect(events.filter((event) => event.type === "model.failed")).toMatchObject([{ kept }])
    expect(ctx.spare.state.calls).toBe(0)
    expect(audit.usage).toMatchObject({ tokens: "missing", cost: "missing", unreportedAttempts: 1 })
  })

  test("stops when its model profile is revoked", async () => {
    await using ctx = await setup()
    await ctx.settings({ providerSwitch: ctx.approvals() })
    const clerk = await ctx.create()
    await ctx.settings({ modelProfiles: [] })
    ctx.main.state.down = true
    expect((await ran(ctx, clerk.id)).events.filter((event) => event.type === "model.failed")).toMatchObject([
      { kept: "profile_revoked" },
    ])
    expect(ctx.spare.state.calls).toBe(0)
  })

  test("does not switch when the call may not fit the remaining budget", async () => {
    await using ctx = await setup()
    await ctx.settings({ providerSwitch: ctx.approvals() })
    const clerk = await ctx.create({ limits: { budget: { maxCost: 0.000001 } } })
    ctx.main.state.down = true
    expect((await ran(ctx, clerk.id)).events.filter((event) => event.type === "model.failed")).toMatchObject([
      { kept: "budget" },
    ])
    expect(ctx.spare.state.calls).toBe(0)
  })

  test("refuses approvals that name an unknown model", async () => {
    await using ctx = await setup()
    const approvals = ctx.approvals()
    const saved = await ctx.builder.settings.update({
      ...ctx.builder.settings.get(),
      providerSwitch: { ...approvals, pairs: [{ ...approvals.pairs[0]!, to: { provider: ctx.spareID, model: "x" } }] },
    })
    expect("errors" in saved && saved.errors.map((error) => error.path.join("."))).toEqual([
      "providerSwitch.pairs.0.to.model",
    ])
  })
})

describe("without configured alternatives", () => {
  test("a failure is what it was: no switch, no new event and an unchanged release", async () => {
    await using ctx = await setup()
    const clerk = await ctx.create({ providerSwitch: undefined })
    const release = ctx.builder.agents.release(clerk.id, 1)!
    expect(release.manifest.agent.model).not.toHaveProperty("alternatives")

    // Approving a pair changes nothing for an agent that did not opt in.
    await ctx.settings({ providerSwitch: ctx.approvals() })
    ctx.main.state.down = true
    const { result, events } = await ran(ctx, clerk.id)
    expect(result.status).toBe("failed")
    expect(events.map((event) => event.type).filter((type) => type.startsWith("model."))).toEqual([])
    expect(ctx.spare.state.calls).toBe(0)
  })

  test("plain fallbacks still switch, with the same release as before", async () => {
    await using ctx = await setup()
    const clerk = await ctx.create({
      providerSwitch: undefined,
      fallbacks: [{ provider: ctx.spareID, model: "model-spare" }],
    })
    expect(ctx.builder.agents.release(clerk.id, 1)?.manifest.agent.model).toEqual({
      provider: ctx.mainID,
      kind: "openai-compatible",
      model: "model-main",
      fallbacks: [{ provider: ctx.spareID, model: "model-spare" }],
    })
    ctx.main.state.down = true
    const { result, events } = await ran(ctx, clerk.id)
    expect(result.answer).toBe("from spare")
    const switched = events.filter((event) => event.type === "model.switched")
    expect(switched).toMatchObject([{ from: "model-main", to: "model-spare" }])
    expect(switched[0]).not.toHaveProperty("approved")
  })
})
