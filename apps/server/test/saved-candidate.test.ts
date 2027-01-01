/**
 * One saved configuration per run: what is selected is what gets validated, executed and recovered, however drafts and
 * labels move afterwards. Runs on the memory and PostgreSQL stores, with two real servers over the same stores (the
 * second one recovers) and a local OpenAI-compatible endpoint, so the model a run uses is observable.
 */
import { describe, expect, test } from "bun:test"

import { Store } from "@xone/agent/store"
import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { PostgresStore } from "@xone/agent/store/postgres"
import { PostgresAgentStore } from "@xone/builder/agent-store/postgres"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { ProviderStore } from "@xone/builder/provider-store"
import { PostgresProviderStore } from "@xone/builder/provider-store/postgres"
import { RegistryStore } from "@xone/builder/registry-store"
import { PostgresRegistryStore } from "@xone/builder/registry-store/postgres"
import { SecretStore } from "@xone/builder/secret-store"
import { PostgresSecretStore } from "@xone/builder/secret-store/postgres"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { PostgresToolboxStore } from "@xone/builder/toolbox-store/postgres"
import { Client } from "@xone/contracts/client"
import type { Run } from "@xone/contracts/run"

import { tmpDatabase, url } from "../../../packages/agent/test/lib/postgres"
import { tmpProject } from "../../../packages/agent/test/lib/project"
import { Server } from "../src/server"
import { ADMIN, adminSession, tokenFor } from "./lib/client"

if (!url) console.log("Skipping the PostgreSQL saved-candidate tests: XONE_TEST_DATABASE_URL is not set")

const PROVIDER_KEY = "synthetic-provider-key-0001"
const USER_SECRET = "synthetic-user-secret-0002"
const KEYRING = { active: "k1", keys: { k1: Buffer.alloc(32, 7).toString("base64") } }

interface ModelCall {
  model: string
  system: string
  tools: { name: string; parameters: unknown }[]
  results: number
}

/** A promise a test opens by hand, and one that says somebody is waiting at it. */
function gate(arrivals = 1) {
  const reached = Promise.withResolvers<void>()
  const opened = Promise.withResolvers<void>()
  let waiting = 0
  return {
    reached: reached.promise,
    open: () => opened.resolve(),
    async pass() {
      if (++waiting === arrivals) reached.resolve()
      await opened.promise
    },
  }
}

/**
 * The model endpoint. A root run reads the time, delegates to `helper`, then submits its result; a child answers. While
 * `hold` is set, the root's second call never returns, like a process that died in the middle of a run.
 */
function modelServer() {
  const calls: ModelCall[] = []
  const state: { hold?: ReturnType<typeof gate> } = {}
  const server = Bun.serve({
    port: 0,
    idleTimeout: 0,
    async fetch(request) {
      const body = (await request.json()) as {
        model: string
        stream?: boolean
        messages: { role: string; content?: string }[]
        tools?: { function: { name: string; parameters: unknown } }[]
      }
      // The only unstreamed call is the one that names a session.
      if (!body.stream)
        return Response.json({ choices: [{ message: { role: "assistant", content: "Title" }, finish_reason: "stop" }] })
      const call = {
        model: body.model,
        system: body.messages.find((message) => message.role === "system")?.content ?? "",
        tools: (body.tools ?? []).map((tool) => tool.function),
        results: body.messages.filter((message) => message.role === "tool").length,
      }
      calls.push(call)
      const has = (name: string) => call.tools.some((tool) => tool.name === name)
      const root = !call.system.includes("HELPER")
      if (root && call.results > 0 && state.hold) await state.hold.pass()
      if (root && call.results === 0 && has("get_current_time")) return reply("get_current_time", {})
      if (root && call.results === 1 && has("task"))
        return reply("task", { agent: "helper", description: "check", prompt: "Check the reference." })
      if (root && has("submit_result")) return reply("submit_result", { approved_one: true, approved_two: true })
      return reply(undefined, "Done.")
    },
  })
  function reply(tool: string | undefined, value: object | string) {
    const delta = tool
      ? {
          tool_calls: [
            { index: 0, id: `call_${calls.length}`, function: { name: tool, arguments: JSON.stringify(value) } },
          ],
        }
      : { content: value }
    const chunk = { choices: [{ delta, finish_reason: tool ? "tool_calls" : "stop" }] }
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
      headers: { "content-type": "text/event-stream" },
    })
  }
  return { calls, state, url: `${server.url.origin}/v1`, stop: () => server.stop(true) }
}

/** The configuration and run stores two servers share. */
async function stores(kind: "memory" | "postgres") {
  if (kind === "memory")
    return {
      runs: Store.memory(),
      agents: AgentStore.memory(),
      registry: RegistryStore.memory(),
      providers: ProviderStore.memory(),
      secretStore: SecretStore.memory(),
      toolboxes: ToolboxStore.memory(),
      async [Symbol.asyncDispose]() {},
    }
  const database = await tmpDatabase()
  const sql = Database.open(database.url)
  await Migrations.applyAll(sql, [
    PostgresStore.migration,
    PostgresAgentStore.migration,
    PostgresRegistryStore.migration,
    PostgresProviderStore.migration,
    PostgresSecretStore.migration,
    PostgresToolboxStore.migration,
  ])
  return {
    runs: PostgresStore.connect(sql),
    agents: PostgresAgentStore.connect(sql),
    registry: PostgresRegistryStore.connect(sql),
    providers: PostgresProviderStore.connect(sql),
    secretStore: PostgresSecretStore.connect(sql),
    toolboxes: PostgresToolboxStore.connect(sql),
    async [Symbol.asyncDispose]() {
      await sql.close()
      await database[Symbol.asyncDispose]()
    },
  }
}

type Stores = Awaited<ReturnType<typeof stores>>

const ioOf = (field: string, result: string) => ({
  input: { schema: { type: "object", properties: { [field]: { type: "string" } }, required: [field] } },
  output: { schema: { type: "object", properties: { [result]: { type: "boolean" } }, required: [result] } },
})

/**
 * A published root agent (version 1) that uses a prompt block and delegates to a published helper, on a provider whose
 * first model is `model-one`. `wrap` changes what the first server sees of the run store.
 */
async function world(kind: "memory" | "postgres", wrap: (runs: Store.Store) => Store.Store = (runs) => runs) {
  const shared = await stores(kind)
  const models = modelServer()
  const project = await tmpProject()
  const identity = IdentityStore.memory()
  const files = FileStore.memory()
  const artifactStore = ArtifactStore.memory()
  const started: (() => Promise<unknown>)[] = []
  /** The next heartbeat waits here: the engine takes its lease after resolving and checking, before storing. */
  const armed: { launch?: ReturnType<typeof gate> } = {}

  const listen = async (overrides: Partial<Stores>) => {
    const application = await Server.compose(project.config, {
      newInstallMode: "observe",
      ...shared,
      ...overrides,
      identity,
      files,
      artifacts: Artifacts.create({ store: artifactStore, files, writes: true }),
      secretKeyring: KEYRING,
      env: {},
    })
    const engine = application.builder.engine
    engine.subscribeAll((event) => {
      if (event.type === "permission.asked") void engine.permission.reply(event.request.id, "once")
    })
    const server = Server.listen(application, { port: 0 })
    started.push(async () => {
      server.stop(true)
      await application.builder.close()
    })
    return { application, engine, url: server.url.origin }
  }

  const runs = wrap(shared.runs)
  /** Resolves when the first server has tried to record a run's end. */
  const closing = new Map<string, PromiseWithResolvers<void>>()
  const closed = (runID: string) => {
    const found = closing.get(runID) ?? Promise.withResolvers<void>()
    closing.set(runID, found)
    return found
  }
  const first = await listen({
    runs: {
      ...runs,
      async heartbeat(owner, at) {
        await armed.launch?.pass()
        return runs.heartbeat(owner, at)
      },
      finish: (runID, owner, outcome) => runs.finish(runID, owner, outcome).finally(() => closed(runID).resolve()),
    },
  })
  const { client } = await adminSession(first.url, identity)

  const provider = await client.provider.create({
    name: "Local",
    models: ["model-one", "model-two"],
    baseUrl: models.url,
    apiKey: PROVIDER_KEY,
  })
  await client.secret.put("SYNTHETIC_TOKEN", { value: USER_SECRET })
  const toolbox = await client.toolbox.create({
    name: "core",
    description: "Core tools.",
    prefix: "core",
    sources: [{ type: "native", tools: ["get_current_time"] }],
  })
  const toolboxVersion = (await client.toolbox.publish(toolbox.id, {})).publishedVersion!
  const rules = await client.registry.create({ kind: "prompt", name: "rules", spec: { body: "PART-ONE" } })
  const helperSpec = { name: "helper", mode: "subagent" as const, prompt: "HELPER-ONE", provider: provider.id }
  const helper = await client.agent.create(helperSpec)
  const rootSpec = {
    name: "intake",
    prompt: "ROOT-ONE",
    provider: provider.id,
    prompts: [rules.id],
    subagents: [helper.id],
    tools: [{ toolbox: toolbox.id, version: toolboxVersion }],
    io: ioOf("reference", "approved_one"),
  }
  const root = await client.agent.create(rootSpec)
  const nextSpec = { ...rootSpec, prompt: "ROOT-TWO", io: ioOf("amount", "approved_two") }

  return {
    client,
    models,
    armed,
    shared,
    listen,
    closed: (runID: string) => closed(runID).promise,
    engine: first.engine,
    agentID: root.id,
    helperID: helper.id,
    providerID: provider.id,
    nextSpec,
    /** Changes everything the root resolves through: its label and draft, its helper, prompt block and model. */
    async moveEverything() {
      await client.agent.saveDraft(root.id, { ...nextSpec, prompt: "ROOT-DRAFT" })
      await client.agent.saveDraft(root.id, nextSpec)
      await client.agent.publish(root.id)
      await client.agent.promote(root.id, "production", { version: 2 })
      await client.agent.saveDraft(helper.id, { ...helperSpec, prompt: "HELPER-TWO" })
      await client.agent.publish(helper.id)
      await client.registry.update(rules.id, {
        kind: "prompt",
        name: "rules",
        spec: { body: "PART-TWO" },
        revision: (await client.registry.get(rules.id)).revision,
      })
      const current = await client.provider.get(provider.id)
      await client.provider.update(provider.id, {
        name: "Local",
        models: ["model-two", "model-one"],
        baseUrl: models.url,
        revision: current.revision,
      })
    },
    /** A second server over the same stores that treats every running run as orphaned. */
    async restart(overrides: Partial<Stores> = {}) {
      return (await this.replacement(overrides)).engine
    },
    replacement: (overrides: Partial<Stores> = {}) =>
      listen({
        ...overrides,
        runs: { ...shared.runs, orphans: () => shared.runs.orphans(Number.MAX_SAFE_INTEGER) },
      }),
    async [Symbol.asyncDispose]() {
      models.state.hold?.open()
      armed.launch?.open()
      for (const close of started) await close()
      models.stop()
      await shared[Symbol.asyncDispose]()
      await project[Symbol.asyncDispose]()
    },
  }
}

type World = Awaited<ReturnType<typeof world>>

const reference = { inputs: { reference: "REF-0001" } }
const create = (ctx: World, input: Omit<Run.CreateInput, "agentID"> = reference) =>
  ctx.client.run.create({ agentID: ctx.agentID, ...input })

/** Waits for a run on one engine to end. */
async function ended(engine: World["engine"], runID: string) {
  const done = Promise.withResolvers<void>()
  const stop = await engine.subscribe(runID, 0, (event) => {
    if (event.type === "run.finished") done.resolve()
  })
  await done.promise
  stop()
  return (await engine.store.get(runID))!
}

/** Starts a run and leaves it in the middle of its second model call, with a checkpoint. */
async function interrupted(ctx: World, input: Omit<Run.CreateInput, "agentID"> = reference) {
  const hold = gate()
  ctx.models.state.hold = hold
  const run = await create(ctx, input)
  await hold.reached
  // Only the first server's call stays held; the server that recovers is answered.
  ctx.models.state.hold = undefined
  /** Lets the first server's run finish, so nothing writes after the test's database is gone. */
  const release = async () => {
    hold.open()
    await ctx.closed(run.id)
  }
  return { run, release }
}

/** The text of the parts of a root call that a later edit would change. */
const seenBy = (call: ModelCall) => ({
  model: call.model,
  prompt: call.system.match(/ROOT-\w+/)?.[0],
  part: call.system.match(/PART-\w+/)?.[0],
  output: JSON.stringify(call.tools.find((tool) => tool.name === "submit_result")?.parameters).match(
    /approved_\w+/,
  )?.[0],
})
const ACCEPTED = { model: "model-one", prompt: "ROOT-ONE", part: "PART-ONE", output: "approved_one" }

for (const kind of ["memory", "postgres"] as const) {
  describe.skipIf(kind === "postgres" && !url)(`saved candidate (${kind})`, () => {
    test("a run keeps its schema, model and dependencies through launch and recovery", async () => {
      await using ctx = await world(kind)
      const launch = gate()
      ctx.armed.launch = launch
      const session = await ctx.client.session.create({ agentID: ctx.agentID })
      const pending = create(ctx, { ...reference, sessionID: session.id })
      await launch.reached
      await ctx.moveEverything()
      const hold = gate()
      ctx.models.state.hold = hold
      launch.open()
      const run = await pending
      await hold.reached
      ctx.models.state.hold = undefined

      expect(ctx.models.calls.map(seenBy)).toEqual([ACCEPTED, ACCEPTED])
      expect(run.snapshot).toMatchObject({
        target: { kind: "version", version: 1 },
        dependencies: [{ parentID: ctx.agentID, agentID: ctx.helperID, version: 1 }],
      })

      const engine = await ctx.restart()
      const before = ctx.models.calls.length
      expect(await engine.recover({ resume: true })).toMatchObject({ resumed: [run.id] })
      const done = await ended(engine, run.id)

      expect(done).toMatchObject({ status: "completed", model: "model-one", output: { approved_one: true } })
      expect(done.snapshot).toEqual(run.snapshot)
      const resumed = ctx.models.calls.slice(before)
      const child = resumed.filter((call) => call.system.includes("HELPER"))
      expect(child.map((call) => [call.model, call.system.match(/HELPER-\w+/)?.[0]])).toEqual([
        ["model-one", "HELPER-ONE"],
      ])
      for (const call of resumed.filter((entry) => !child.includes(entry))) expect(seenBy(call)).toEqual(ACCEPTED)
      hold.open()
      await ctx.closed(run.id)
    })

    test("a run whose worker died is cancelled through another server without being continued", async () => {
      await using ctx = await world(kind)
      const { run, release } = await interrupted(ctx)
      const second = await ctx.replacement()
      const token = await tokenFor(second.url, ADMIN.email, ADMIN.password)
      const before = ctx.models.calls.length

      await Client.create({ baseUrl: second.url, token }).run.cancel(run.id)

      expect(await second.engine.store.get(run.id)).toMatchObject({ status: "aborted", stopReason: "cancelled" })
      expect(await second.engine.recover({ resume: true })).toMatchObject({ resumed: [] })
      expect(ctx.models.calls).toHaveLength(before)
      await release()
    })

    test("a delegation ref that names a version runs that version, not what production points to", async () => {
      await using ctx = await world(kind)
      const helper = await ctx.client.agent.get(ctx.helperID)
      const root = await ctx.client.agent.get(ctx.agentID)
      await ctx.client.agent.saveDraft(ctx.helperID, { ...helper.spec, prompt: "HELPER-TWO" })
      await ctx.client.agent.publish(ctx.helperID)
      await ctx.client.agent.saveDraft(ctx.agentID, {
        ...root.spec,
        subagents: [{ agent: ctx.helperID, version: 1 }],
      })
      await ctx.client.agent.publish(ctx.agentID)

      const run = await create(ctx)
      await ended(ctx.engine, run.id)

      const child = ctx.models.calls.filter((call) => call.system.includes("HELPER"))
      expect(child.map((call) => call.system.match(/HELPER-\w+/)?.[0])).toEqual(["HELPER-ONE"])
    })

    test("a missing pin fails explicitly instead of running what the label points at now", async () => {
      await using ctx = await world(kind)
      const { run, release } = await interrupted(ctx)
      await ctx.moveEverything()
      const { agents } = ctx.shared
      const engine = await ctx.restart({
        agents: {
          ...agents,
          versions: async (id) =>
            (await agents.versions(id)).filter((entry) => !(id === ctx.agentID && entry.version === 1)),
          version: async (id, version) =>
            id === ctx.agentID && version === 1 ? undefined : agents.version(id, version),
        },
      })
      const before = ctx.models.calls.length

      expect((await engine.recover({ resume: true })).refused).toMatchObject([{ runID: run.id }])
      expect(await ended(engine, run.id)).toMatchObject({
        status: "failed",
        answer: expect.stringContaining("no published version 1"),
      })
      expect(ctx.models.calls.length).toBe(before)
      await release()
    })

    test("an interrupted draft run ends as interrupted and calls nothing", async () => {
      await using ctx = await world(kind)
      const { run, release } = await interrupted(ctx, { ...reference, draft: true })
      expect(run.snapshot?.target).toMatchObject({ kind: "draft" })
      const engine = await ctx.restart()
      const before = ctx.models.calls.length

      expect(await engine.recover({ resume: true })).toMatchObject({ resumed: [], interrupted: [run.id] })
      expect(await ended(engine, run.id)).toMatchObject({
        status: "interrupted",
        answer: expect.stringContaining("Draft runs are not resumed"),
      })
      expect(ctx.models.calls.length).toBe(before)
      await release()
    })

    test("a run stored without a snapshot still loads and resumes from its checkpoint and pins", async () => {
      const older = (runs: Store.Store): Store.Store => ({
        ...runs,
        create: ({ snapshot: _, ...input }) => runs.create(input),
      })
      await using ctx = await world(kind, older)
      const { run, release } = await interrupted(ctx)
      expect(run.snapshot).toBeUndefined()
      const engine = await ctx.restart()

      expect(await engine.recover({ resume: true })).toMatchObject({ resumed: [run.id] })
      expect(await ended(engine, run.id)).toMatchObject({ status: "completed", output: { approved_one: true } })
      await release()
    })

    test("a stale expectedDraftRevision is a conflict that creates and calls nothing", async () => {
      await using ctx = await world(kind)
      const stale = await ctx.client.agent.saveDraft(ctx.agentID, ctx.nextSpec)
      await ctx.client.agent.saveDraft(ctx.agentID, { ...ctx.nextSpec, prompt: "ROOT-THREE" })
      const request = { draft: true, inputs: { amount: "1" }, expectedDraftRevision: stale.revision }

      await expect(create(ctx, request)).rejects.toMatchObject({
        status: 409,
        message: expect.stringContaining("expectedDraftRevision"),
      })
      expect((await ctx.client.run.list()).items).toEqual([])
      expect(ctx.models.calls).toEqual([])
      await expect(create(ctx, { ...reference, expectedDraftRevision: 1 })).rejects.toMatchObject({ status: 400 })
    })

    test("a draft saved after selection does not replace the accepted revision", async () => {
      await using ctx = await world(kind)
      const accepted = await ctx.client.agent.saveDraft(ctx.agentID, ctx.nextSpec)
      const launch = gate()
      ctx.armed.launch = launch
      const pending = create(ctx, {
        draft: true,
        inputs: { amount: "1" },
        expectedDraftRevision: accepted.revision,
      })
      await launch.reached
      await ctx.client.agent.saveDraft(ctx.agentID, { ...ctx.nextSpec, prompt: "ROOT-THREE" })
      launch.open()
      const run = await pending
      await ended(ctx.engine, run.id)

      expect(run.snapshot?.target).toMatchObject({ kind: "draft", revision: accepted.revision })
      expect(ctx.models.calls[0]!.system).toContain("ROOT-TWO")
      expect(ctx.models.calls.some((call) => call.system.includes("ROOT-THREE"))).toBe(false)
    })

    test("two concurrent continuations create one run and one set of calls", async () => {
      await using ctx = await world(kind)
      const session = await ctx.client.session.create({ agentID: ctx.agentID })
      const launch = gate(2)
      ctx.armed.launch = launch
      const both = [0, 1].map(() => create(ctx, { ...reference, sessionID: session.id }))
      const settled = Promise.allSettled(both)
      await launch.reached
      launch.open()
      const results = await settled

      const accepted = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []))
      expect(accepted).toHaveLength(1)
      expect(results.find((result) => result.status === "rejected")).toMatchObject({
        reason: { status: 400, message: expect.stringContaining("still running") },
      })
      await ended(ctx.engine, accepted[0]!.id)
      expect((await ctx.engine.sessionRuns(session.id)).map((run) => run.id)).toEqual([accepted[0]!.id])
      // One root run and its one child: three root calls before and after delegating, and the child's one.
      expect(ctx.models.calls).toHaveLength(4)
    })

    test("a rejected candidate leaves no runnable work behind", async () => {
      await using ctx = await world(kind)
      const session = await ctx.client.session.create({ agentID: ctx.agentID })
      for (const request of [{ inputs: { amount: "1" } }, { ...reference, draft: true, expectedDraftRevision: 999 }])
        await expect(create(ctx, { ...request, sessionID: session.id })).rejects.toBeDefined()
      await expect(create(ctx, { ...reference, version: 9 })).rejects.toMatchObject({ status: 400 })

      expect((await ctx.client.run.list()).items).toEqual([])
      expect((await ctx.engine.getSession(session.id))?.lastRunID).toBeNull()
      expect(await ctx.shared.runs.orphans(Number.MAX_SAFE_INTEGER)).toEqual([])
      expect(ctx.models.calls).toEqual([])
    })

    test("a draft request never joins a published run that is still going", async () => {
      await using ctx = await world(kind)
      const session = await ctx.client.session.create({ agentID: ctx.agentID })
      const { release } = await interrupted(ctx, { ...reference, sessionID: session.id })

      await expect(create(ctx, { ...reference, sessionID: session.id, draft: true })).rejects.toMatchObject({
        status: 400,
        message: expect.stringContaining("still running"),
      })
      await release()
    })

    test("stored snapshots and the manifest export hold no credentials", async () => {
      await using ctx = await world(kind)
      const run = await create(ctx)
      const done = await ended(ctx.engine, run.id)
      const exported = await ctx.client.agent.export(ctx.agentID)
      const stored = JSON.stringify([done, await ctx.shared.runs.runs(done.sessionID ?? ""), exported])

      expect(done.snapshot).toBeDefined()
      expect(stored).not.toContain(PROVIDER_KEY)
      expect(stored).not.toContain(USER_SECRET)
    })
  })
}
