/** AGE-107: spending limits for the company, a team, a person or an agent, and the Spend report. */
import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentRecordStore } from "@xone/builder/agent-record-store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { TriggerStore } from "@xone/builder/trigger-store"
import { Settings } from "@xone/contracts/settings"

import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0)) await stop()
})

/** Every run makes one model call that costs one dollar. */
const replies: ScriptedModel.Reply[] = Array.from({ length: 30 }, () => ({
  text: "Done.",
  usage: { input: 1, output: 1, total: 2, cached: 0, cost: 1 },
}))

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-spend-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    agentRecords: AgentRecordStore.memory(),
    registry: RegistryStore.memory(),
    toolboxes: ToolboxStore.memory(),
    triggers: TriggerStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model: ScriptedModel.create(replies).model,
  })
  const app = application.builder
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => app.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  const ada = await userSession(url, identity, { email: "ada@example.test", name: "Ada" })
  const agent = (name: string) => admin.client.agent.create({ name, prompt: "Answer." })
  const limit = async (quotas: Partial<Settings.Info["quotas"]>) => {
    const { revision, ...current } = await admin.client.settings.get()
    return admin.client.settings.update({ ...current, quotas: { user: {}, agent: {}, ...quotas }, revision })
  }
  async function run(client: typeof admin.client, agentID: string) {
    const started = await client.run.create({ task: "go", agentID })
    for (let attempt = 0; attempt < 200; attempt++) {
      const info = await client.run.get(started.id)
      if (info.status !== "running") return info
      await Bun.sleep(10)
    }
    throw new Error("Timed out")
  }
  return { app, url, identity, admin, ada, agent, limit, run }
}

test("settings saved before the upgrade keep working", () => {
  const stored = { quotas: { user: { daily: 2 }, agent: { monthly: 5 } } }
  expect(Settings.Info.parse(stored).quotas).toEqual(stored.quotas)
})

test("a higher limit for one agent does not change any other agent", async () => {
  const ctx = await setup()
  const busy = await ctx.agent("busy")
  const other = await ctx.agent("other")
  await ctx.limit({ agent: { daily: 0.5 }, agents: { [busy.id]: { daily: 10 } } })

  for (const _ of [1, 2, 3]) expect((await ctx.run(ctx.ada.client, busy.id)).status).toBe("completed")
  expect((await ctx.run(ctx.ada.client, other.id)).status).toBe("completed")
  const refused = await ctx.run(ctx.ada.client, other.id)
  expect(refused.status).toBe("budget_exceeded")
  expect(refused.answer).toContain("the agent has spent $1.0000 this day, over its quota of $0.5")

  const report = await ctx.admin.client.spend.get()
  expect(report.agents.find((row) => row.id === busy.id)).toMatchObject({
    name: "busy",
    limit: { daily: 10 },
    own: { daily: 10 },
    spent: { day: 3, month: 3 },
    remaining: { day: 7 },
    status: "ok",
  })
  expect(report.agents.find((row) => row.id === other.id)).toMatchObject({
    limit: { daily: 0.5 },
    spent: { day: 1 },
    status: "over",
  })
})

test("a team pays for its people, and its total agrees with Usage for the same period", async () => {
  const ctx = await setup()
  const agent = await ctx.agent("writer")
  const [workspace] = await ctx.admin.client.workspace.list()
  const members = await ctx.admin.client.workspace.members(workspace!.id)
  if (!members.some((member) => member.userID === ctx.ada.account.id))
    await ctx.admin.client.workspace.setMembers(workspace!.id, {
      members: [
        ...members.map((member) => ({ userID: member.userID, role: member.role })),
        { userID: ctx.ada.account.id as never, role: "builder" as const },
      ],
    })
  const team = async (name: string) => {
    const made = await ctx.admin.client.workspace.createTeam(workspace!.id, { name })
    await ctx.admin.client.team.update(made.id, { members: [{ userID: ctx.ada.account.id as never, role: "member" }] })
    return made
  }
  const first = await team("Support")
  const second = await team("Sales")

  // With two teams the oldest pays until an admin chooses.
  await ctx.run(ctx.ada.client, agent.id)
  await ctx.run(ctx.admin.client, agent.id)
  let report = await ctx.admin.client.spend.get()
  const paid = (id?: string) => report.teams.find((row) => row.id === id)?.spent.month
  expect([paid(first.id), paid(second.id), paid(undefined)]).toEqual([1, 0, 1])
  expect(report.people.find((person) => person.userID === ctx.ada.account.id)).toMatchObject({
    teamIDs: [first.id, second.id],
    payingTeamID: first.id,
  })

  await ctx.limit({ payingTeams: { [ctx.ada.account.id]: second.id }, teams: { [second.id]: { monthly: 1.5 } } })
  expect((await ctx.run(ctx.ada.client, agent.id)).status).toBe("completed")
  const refused = await ctx.run(ctx.ada.client, agent.id)
  expect(refused.answer).toContain("the team 'Sales' has spent $2.0000 this month")
  // Someone on no team is not held to it.
  expect((await ctx.run(ctx.admin.client, agent.id)).status).toBe("completed")

  report = await ctx.admin.client.spend.get()
  expect([paid(first.id), paid(second.id), paid(undefined)]).toEqual([0, 2, 2])
  const since = report.since.month
  for (const groupBy of ["agent", "user", "team"] as const) {
    const usage = await ctx.admin.client.usage.get({ groupBy, since })
    expect(usage.totals.cost).toBe(report.company.spent.month)
  }
  const byTeam = await ctx.admin.client.usage.get({ groupBy: "team", since })
  expect(Object.fromEntries(byTeam.rows.map((row) => [row.label ?? row.key, row.usage.cost]))).toEqual({
    Sales: 2,
    none: 2,
  })
  expect(report.teams.reduce((sum, row) => sum + row.spent.month, 0) + report.unowned.month).toBe(
    report.company.spent.month,
  )
})

test("the agent's owner and the admins are warned before a limit is reached, once", async () => {
  const ctx = await setup()
  const agent = await ctx.agent("writer")
  const record = await ctx.admin.client.agent.record(agent.id)
  await ctx.admin.client.agent.updateRecord(agent.id, {
    ownerID: ctx.ada.account.id,
    expectedRevision: record.revision,
  })
  const bob = await userSession(ctx.url, ctx.identity, { email: "bob@example.test", name: "Bob" })
  await ctx.limit({ agent: { daily: 4 }, warnPercent: 50 })
  const warnings = async (client: typeof ctx.admin.client) =>
    (await client.inbox.list()).items.filter((item) => item.kind === "spend")

  await ctx.run(ctx.admin.client, agent.id)
  await ctx.app.inbox.checkSpend()
  expect(await warnings(ctx.admin.client)).toEqual([])

  await ctx.run(ctx.admin.client, agent.id)
  await ctx.app.inbox.checkSpend()
  await ctx.app.inbox.checkSpend()
  for (const client of [ctx.admin.client, ctx.ada.client]) {
    const found = await warnings(client)
    expect(found).toHaveLength(1)
    expect(found[0]?.spend).toEqual({ scope: "agent", name: "writer", window: "day", spent: 2, limit: 4 })
  }
  expect(await warnings(bob.client)).toEqual([])

  // A raised limit takes the warning away.
  await ctx.limit({ agent: { daily: 100 }, warnPercent: 50 })
  expect(await warnings(ctx.ada.client)).toEqual([])
})

test("only an admin reads the Spend report", async () => {
  const ctx = await setup()
  expect(ctx.ada.client.spend.get()).rejects.toMatchObject({ status: 403 })
})
