/**
 * Release gates through the API, on the memory and PostgreSQL stores: what a comparison records, what a policy lets
 * move, and what a restore leaves untouched.
 */
import type { SQL } from "bun"
import { describe, expect, test } from "bun:test"

import type { Model } from "@xone/agent/model"
import { Store } from "@xone/agent/store"
import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { PostgresStore } from "@xone/agent/store/postgres"
import { AgentStore } from "@xone/builder/agent-store"
import { PostgresAgentStore } from "@xone/builder/agent-store/postgres"
import { AgentTestStore } from "@xone/builder/agent-test-store"
import { PostgresAgentTestStore } from "@xone/builder/agent-test-store/postgres"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { PostgresRegistryStore } from "@xone/builder/registry-store/postgres"
import type { AgentRelease } from "@xone/contracts/agent-release"

import { tmpDatabase, url } from "../../../packages/agent/test/lib/postgres"
import { tmpProject } from "../../../packages/agent/test/lib/project"
import { publishNative } from "../../../packages/builder/test/lib/native"
import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

if (!url) console.log("Skipping the PostgreSQL release gate tests: XONE_TEST_DATABASE_URL is not set")

interface Stores {
  agents: AgentStore.Store
  agentTests: AgentTestStore.Store
  registry: RegistryStore.Store
  runs: Store.Store
}

const memory = async () => {
  const stores = {
    agents: AgentStore.memory(),
    agentTests: AgentTestStore.memory(),
    registry: RegistryStore.memory(),
    runs: Store.memory(),
  }
  return { open: async (): Promise<Stores> => stores, [Symbol.asyncDispose]: async () => {} }
}

const postgres = async () => {
  const database = await tmpDatabase()
  const pools: SQL[] = []
  // One pool for all the stores of a server: a pool each would take most of the connections PostgreSQL allows.
  const open = async (): Promise<Stores> => {
    const sql = Database.open(database.url)
    pools.push(sql)
    await Migrations.applyAll(sql, [
      PostgresStore.migration,
      PostgresAgentStore.migration,
      PostgresAgentTestStore.migration,
      PostgresRegistryStore.migration,
    ])
    return {
      agents: PostgresAgentStore.connect(sql),
      agentTests: PostgresAgentTestStore.connect(sql),
      registry: PostgresRegistryStore.connect(sql),
      runs: PostgresStore.connect(sql),
    }
  }
  return {
    open,
    async [Symbol.asyncDispose]() {
      await Promise.all(pools.map((sql) => sql.close()))
      await database[Symbol.asyncDispose]()
    },
  }
}

/**
 * Answers from what it is given, so two versions of an agent behave differently. `BROKEN` in the instructions answers
 * "no", `PRICEY` costs more, and a task naming the clock calls it first.
 */
function behaving() {
  const requests: Model.Request[] = []
  const generate = async (request: Model.Request): Promise<Model.Response> => {
    requests.push({ ...request, messages: structuredClone(request.messages), signal: undefined })
    const text = (role: string) =>
      request.messages.flatMap((message) => (message.role === role ? [String(message.content)] : [])).join("\n")
    const call = text("user").includes("clock") && !request.messages.some((message) => message.role === "tool")
    const usage = { input: 10, output: 5, total: 15, cost: text("system").includes("PRICEY") ? 0.03 : 0.01 }
    return {
      message: {
        role: "assistant",
        content: call ? null : text("system").includes("BROKEN") ? "no" : "yes",
        ...(call ? { toolCalls: [{ id: "call_1", name: "get_current_time", arguments: "{}" }] } : {}),
      },
      finishReason: call ? "tool_calls" : "stop",
      usage,
    }
  }
  const model: Model.Info = { id: "behaving", generate, stream: generate }
  return { model, requests }
}

async function serve(stores: Stores, identity = IdentityStore.memory()) {
  const project = await tmpProject()
  const scripted = behaving()
  const files = FileStore.memory()
  const application = await Server.compose(project.config, {
    newInstallMode: "observe",
    ...stores,
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    model: scripted.model,
  })
  const server = Server.listen(application, { port: 0 })
  const origin = server.url.origin
  const { client, account: user } = await adminSession(origin, identity)
  return {
    client,
    user,
    origin,
    identity,
    builder: application.builder,
    requests: scripted.requests,
    signIn: (email: string) => userSession(origin, identity, { email }),
    async [Symbol.asyncDispose]() {
      server.stop(true)
      await application.builder.close()
      await project[Symbol.asyncDispose]()
    },
  }
}

type Context = Awaited<ReturnType<typeof serve>>

/** An agent with production on version 1 and one saved case that passes while it answers "yes". */
async function reviewed(ctx: Context, name = "clerk") {
  const agent = await ctx.client.agent.create({ name, prompt: "V1" })
  const testCase = await ctx.client.agentTest.create(agent.id, {
    name: "says yes",
    task: "go",
    assertions: [{ type: "answer_contains", text: "yes" }],
  })
  return { agentID: agent.id, caseID: testCase.id }
}

async function publish(ctx: Context, agentID: string, prompt: string) {
  const draft = await ctx.client.agent.draft(agentID)
  await ctx.client.agent.saveDraft(agentID, {
    ...draft.spec,
    prompt,
    expectedRevision: draft.revision,
  })
  return (await ctx.client.agent.publish(agentID)).version
}

const production = async (ctx: Context, agentID: string) => (await ctx.client.agent.draft(agentID)).labels!.production

const guard = (ctx: Context, agentID: string, policy: Partial<AgentRelease.Policy> = {}) =>
  ctx.client.agent.setReleasePolicy(agentID, { labels: ["production"], ...policy })

const compare = (ctx: Context, agentID: string, version: number) =>
  ctx.client.agent.compareReleases(agentID, { version })

const promote = (ctx: Context, agentID: string, report: AgentRelease.Report) =>
  ctx.client.agent.promote(agentID, "production", { version: report.candidate.version, reportID: report.id })

for (const [name, skip, database] of [
  ["memory", false, memory],
  ["postgres", !url, postgres],
] as const) {
  describe.skipIf(skip)(`release gates: ${name}`, () => {
    test("without a policy publishing and promoting move labels as before, and each movement is recorded", async () => {
      await using data = await database()
      await using ctx = await serve(await data.open())
      const { agentID } = await reviewed(ctx)
      expect((await ctx.client.agent.releasePolicy(agentID)).policy).toBeNull()
      expect(await publish(ctx, agentID, "BROKEN")).toBe(2)
      expect(await production(ctx, agentID)).toBe(2)
      await ctx.client.agent.promote(agentID, "production", { version: 1, reason: "back" })
      expect(await production(ctx, agentID)).toBe(1)
      expect(await ctx.client.agent.releaseHistory(agentID)).toMatchObject([
        { label: "production", revision: 1, version: 1, previousVersion: null, actor: ctx.user.id },
        { label: "production", revision: 2, version: 2, previousVersion: 1, actor: ctx.user.id },
        { revision: 3, version: 1, previousVersion: 2, reason: "back", restored: true },
      ])
      await expect(
        ctx.client.agent.promote(agentID, "production", { version: 2, expectedRevision: 2 }),
      ).rejects.toMatchObject({ status: 409 })
    })

    test("a comparison persists regressions, missing evidence and cost and latency deltas", async () => {
      await using data = await database()
      const identity = IdentityStore.memory()
      let agentID = ""
      let report: AgentRelease.Report
      {
        await using ctx = await serve(await data.open(), identity)
        const made = await reviewed(ctx)
        agentID = made.agentID
        const extra = await ctx.client.agentTest.create(agentID, {
          name: "removed later",
          task: "go",
          assertions: [{ type: "finished_ok" }],
        })
        await guard(ctx, agentID, { mandatoryCases: [made.caseID, extra.id] })
        await ctx.client.agentTest.remove(agentID, extra.id)
        const version = await publish(ctx, agentID, "BROKEN PRICEY")
        report = await compare(ctx, agentID, version)
        expect(report.baseline).toEqual({
          version: 1,
          digest: (await ctx.client.agent.versions(agentID)).find((entry) => entry.version === 1)!.release!.digest,
        })
        expect(report.summary).toMatchObject({ regressions: 1, missing: 1, failedCritical: 1 })
        expect(report.summary.costDelta).toBeCloseTo(0.02)
        expect(typeof report.summary.latencyDeltaMs).toBe("number")
        const [first, absent] = report.cases
        expect(first).toMatchObject({
          name: "says yes",
          critical: true,
          outcome: "regressed",
          fixtureRevision: { revision: 1 },
          baseline: { status: "passed", cost: 0.01, tokens: 15 },
          candidate: { status: "failed", cost: 0.03 },
        })
        expect(first!.candidate!.failures.length).toBe(1)
        expect(absent).toMatchObject({ caseID: extra.id, outcome: "missing" })
        expect(report.blockers.join("\n")).toContain("Critical case 'says yes' failed")
        expect(report.blockers.join("\n")).toContain("has no result")
        // Each side ran the same case, under its own release.
        const [baseline, candidate] = await Promise.all(
          [first!.baseline!.runID, first!.candidate!.runID].map((id) => ctx.client.agentTest.getRun(agentID, id)),
        )
        expect(candidate!.identity!.caseHash).toBe(baseline!.identity!.caseHash)
        expect(candidate!.fixtureRevision).toEqual(baseline!.fixtureRevision!)
        expect(candidate!.identity!.digest).toBe(report.candidate.digest!)
      }
      // Stored: another process over the same data reads it back.
      await using again = await serve(name === "memory" ? await data.open() : await data.open(), identity)
      expect(await again.client.agent.releaseReports(agentID)).toEqual([report!])
      expect((await again.client.agent.releasePolicy(agentID)).policy?.labels).toEqual(["production"])
    })

    test("a failed critical case moves nothing", async () => {
      await using data = await database()
      await using ctx = await serve(await data.open())
      const { agentID, caseID } = await reviewed(ctx)
      await guard(ctx, agentID, { mandatoryCases: [caseID] })
      const version = await publish(ctx, agentID, "BROKEN")
      // Publishing no longer moves the guarded label.
      expect(await production(ctx, agentID)).toBe(1)
      await expect(ctx.client.agent.promote(agentID, "production", { version })).rejects.toMatchObject({ status: 400 })
      const report = await compare(ctx, agentID, version)
      await expect(promote(ctx, agentID, report)).rejects.toMatchObject({ status: 400 })
      // Nor does giving another label a share of new sessions.
      await expect(ctx.client.agent.promote(agentID, "canary", { version, weight: 1 })).rejects.toMatchObject({
        status: 400,
      })
      expect((await ctx.client.agent.draft(agentID)).labels).toEqual({ latest: 2, production: 1 })
      expect(await ctx.client.agent.releaseHistory(agentID)).toHaveLength(1)
    })

    test("rejects a changed dataset, a changed policy or cases, and a swapped candidate", async () => {
      await using data = await database()
      await using ctx = await serve(await data.open())
      const { agentID, caseID } = await reviewed(ctx)
      await guard(ctx, agentID, { mandatoryCases: [caseID] })
      const second = await publish(ctx, agentID, "V2")
      const third = await publish(ctx, agentID, "V3")
      const rejects = async (report: AgentRelease.Report, message: string, version = report.candidate.version) => {
        await expect(
          ctx.client.agent.promote(agentID, "production", { version, reportID: report.id }),
        ).rejects.toMatchObject({ status: 400, message: expect.stringContaining(message) })
        expect(await production(ctx, agentID)).toBe(1)
      }

      const report = await compare(ctx, agentID, second)
      expect(report.blockers).toEqual([])
      await rejects(report, "another candidate", third)

      await ctx.client.agentTest.update(agentID, caseID, {
        name: "says yes",
        task: "go",
        assertions: [{ type: "answer_contains", text: "yes" }],
        dataset: { fixtures: [{ tool: "lookup", output: "changed" }] },
      })
      await rejects(report, "datasets changed")

      const fresh = await compare(ctx, agentID, second)
      expect(fresh.cases[0]!.fixtureRevision!.revision).toBe(2)
      await ctx.client.agentTest.create(agentID, { name: "new", task: "go", assertions: [{ type: "finished_ok" }] })
      await rejects(fresh, "test cases")

      const current = await compare(ctx, agentID, second)
      await guard(ctx, agentID, { mandatoryCases: [caseID], thresholds: { maxRegressions: 0 } })
      await rejects(current, "policy")
    })

    test("applies only the thresholds a release owner set", async () => {
      await using data = await database()
      await using ctx = await serve(await data.open())
      const { agentID } = await reviewed(ctx)
      const version = await publish(ctx, agentID, "BROKEN PRICEY")
      await ctx.client.agent.promote(agentID, "production", { version: 1 })
      await guard(ctx, agentID)
      expect((await compare(ctx, agentID, version)).blockers).toEqual([])
      await guard(ctx, agentID, { thresholds: { maxRegressions: 0, maxCostIncrease: 0.5 } })
      const report = await compare(ctx, agentID, version)
      expect(report.blockers).toEqual([
        "1 case(s) regressed; 0 allowed",
        "Total cost rose from 0.01 to 0.03, above the allowed 0.5",
      ])
      await expect(promote(ctx, agentID, report)).rejects.toMatchObject({ status: 400 })
      await guard(ctx, agentID, { thresholds: { maxRegressions: 1, maxCostIncrease: 2 } })
      await promote(ctx, agentID, await compare(ctx, agentID, version))
      expect(await production(ctx, agentID)).toBe(version)
    })

    test("two concurrent promotions of one binding produce one winner", async () => {
      await using data = await database()
      await using ctx = await serve(await data.open())
      const { agentID } = await reviewed(ctx)
      await guard(ctx, agentID)
      const reports = []
      for (const prompt of ["V2", "V3"]) reports.push(await compare(ctx, agentID, await publish(ctx, agentID, prompt)))
      const outcomes = await Promise.allSettled(reports.map((report) => promote(ctx, agentID, report)))
      expect(outcomes.map((outcome) => outcome.status).toSorted()).toEqual(["fulfilled", "rejected"])
      expect(outcomes.find((outcome) => outcome.status === "rejected")).toMatchObject({ reason: { status: 409 } })
      const history = await ctx.client.agent.releaseHistory(agentID)
      expect(history).toHaveLength(2)
      expect(history[1]!.version).toBe((await production(ctx, agentID))!)
    })

    test("restoring the previous release serves new sessions and leaves running ones alone", async () => {
      await using data = await database()
      await using ctx = await serve(await data.open())
      // A run started with a token is unattended, and would otherwise be refused at once instead of waiting.
      const settings = await ctx.client.settings.get()
      await ctx.client.settings.update({ ...settings, unattended: { ...settings.unattended, onAsk: "wait" } })
      const clock = await publishNative(ctx.builder, { name: "clock", tools: ["get_current_time"] })
      const agent = await ctx.client.agent.create({
        name: "timekeeper",
        prompt: "V1",
        tools: [{ toolbox: clock.id, version: clock.version }],
        permission: { get_current_time: "ask" },
      })
      const agentID = agent.id
      await ctx.client.agentTest.create(agentID, {
        name: "says yes",
        task: "go",
        assertions: [{ type: "answer_contains", text: "yes" }],
      })
      await guard(ctx, agentID)
      const version = await publish(ctx, agentID, "V2")
      const report = await compare(ctx, agentID, version)
      await promote(ctx, agentID, report)

      /** Starts a run and returns once it waits for approval, or has finished. */
      const start = async (sessionID: string, task: string) => {
        const run = await ctx.client.run.create({ agentID, task, sessionID })
        const asked = Promise.withResolvers<string | undefined>()
        const done = ctx.client.run.events(run.id, {
          onEvent(event) {
            if (event.type === "permission.asked") asked.resolve(event.request.id)
            if (event.type === "run.finished") asked.resolve(undefined)
          },
        })
        return { request: await asked.promise, done }
      }
      const prompts = () =>
        ctx.requests.at(-1)!.messages.find((message) => message.role === "system")!.content as string

      const live = await ctx.client.session.create({ agentID })
      const waiting = await start(live.id, "read the clock")
      expect(prompts()).toContain("V2")

      await ctx.client.agent.promote(agentID, "production", { version: 1, reason: "restore" })
      const next = await ctx.client.session.create({ agentID })
      await (
        await start(next.id, "go")
      ).done
      expect(prompts()).toContain("V1")

      // The pending wait resumes under the release it started with, and so does a follow-up in its session.
      await ctx.client.permission.reply(waiting.request!, "once")
      await waiting.done
      expect(prompts()).toContain("V2")
      await (
        await start(live.id, "go")
      ).done
      expect(prompts()).toContain("V2")

      expect((await ctx.client.agent.releaseHistory(agentID)).slice(1)).toMatchObject([
        { version, previousVersion: 1, actor: ctx.user.id, reportID: report.id, label: "production" },
        { version: 1, previousVersion: version, actor: ctx.user.id, restored: true, reason: "restore" },
      ])
      // Undoing the restore is a promotion again, on current evidence.
      await expect(ctx.client.agent.promote(agentID, "production", { version })).rejects.toMatchObject({ status: 400 })
      await expect(promote(ctx, agentID, report)).rejects.toMatchObject({ status: 409 })
    })

    test("a restored release does not get back a permission revoked since", async () => {
      await using data = await database()
      await using ctx = await serve(await data.open())
      const { agentID } = await reviewed(ctx)
      await guard(ctx, agentID)
      await promote(ctx, agentID, await compare(ctx, agentID, await publish(ctx, agentID, "V2")))
      const settings = await ctx.client.settings.get()
      await ctx.client.settings.update({ ...settings, permission: { get_current_time: "deny" } })
      await ctx.client.agent.promote(agentID, "production", { version: 1 })
      expect(ctx.builder.engine.agents.get(agentID)?.permission).toMatchObject({ get_current_time: "deny" })
    })

    test("denies an unauthorized promoter and policy changes by non-admins", async () => {
      await using data = await database()
      await using ctx = await serve(await data.open())
      const { agentID } = await reviewed(ctx)
      const outsider = await ctx.signIn("outsider@example.test")
      const maintainer = await ctx.signIn("maintainer@example.test")
      const reviewer = await ctx.signIn("reviewer@example.test")
      await ctx.client.agent.maintainers(agentID, {
        maintainers: [ctx.user.id, maintainer.account.id, reviewer.account.id],
      })
      await guard(ctx, agentID, { reviewers: [reviewer.account.id] })
      const version = await publish(ctx, agentID, "V2")
      const report = await compare(ctx, agentID, version)
      const input = { version, reportID: report.id }
      for (const client of [outsider.client, maintainer.client, ctx.client])
        await expect(client.agent.promote(agentID, "production", input)).rejects.toMatchObject({ status: 403 })
      for (const client of [outsider.client, maintainer.client]) {
        await expect(client.agent.setReleasePolicy(agentID, { labels: ["canary"] })).rejects.toMatchObject({
          status: 403,
        })
        await expect(client.agent.removeReleasePolicy(agentID)).rejects.toMatchObject({ status: 403 })
      }
      await expect(outsider.client.agent.releaseReports(agentID)).rejects.toMatchObject({ status: 403 })
      expect(await production(ctx, agentID)).toBe(1)
      await reviewer.client.agent.promote(agentID, "production", input)
      expect(await production(ctx, agentID)).toBe(version)
      // A restore is a movement too: only a reviewer makes it.
      await expect(maintainer.client.agent.promote(agentID, "production", { version: 1 })).rejects.toMatchObject({
        status: 403,
      })
      await ctx.client.agent.removeReleasePolicy(agentID)
      expect((await ctx.client.agent.releasePolicy(agentID)).policy).toBeNull()
    })
  })
}
