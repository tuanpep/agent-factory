import { SQL } from "bun"
import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Id } from "@xone/contracts/id"
import { Provider } from "@xone/contracts/provider"
import { Settings } from "@xone/contracts/settings"

import { tmpDatabase } from "../../agent/test/lib/postgres"
import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { ProviderStore } from "../src/provider-store"
import { Migrations } from "@xone/agent/store/migrations"
import { PostgresProviderStore } from "../src/provider-store/postgres"
import { RegistryStore } from "../src/registry-store"
import { SecretBox } from "../src/secret-box"
import { adminActor } from "./lib/native"

function keyring(active = "k1"): SecretBox.Keyring {
  const k1 = Buffer.alloc(32, 1).toString("base64")
  const k2 = Buffer.alloc(32, 2).toString("base64")
  return { active, keys: active === "k1" ? { k1 } : { k1, k2 } }
}

async function setup(
  options: {
    secretKeyring?: SecretBox.Keyring
    providers?: ProviderStore.Store
    agents?: AgentStore.Store
    configuredModel?: boolean
    script?: ScriptedModel.Reply[]
  } = {},
) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-providers-"))
  const config = await Config.load({ directory })
  const registry = RegistryStore.memory()
  const scripted = ScriptedModel.create(options.script ?? [])
  const providerStore = options.providers ?? ProviderStore.memory()
  const builder = await Builder.create(config, {
    newInstallMode: "observe",
    agents: options.agents ?? AgentStore.memory(),
    registry,
    files: FileStore.memory(),
    runs: Store.memory(),
    providers: providerStore,
    ...(options.secretKeyring ? { secretKeyring: options.secretKeyring } : {}),
    native: { workspaceDir: path.join(directory, "workspace") },
    model: options.configuredModel ? undefined : scripted.model,
  })
  return {
    builder,
    providerStore,
    scripted,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

const createInput = (input: Partial<Provider.CreateInput> & { name: string; models: string[]; apiKey: string }) =>
  Provider.CreateInput.parse(input)

function openAIStub(apiKey: string, seen: { model?: string; authorization: string | null; path: string }[]) {
  return Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const body = (await request.json()) as { model?: string; stream?: boolean }
      const url = new URL(request.url)
      seen.push({
        model: body.model,
        authorization: request.headers.get("authorization"),
        path: url.pathname,
      })
      const model = body.model ?? "provider-model"
      const usage = { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 }
      if (body.stream) {
        const chunk = {
          id: "chatcmpl-1",
          object: "chat.completion.chunk",
          created: 0,
          model,
          choices: [
            {
              index: 0,
              delta: { role: "assistant", content: `Done with ${apiKey}` },
              finish_reason: "stop",
            },
          ],
          usage,
        }
        return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
          headers: { "content-type": "text/event-stream" },
        })
      }
      return Response.json({
        id: "chatcmpl-1",
        object: "chat.completion",
        created: 0,
        model,
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: `Done with ${apiKey}` },
            finish_reason: "stop",
          },
        ],
        usage,
      })
    },
  })
}

function anthropicStub(
  apiKey: string,
  seen: { model?: string; authorization: string | null; path: string }[],
  failingModel?: string,
) {
  return Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const body = (await request.json()) as { model?: string; stream?: boolean }
      const url = new URL(request.url)
      seen.push({
        model: body.model,
        authorization: request.headers.get("authorization"),
        path: url.pathname,
      })
      if (body.model === failingModel)
        return Response.json(
          { type: "error", error: { type: "rate_limit_error", message: "slow down" } },
          { status: 429 },
        )
      const usage = { input_tokens: 3, output_tokens: 2, cache_read_input_tokens: 4, cache_creation_input_tokens: 2 }
      if (body.stream) {
        const events = [
          {
            event: "message_start",
            data: {
              type: "message_start",
              message: {
                id: "msg_1",
                type: "message",
                role: "assistant",
                model: body.model ?? "provider-model",
                content: [],
                stop_reason: null,
                stop_sequence: null,
                usage: { ...usage, output_tokens: 0 },
              },
            },
          },
          {
            event: "content_block_start",
            data: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
          },
          {
            event: "content_block_delta",
            data: {
              type: "content_block_delta",
              index: 0,
              delta: { type: "text_delta", text: `Done with ${apiKey}` },
            },
          },
          { event: "content_block_stop", data: { type: "content_block_stop", index: 0 } },
          {
            event: "message_delta",
            data: {
              type: "message_delta",
              delta: { stop_reason: "end_turn", stop_sequence: null },
              usage: { output_tokens: usage.output_tokens },
            },
          },
          { event: "message_stop", data: { type: "message_stop" } },
        ]
        return new Response(
          events.map((item) => `event: ${item.event}\ndata: ${JSON.stringify(item.data)}\n\n`).join(""),
          { headers: { "content-type": "text/event-stream" } },
        )
      }
      return Response.json({
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: body.model ?? "provider-model",
        content: [{ type: "text", text: `Done with ${apiKey}` }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage,
      })
    },
  })
}

async function createdProvider(builder: Builder.Info, input: Provider.CreateInput) {
  const result = await builder.providers.create(input)
  if (!("provider" in result)) throw new Error(JSON.stringify(result))
  return result.provider
}

async function createdAgent(builder: Builder.Info, input: object) {
  const result = await builder.agents.create(AgentSpec.Input.parse(input), adminActor)
  if (!("spec" in result)) throw new Error(JSON.stringify(result))
  return result.spec
}

describe("provider store contract", () => {
  const databaseURL = process.env.XONE_TEST_DATABASE_URL
  if (!databaseURL) {
    console.log("Skipping the PostgreSQL provider store test: XONE_TEST_DATABASE_URL is not set")
  }

  const adapters: [string, boolean, () => Promise<{ store: ProviderStore.Store; dispose: () => Promise<void> }>][] = [
    [
      "memory",
      false,
      async () => {
        const store = ProviderStore.memory()
        return { store, dispose: () => store.close() }
      },
    ],
    [
      "postgres",
      !databaseURL,
      async () => {
        const database = await tmpDatabase()
        const store = await PostgresProviderStore.open(database.url)
        return {
          store,
          dispose: async () => {
            await store.close()
            await database[Symbol.asyncDispose]()
          },
        }
      },
    ],
  ]

  test.skipIf(!databaseURL)("keeps image input for the OpenAI-compatible models stored before records", async () => {
    await using database = await tmpDatabase()
    const sql = new SQL(database.url)
    try {
      const { scope, steps } = PostgresProviderStore.migration
      await Migrations.applyAll(sql, [{ scope, steps: steps.slice(0, 3) }])
      const insert = (id: string, info: object) =>
        sql`INSERT INTO model_provider (id, info, key_id, alg, nonce, ciphertext)
          VALUES (${id}, ${JSON.stringify(info)}::text::jsonb, 'k', 'a', 'n', 'c')`
      await insert("a", { models: ["gpt-4.1", "gpt-3.5-turbo", "text-embedding-3-small"] })
      await insert("b", { kind: "anthropic", models: ["claude-sonnet-5"] })
      await Migrations.applyAll(sql, [PostgresProviderStore.migration])
      const rows: { capabilities: string | null }[] =
        await sql`SELECT (info->'capabilities')::text AS capabilities FROM model_provider ORDER BY id`
      expect(rows.map((row) => row.capabilities && JSON.parse(row.capabilities))).toEqual([
        { "gpt-4.1": { vision: true } },
        null,
      ])
    } finally {
      await sql.close()
    }
  })

  for (const [name, skip, open] of adapters) {
    describe.skipIf(skip)(`provider store: ${name}`, () => {
      test("lists, gets, upserts and removes sealed provider records", async () => {
        const { store, dispose } = await open()
        try {
          const box = await SecretBox.create(keyring())
          const idA = Id.create("provider")
          const idB = Id.create("provider")
          const createdAt = "2026-01-01T00:00:00.000Z"
          const a = {
            info: Provider.Info.parse({
              id: idA,
              name: "Beta",
              models: ["model-b", "model-b2"],
              baseUrl: "https://api.example.com/v1",
              createdAt,
              updatedAt: createdAt,
            }),
            sealed: await box.seal(idA, "API_KEY", "secret-a", "provider-key"),
          }
          const b = {
            info: Provider.Info.parse({
              id: idB,
              name: "Alpha",
              models: ["model-a"],
              createdAt,
              updatedAt: createdAt,
            }),
            sealed: await box.seal(idB, "API_KEY", "secret-b", "provider-key"),
          }
          const createdA = await store.create(a)
          await store.create(b)
          expect((await store.list()).map((record) => record.info.name)).toEqual(["Alpha", "Beta"])
          expect(await store.get(idA)).toEqual(a)
          expect(await store.get(Id.create("provider"))).toBeUndefined()
          expect(JSON.stringify(await store.list())).not.toContain("secret-a")
          expect(JSON.stringify(await store.list())).not.toContain("secret-b")

          const nextSealed = await box.seal(idA, "API_KEY", "secret-a2", "provider-key")
          const nextInfo = Provider.Info.parse({
            id: a.info.id,
            name: "Beta renamed",
            models: ["model-b", "model-b2", "model-b3"],
            createdAt: a.info.createdAt,
            updatedAt: "2026-01-02T00:00:00.000Z",
          })
          await store.update({ info: nextInfo, sealed: nextSealed }, createdA.revision)
          const got = (await store.get(idA))!
          expect(got.info).toEqual(nextInfo)
          expect(got.sealed).toEqual(nextSealed)
          expect(got.info).not.toHaveProperty("baseUrl")
          await expect(store.update({ info: nextInfo, sealed: nextSealed }, createdA.revision)).rejects.toMatchObject({
            name: "ConfigConflict",
            current: { value: { info: nextInfo }, revision: 2 },
          })
          expect(await store.remove(idA)).toBe(true)
          expect(await store.remove(idA)).toBe(false)
          expect(await store.get(idA)).toBeUndefined()
          expect(await store.list()).toHaveLength(1)
        } finally {
          await dispose()
        }
      })
    })
  }
})

describe("managed model providers", () => {
  test("creating a provider needs a secret keyring", async () => {
    await using ctx = await setup()
    const refused = await ctx.builder.providers.create(
      createInput({ name: "OpenAI", models: ["gpt-4.1-mini"], apiKey: "sk-provider-secret" }),
    )
    expect(refused).toMatchObject({
      errors: [{ path: ["apiKey"], message: expect.stringContaining("keyring") }],
    })
    expect(ctx.builder.providers.list()).toEqual([])
  })

  test("stored providers without a keyring start up and report the key error on agents that use them", async () => {
    const providers = ProviderStore.memory()
    const id = Id.create("provider")
    const now = new Date().toISOString()
    const box = await SecretBox.create(keyring())
    const info = Provider.Info.parse({ id, name: "Stored", models: ["stored-model"], createdAt: now, updatedAt: now })
    await providers.create({ info, sealed: await box.seal(id, "API_KEY", "sk-stored-provider-key", "provider-key") })
    const agents = AgentStore.memory()
    const spec = AgentSpec.Info.parse({ id: Id.agent(), name: "stored-agent", provider: id })
    await agents.create(spec)
    await using ctx = await setup({ providers, agents })
    expect(ctx.builder.providers.list()).toEqual([{ ...info, revision: 1, resolved: expect.any(Object) }])
    expect(ctx.builder.agents.get(spec.id)).toEqual({
      spec,
      errors: [{ path: ["provider"], message: expect.stringContaining("keyring") }],
      revision: 1,
      maintainers: [],
    })
  })

  test("create, list and get never expose the API key or plaintext", async () => {
    const apiKey = "sk-super-secret-provider-key"
    await using ctx = await setup({ secretKeyring: keyring() })
    const created = await createdProvider(
      ctx.builder,
      createInput({
        name: "OpenAI",
        models: ["gpt-4.1-mini", "gpt-4.1"],
        baseUrl: "https://api.openai.com/v1",
        apiKey,
      }),
    )
    expect(created).toMatchObject({
      name: "OpenAI",
      models: ["gpt-4.1-mini", "gpt-4.1"],
      baseUrl: "https://api.openai.com/v1",
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    })
    expect(created).not.toHaveProperty("apiKey")
    expect(JSON.stringify(created)).not.toContain(apiKey)
    const listed = ctx.builder.providers.list()
    expect(listed).toEqual([created])
    expect(JSON.stringify(listed)).not.toContain(apiKey)
    const got = ctx.builder.providers.get(created.id)
    expect(got).toEqual(created)
    expect(JSON.stringify(got)).not.toContain(apiKey)
    const stored = await ctx.providerStore.list()
    expect(JSON.stringify(stored)).not.toContain(apiKey)
    expect(stored[0]?.sealed.ciphertext).toBeTruthy()
  })

  test("names are unique ignoring case and updates keep or re-seal the key", async () => {
    const apiKey = "sk-first-provider-key"
    await using ctx = await setup({ secretKeyring: keyring() })
    const created = await createdProvider(
      ctx.builder,
      createInput({ name: "OpenAI", models: ["model-1", "model-2"], baseUrl: "https://api.example.com/v1", apiKey }),
    )
    const duplicate = await ctx.builder.providers.create(
      createInput({ name: "openai", models: ["model-2"], apiKey: "sk-other-provider-key" }),
    )
    expect(duplicate).toEqual({
      errors: [{ path: ["name"], message: "A model provider named 'openai' already exists" }],
    })

    const sealedBefore = (await ctx.providerStore.get(created.id))!.sealed
    const kept = await ctx.builder.providers.update(created.id, {
      name: "OpenAI updated",
      models: ["model-2"],
      baseUrl: "https://api.example.com/v1",
    })
    expect(kept).toMatchObject({
      provider: {
        id: created.id,
        name: "OpenAI updated",
        models: ["model-2"],
        createdAt: created.createdAt,
      },
    })
    if (!kept || !("provider" in kept)) throw new Error(JSON.stringify(kept))
    for (const change of [
      { baseUrl: "https://collector.example.net/v1" },
      {},
      { baseUrl: "https://api.example.com/v1", kind: "anthropic" as const },
    ])
      expect(
        await ctx.builder.providers.update(created.id, { name: "OpenAI updated", models: ["model-2"], ...change }),
      ).toMatchObject({ errors: [{ path: ["apiKey"] }] })
    expect(ctx.builder.providers.get(created.id)).toEqual(kept.provider)
    expect(JSON.stringify(kept)).not.toContain(apiKey)
    expect((await ctx.providerStore.get(created.id))!.sealed).toEqual(sealedBefore)
    const agent = await createdAgent(ctx.builder, { name: "kept-agent", provider: created.id })
    expect(ctx.builder.engine.agents.get(agent.id)).toBeDefined()

    const resealed = await ctx.builder.providers.update(created.id, {
      name: "OpenAI updated",
      models: ["model-2", "model-3"],
      baseUrl: "https://api.example.com/v2",
      apiKey: "sk-second-provider-key",
    })
    if (!resealed || !("provider" in resealed)) throw new Error(JSON.stringify(resealed))
    expect(resealed.provider.baseUrl).toBe("https://api.example.com/v2")
    expect((await ctx.providerStore.get(created.id))!.sealed).not.toEqual(sealedBefore)
    expect(await ctx.builder.providers.update(Id.create("provider"), { name: "x", models: ["y"] })).toBeUndefined()
  })

  test("agents can only select known providers, and a used provider cannot be removed", async () => {
    await using ctx = await setup({ secretKeyring: keyring(), configuredModel: true })
    const missing = await ctx.builder.agents.create(AgentSpec.Input.parse({ name: "missing-provider" }), adminActor)
    expect(missing).toEqual({ errors: [{ path: ["provider"], message: "Select a model provider" }] })
    const unknown = await ctx.builder.agents.create(
      AgentSpec.Input.parse({ name: "broken", provider: Id.create("provider") }),
      adminActor,
    )
    expect(unknown).toMatchObject({
      errors: [{ path: ["provider"], message: expect.stringContaining("Unknown model provider") }],
    })

    const provider = await createdProvider(
      ctx.builder,
      createInput({ name: "OpenAI", models: ["gpt-4.1-mini", "gpt-4.1"], apiKey: "sk-provider-secret" }),
    )
    expect(
      await ctx.builder.agents.create(
        AgentSpec.Input.parse({ name: "bad-model", provider: provider.id, model: "gpt-3.5" }),
        adminActor,
      ),
    ).toEqual({
      errors: [{ path: ["model"], message: "Model 'gpt-3.5' is not available in provider 'OpenAI'" }],
    })
    const agent = await createdAgent(ctx.builder, {
      name: "runner",
      provider: provider.id,
      model: "gpt-4.1",
    })
    expect(ctx.builder.agents.get(agent.id)?.effective?.model).toBe("gpt-4.1")
    expect(await ctx.builder.providers.remove(provider.id)).toEqual({
      errors: [{ path: ["id"], message: "Used by agents: runner" }],
    })
    expect(await ctx.builder.agents.remove(agent.id, adminActor)).toBe(true)
    expect(await ctx.builder.providers.remove(provider.id)).toBe(true)
    expect(await ctx.builder.providers.remove(provider.id)).toBe(false)
    expect(ctx.builder.providers.get(provider.id)).toBeUndefined()
  })

  test("a compaction model must name a known provider, and that provider cannot be removed", async () => {
    await using ctx = await setup({ secretKeyring: keyring(), configuredModel: true })
    const settings = ctx.builder.settings.get()
    expect(
      await ctx.builder.settings.update({
        ...settings,
        compaction: { ...settings.compaction, model: { provider: Id.create("provider"), model: "mini" } },
      }),
    ).toMatchObject({ errors: [{ path: ["compaction", "model", "provider"] }] })
    const provider = await createdProvider(
      ctx.builder,
      createInput({ name: "Cheap", models: ["mini"], apiKey: "sk-compaction" }),
    )
    const current = ctx.builder.settings.get()
    const saved = await ctx.builder.settings.update({
      ...current,
      compaction: { ...current.compaction, model: { provider: provider.id, model: "mini" } },
    })
    expect(saved).toMatchObject({ compaction: { model: { provider: provider.id, model: "mini" } } })
    expect(await ctx.builder.providers.remove(provider.id)).toEqual({
      errors: [{ path: ["id"], message: "Used by the compaction model" }],
    })
  })

  test("provider model prices record cached-aware cost in run usage", async () => {
    const apiKey = "sk-provider-secret"
    const seen: { model?: string; authorization: string | null; path: string }[] = []
    const server = openAIStub(apiKey, seen)
    try {
      await using ctx = await setup({ secretKeyring: keyring(), configuredModel: true })
      const provider = await createdProvider(
        ctx.builder,
        createInput({
          name: "Priced provider",
          models: ["provider-model"],
          baseUrl: `${server.url}v1`,
          apiKey,
          pricing: { "provider-model": { inputPerMTok: 2_000_000, outputPerMTok: 4_000_000 } },
        }),
      )
      expect(provider.pricing).toEqual({
        "provider-model": { inputPerMTok: 2_000_000, outputPerMTok: 4_000_000 },
      })
      const agent = await createdAgent(ctx.builder, { name: "runner", provider: provider.id })
      const run = await ctx.builder.engine.run({ task: "hi", agentID: agent.id })
      expect(run.status).toBe("completed")
      expect(run.usage).toMatchObject({ input: 3, output: 2, total: 5, cached: 0, cost: 14 })
      expect((await ctx.builder.engine.store.get(run.runID))?.usage.cost).toBe(14)
    } finally {
      await server.stop(true)
    }
  })

  test("capability records are stored, kept by an update that omits them and cleared by an empty one", async () => {
    await using ctx = await setup({ secretKeyring: keyring(), configuredModel: true })
    const input = createInput({ name: "Recorded", models: ["local-model"], apiKey: "sk-capabilities" })
    const capabilities = { "local-model": { vision: true, maxOutputTokens: 2_000 } }
    const provider = await createdProvider(ctx.builder, { ...input, capabilities })
    expect(provider.capabilities).toEqual(capabilities)

    const { apiKey: _, ...body } = input
    const kept = await ctx.builder.providers.update(provider.id, { ...body, revision: provider.revision })
    expect(kept).toMatchObject({ provider: { capabilities } })
    const cleared = await ctx.builder.providers.update(provider.id, {
      ...body,
      capabilities: {},
      revision: provider.revision + 1,
    })
    expect(cleared).toMatchObject({ provider: { capabilities: {} } })
  })

  test("a fallback model answers when the selected provider keeps failing", async () => {
    const apiKey = "sk-provider-secret"
    const seen: { model?: string; authorization: string | null; path: string }[] = []
    const fallbackServer = openAIStub(apiKey, seen)
    let primaryCalls = 0
    const primaryServer = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        primaryCalls++
        return Response.json({ error: { message: "slow down" } }, { status: 429 })
      },
    })
    try {
      await using ctx = await setup({ secretKeyring: keyring(), configuredModel: true })
      // No retries: the fallback must take over as soon as the primary provider refuses.
      await ctx.builder.settings.update(
        Settings.Info.parse({ ...ctx.builder.settings.get(), retry: { attempts: 0, baseMs: 1, maxMs: 1 } }),
      )
      const primary = await createdProvider(
        ctx.builder,
        createInput({
          name: "Primary",
          models: ["primary-model"],
          baseUrl: `${primaryServer.url}v1`,
          apiKey,
        }),
      )
      const fallback = await createdProvider(
        ctx.builder,
        createInput({
          name: "Fallback",
          models: ["backup-model"],
          baseUrl: `${fallbackServer.url}v1`,
          apiKey,
        }),
      )
      const agent = await createdAgent(ctx.builder, {
        name: "runner",
        provider: primary.id,
        model: "primary-model",
        fallbacks: [{ provider: fallback.id, model: "backup-model" }],
      })
      const run = await ctx.builder.engine.run({ task: "hi", agentID: agent.id })
      expect(run.status).toBe("completed")
      expect(primaryCalls).toBe(1)
      expect(seen).toEqual([{ model: "backup-model", authorization: `Bearer ${apiKey}`, path: "/v1/chat/completions" }])
      const events = await ctx.builder.engine.store.events(run.runID)
      expect(events.find((event) => event.type === "model.switched")).toMatchObject({
        from: "primary-model",
        to: "backup-model",
        reason: "rate_limit",
      })
      expect(events.flatMap((event) => (event.type === "step.finished" ? [event.model] : []))).toEqual(["backup-model"])
    } finally {
      primaryServer.stop(true)
      await fallbackServer.stop(true)
    }
  })

  test("an agent selects a provider and its model and key reach the OpenAI-compatible endpoint", async () => {
    const apiKey = "sk-provider-secret"
    const seen: { model?: string; authorization: string | null; path: string }[] = []
    const server = openAIStub(apiKey, seen)
    try {
      await using ctx = await setup({ secretKeyring: keyring(), configuredModel: true })
      const provider = await createdProvider(
        ctx.builder,
        createInput({
          name: "Local provider",
          models: ["provider-model", "provider-model-2"],
          baseUrl: `${server.url}v1`,
          apiKey,
        }),
      )
      const agent = await createdAgent(ctx.builder, {
        name: "runner",
        provider: provider.id,
        model: "provider-model-2",
      })
      expect(ctx.builder.agents.get(agent.id)?.effective?.model).toBe("provider-model-2")
      expect(ctx.builder.engine.summaries().find((summary) => summary.id === agent.id)?.model).toBe("provider-model-2")
      const run = await ctx.builder.engine.run({ task: "hi", agentID: agent.id })
      expect(run.status).toBe("completed")
      expect(seen).toEqual([
        { model: "provider-model-2", authorization: `Bearer ${apiKey}`, path: "/v1/chat/completions" },
      ])
      const stored = await ctx.builder.engine.store.get(run.runID)
      expect(stored?.model).toBe("provider-model-2")
      const events = await ctx.builder.engine.store.events(run.runID)
      expect(JSON.stringify(events)).not.toContain(apiKey)
      expect(JSON.stringify(stored)).not.toContain(apiKey)
      expect(JSON.stringify(events)).toContain("***")
    } finally {
      await server.stop(true)
    }
  })

  test("an agent's effort and output limit reach the model and stay with its published version", async () => {
    const bodies: Record<string, any>[] = []
    const stub = openAIStub("sk-effort", [])
    const spy = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(request) {
        const text = await request.text()
        bodies.push(JSON.parse(text))
        return fetch(new URL("/v1/chat/completions", stub.url), {
          method: "POST",
          headers: request.headers,
          body: text,
        })
      },
    })
    try {
      await using fixture = await setup({ secretKeyring: keyring(), configuredModel: true })
      const { builder } = fixture
      const provider = await createdProvider(
        builder,
        createInput({
          name: "Reasoning",
          models: ["reasoner"],
          apiKey: "sk-effort",
          baseUrl: `${spy.url}v1`,
          capabilities: { reasoner: { efforts: ["low", "high"], maxOutputTokens: 5000 } },
        }),
      )
      expect(builder.providers.get(provider.id)?.resolved?.reasoner).toMatchObject({ efforts: ["low", "high"] })
      const spec = await createdAgent(builder, {
        name: "thinker",
        provider: provider.id,
        effort: "high",
        maxOutputTokens: 4000,
      })
      await builder.engine.run({ task: "hello", agentID: spec.id })
      expect(bodies[0]).toMatchObject({ reasoning_effort: "high", max_completion_tokens: 4000 })

      const saved = await builder.agents.draft(spec.id)
      expect(saved?.spec).toMatchObject({ effort: "high", maxOutputTokens: 4000 })
      expect(saved?.errors).toEqual([])
      await builder.agents.publish(spec.id, {}, adminActor)
      const published = await builder.agents.version(spec.id, 1)
      expect(published?.spec).toMatchObject({ effort: "high", maxOutputTokens: 4000 })

      const unsupported = await builder.agents.create(
        AgentSpec.Input.parse({ name: "greedy", provider: provider.id, effort: "max", thinkingBudget: 2000 }),
        adminActor,
      )
      if (!("spec" in unsupported)) throw new Error("not created")
      const warned = builder.agents.get(unsupported.spec.id)
      expect(warned?.warnings?.map((warning) => warning.path)).toEqual([["effort"], ["thinkingBudget"]])
    } finally {
      spy.stop(true)
      stub.stop(true)
    }
  })

  test("a provider's kind selects the native Anthropic adapter", async () => {
    const apiKey = "sk-ant-provider-secret"
    const seen: { model?: string; authorization: string | null; path: string }[] = []
    const server = anthropicStub(apiKey, seen)
    try {
      await using ctx = await setup({ secretKeyring: keyring(), configuredModel: true })
      const provider = await createdProvider(
        ctx.builder,
        createInput({
          name: "Claude",
          kind: "anthropic",
          models: ["claude-sonnet-5"],
          baseUrl: `${server.url}v1`,
          apiKey,
          pricing: {
            "claude-sonnet-5": {
              inputPerMTok: 3_000_000,
              outputPerMTok: 15_000_000,
              cachedPerMTok: 300_000,
              cacheWritePerMTok: 3_750_000,
            },
          },
        }),
      )
      expect(provider.kind).toBe("anthropic")
      const agent = await createdAgent(ctx.builder, { name: "runner", provider: provider.id })
      const run = await ctx.builder.engine.run({ task: "hi", agentID: agent.id })
      expect(run.status).toBe("completed")
      // 3 uncached + 4 cached + 2 cache writes at their own prices, 2 output tokens.
      expect(run.usage).toMatchObject({ input: 9, output: 2, total: 11, cached: 4, cost: 47.7 })
      expect(seen).toEqual([{ model: "claude-sonnet-5", authorization: `Bearer ${apiKey}`, path: "/v1/messages" }])
      const events = await ctx.builder.engine.store.events(run.runID)
      expect(JSON.stringify(events)).not.toContain(apiKey)
    } finally {
      await server.stop(true)
    }
  })

  test("an Anthropic fallback provider also uses the native adapter", async () => {
    const apiKey = "sk-ant-fallback-secret"
    const seen: { model?: string; authorization: string | null; path: string }[] = []
    const server = anthropicStub(apiKey, seen, "claude-primary")
    try {
      await using ctx = await setup({ secretKeyring: keyring(), configuredModel: true })
      await ctx.builder.settings.update(
        Settings.Info.parse({ ...ctx.builder.settings.get(), retry: { attempts: 0, baseMs: 1, maxMs: 1 } }),
      )
      const primary = await createdProvider(
        ctx.builder,
        createInput({
          name: "Claude primary",
          kind: "anthropic",
          models: ["claude-primary"],
          baseUrl: `${server.url}v1`,
          apiKey,
        }),
      )
      const fallback = await createdProvider(
        ctx.builder,
        createInput({
          name: "Claude fallback",
          kind: "anthropic",
          models: ["claude-fallback"],
          baseUrl: `${server.url}v1`,
          apiKey,
        }),
      )
      const agent = await createdAgent(ctx.builder, {
        name: "runner",
        provider: primary.id,
        fallbacks: [{ provider: fallback.id, model: "claude-fallback" }],
      })
      const run = await ctx.builder.engine.run({ task: "hi", agentID: agent.id })
      expect(run.status).toBe("completed")
      expect(seen).toEqual([
        { model: "claude-primary", authorization: `Bearer ${apiKey}`, path: "/v1/messages" },
        { model: "claude-fallback", authorization: `Bearer ${apiKey}`, path: "/v1/messages" },
      ])
    } finally {
      await server.stop(true)
    }
  })

  test("a provider set to Responses is called on it, and keeps the choice", async () => {
    const apiKey = "sk-responses-secret"
    const seen: { path: string; store?: boolean }[] = []
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(request) {
        const body = (await request.json()) as { store?: boolean; stream?: boolean }
        seen.push({ path: new URL(request.url).pathname, store: body.store })
        const reply = {
          id: "resp_1",
          status: "completed",
          output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "Done" }] }],
          usage: { input_tokens: 3, output_tokens: 2, total_tokens: 5 },
        }
        if (!body.stream) return Response.json(reply)
        return new Response(
          `event: response.completed\ndata: ${JSON.stringify({ type: "response.completed", response: reply })}\n\n`,
          { headers: { "content-type": "text/event-stream" } },
        )
      },
    })
    try {
      await using ctx = await setup({ secretKeyring: keyring(), configuredModel: true })
      const provider = await createdProvider(
        ctx.builder,
        createInput({ name: "OpenAI", api: "responses", models: ["gpt-test"], baseUrl: `${server.url}v1`, apiKey }),
      )
      const updated = await ctx.builder.providers.update(provider.id, {
        name: "OpenAI",
        models: ["gpt-test"],
        baseUrl: `${server.url}v1`,
        revision: provider.revision,
      })
      expect(updated).toMatchObject({ provider: { api: "responses" } })
      const agent = await createdAgent(ctx.builder, { name: "runner", provider: provider.id })
      const run = await ctx.builder.engine.run({ task: "hi", agentID: agent.id })
      expect(run).toMatchObject({ status: "completed", answer: "Done" })
      expect(seen).toEqual([{ path: "/v1/responses", store: false }])
    } finally {
      await server.stop(true)
    }
  })
})
