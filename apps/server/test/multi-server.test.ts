import { describe, expect, test } from "bun:test"

import type { Model } from "@xone/agent/model"
import type { Store } from "@xone/agent/store"
import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { PostgresStore } from "@xone/agent/store/postgres"
import { PostgresAgentStore } from "@xone/builder/agent-store/postgres"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { PostgresIdentityStore } from "@xone/builder/identity-store/postgres"
import { PostgresRegistryStore } from "@xone/builder/registry-store/postgres"
import { PostgresSecretStore } from "@xone/builder/secret-store/postgres"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Client } from "@xone/contracts/client"
import type { Event } from "@xone/contracts/event"
import { Id } from "@xone/contracts/id"

import { tmpDatabase, url } from "../../../packages/agent/test/lib/postgres"
import { tmpProject } from "../../../packages/agent/test/lib/project"
import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

if (!url) console.log("Skipping the PostgreSQL two-server tests: XONE_TEST_DATABASE_URL is not set")

/** A model whose first reply waits for `release`, after streaming its first words. */
function heldModel() {
  const released = Promise.withResolvers<void>()
  const requests: Model.Request[] = []
  const reply = (content: string): Model.Response => ({
    message: { role: "assistant", content },
    finishReason: "stop",
    usage: { input: 1, output: 1, total: 2 },
  })
  const answer = async (request: Model.Request, onDelta?: (delta: string) => void) => {
    requests.push({ ...request, messages: structuredClone(request.messages), signal: undefined })
    if (requests.length > 1) {
      onDelta?.("More words. ")
      return reply("Second answer.")
    }
    onDelta?.("Thinking. ")
    const aborted = Promise.withResolvers<never>()
    request.signal?.addEventListener("abort", () => aborted.reject(new Error("aborted")), { once: true })
    await Promise.race([released.promise, aborted.promise])
    return reply("First answer.")
  }
  const model: Model.Info = {
    id: "held",
    generate: (request) => answer(request),
    stream: (request, onDelta) => answer(request, onDelta),
  }
  return { model, requests, release: () => released.resolve() }
}

/** Two real servers, each with its own builder and pool, on one PostgreSQL database. */
async function twoServers(runStore: (store: Store.Store) => Store.Store) {
  const database = await tmpDatabase()
  const project = await tmpProject()
  const setup = Database.open(database.url)
  await Migrations.applyAll(setup, [
    PostgresStore.migration,
    PostgresAgentStore.migration,
    PostgresRegistryStore.migration,
    PostgresIdentityStore.migration,
    PostgresSecretStore.migration,
  ])
  const agent = AgentSpec.Info.parse({ id: Id.create("agent"), name: "helper", prompt: "Help." })
  await PostgresAgentStore.connect(setup).create(agent)
  await setup.close()

  const held = heldModel()
  const files = FileStore.memory()
  const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: true })
  const start = async () => {
    const sql = Database.open(database.url)
    const identity = PostgresIdentityStore.connect(sql)
    const application = await Server.compose(project.config, {
      newInstallMode: "observe",
      runs: runStore(PostgresStore.connect(sql)),
      agents: PostgresAgentStore.connect(sql),
      registry: PostgresRegistryStore.connect(sql),
      identity,
      secretStore: PostgresSecretStore.connect(sql),
      files,
      artifacts,
      model: held.model,
    })
    return { sql, identity, application, server: Server.listen(application, { port: 0 }) }
  }
  const one = await start()
  const admin = await adminSession(one.server.url.origin, one.identity)
  await admin.client.agent.publish(agent.id)
  // Started after the publish: a running server does not hear of another's definitions.
  const two = await start()
  const user = await userSession(one.server.url.origin, one.identity, { email: "user@example.test" })
  const stranger = await userSession(one.server.url.origin, one.identity, { email: "other@example.test" })
  // The same token, against the other server.
  const second = (token: string) => Client.create({ baseUrl: two.server.url.origin, token })

  return {
    agentID: agent.id,
    held,
    owner: user.client,
    elsewhere: second(user.token),
    stranger: second(stranger.token),
    async [Symbol.asyncDispose]() {
      held.release()
      // A run a failed test left going must end before its database goes.
      await until(
        async () => (await one.application.builder.engine.store.listPage({ status: "running" })).items.length === 0,
      )
      for (const { server, application, sql } of [one, two]) {
        await server.stop(true)
        await application.builder.close()
        await sql.close()
      }
      await project[Symbol.asyncDispose]()
      await database[Symbol.asyncDispose]()
    },
  }
}

/** Follows a run through one server. `seen` fills as events arrive; `done` settles with the run's last one. */
function follow(client: Awaited<ReturnType<typeof twoServers>>["owner"], runID: string) {
  const seen: Event.Streamed[] = []
  return { seen, done: client.run.events(runID, { onEvent: (event) => void seen.push(event) }) }
}

async function until(check: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 10_000
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("Timed out")
    await Bun.sleep(10)
  }
}

const sent = (requests: Model.Request[]) => JSON.stringify(requests.at(-1)!.messages)

const cases = {
  "with notifications": (store: Store.Store) => store,
  // Every signal is lost: only what the database holds tells the servers anything.
  "with every notification lost": (store: Store.Store): Store.Store => ({
    ...store,
    watch: async () => async () => {},
    relay: async () => {},
  }),
}

for (const [name, runStore] of Object.entries(cases)) {
  describe.skipIf(!url)(`PostgreSQL: two servers ${name}`, () => {
    test("the other server follows a run to its end and messages it", async () => {
      await using ctx = await twoServers(runStore)
      const run = await ctx.owner.run.create({ task: "Start", agentID: ctx.agentID })
      await until(() => ctx.held.requests.length === 1)
      const followed = follow(ctx.elsewhere, run.id)
      await until(() => followed.seen.some((event) => event.type === "run.started"))

      await expect(ctx.stranger.run.input(run.id, { message: "Let me in" })).rejects.toMatchObject({ status: 404 })
      await ctx.elsewhere.run.input(run.id, { message: "Also this" })
      ctx.held.release()
      await followed.done

      expect(sent(ctx.held.requests)).toContain("Also this")
      expect(sent(ctx.held.requests)).not.toContain("Let me in")
      expect(followed.seen.at(-1)).toMatchObject({ type: "run.finished", status: "completed" })
      const stored = followed.seen.flatMap((event) => ("seq" in event ? [event.seq] : []))
      expect(stored).toEqual(stored.map((_, index) => index + 1))
    })

    test("the other server cancels a run", async () => {
      await using ctx = await twoServers(runStore)
      const run = await ctx.owner.run.create({ task: "Start", agentID: ctx.agentID })
      await until(() => ctx.held.requests.length === 1)
      const followed = follow(ctx.elsewhere, run.id)

      await expect(ctx.stranger.run.cancel(run.id)).rejects.toMatchObject({ status: 404 })
      await ctx.elsewhere.run.cancel(run.id)
      await followed.done

      expect(followed.seen.at(-1)).toMatchObject({ type: "run.finished", status: "aborted" })
      expect(await ctx.owner.run.get(run.id)).toMatchObject({ status: "aborted", stopReason: "cancelled" })
      await expect(ctx.elsewhere.run.cancel(run.id)).rejects.toMatchObject({ status: 404 })
      await expect(ctx.elsewhere.run.input(run.id, { message: "Late" })).rejects.toMatchObject({ status: 404 })
    })

    test("a follow-up sent to the other server joins the session's running run", async () => {
      await using ctx = await twoServers(runStore)
      const session = await ctx.owner.session.create({ agentID: ctx.agentID })
      const run = await ctx.owner.run.create({ task: "Start", sessionID: session.id })
      await until(() => ctx.held.requests.length === 1)

      const joined = await ctx.elsewhere.run.create({ task: "And then", sessionID: session.id })
      expect(joined.id).toBe(run.id)
      ctx.held.release()
      await follow(ctx.elsewhere, run.id).done

      expect(sent(ctx.held.requests)).toContain("And then")
    })
  })
}

test.skipIf(!url)("PostgreSQL: live text reaches a follower on the other server", async () => {
  // The first words are out before the follower joins; those it gets are of the step the message causes.
  await using ctx = await twoServers((store) => store)
  const run = await ctx.owner.run.create({ task: "Start", agentID: ctx.agentID })
  await until(() => ctx.held.requests.length === 1)
  const followed = follow(ctx.elsewhere, run.id)
  await until(() => followed.seen.some((event) => event.type === "run.started"))
  await ctx.elsewhere.run.input(run.id, { message: "More" })
  ctx.held.release()
  await followed.done

  expect(followed.seen).toContainEqual({ runID: run.id, type: "text.delta", step: 2, delta: "More words. " })
})
