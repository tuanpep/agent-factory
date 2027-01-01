/** AGE-113 and AGE-140: a person's own agents through their own routes, and their schedules. */
import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import type { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { Access } from "@xone/builder/access"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { TriggerStore } from "@xone/builder/trigger-store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Id } from "@xone/contracts/id"
import type { PersonalAgent } from "@xone/contracts/personal-agent"
import { Toolbox } from "@xone/contracts/toolbox"
import { Trigger } from "@xone/contracts/trigger"

import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0).toReversed()) await stop()
})

const ORDERS = "https://127.0.0.1"
const DAY = 86_400_000

const toolboxInput = (name: string, extra: { auth?: boolean; credential?: boolean }) =>
  Toolbox.Input.parse({
    name,
    description: "Orders.",
    prefix: name,
    enabled: true,
    ...(extra.auth ? { auth: [{ id: "orders_auth", type: "bearer", hosts: ["127.0.0.1"], scheme: "https" }] } : {}),
    sources: [
      {
        type: "api",
        id: "orders-api",
        name: "Orders API",
        baseUrl: ORDERS,
        credentials: extra.credential
          ? [{ header: "x-key", secret: "ORDERS_KEY", host: "127.0.0.1", scheme: "https" }]
          : [],
        allowHosts: ["127.0.0.1"],
        operations: ["get_order", "cancel_order"].map((operation) => ({
          name: operation,
          description: `${operation} by ID`,
          method: operation === "get_order" ? "GET" : "POST",
          path: "/orders/{id}",
          parameters: {
            type: "object",
            additionalProperties: false,
            properties: { id: { type: "string" } },
            required: ["id"],
          },
          risk: operation === "get_order" ? "read" : "write",
        })),
      },
    ],
  })

async function world() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-studio-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const runs = Store.memory()
  const scripted = ScriptedModel.create(
    Array.from({ length: 40 }, (_, index) =>
      index === 0 ? { calls: [{ name: "orders_get_order", arguments: { id: "1" } }] } : { text: "Done." },
    ),
  ).model
  const model: Model.Info = {
    id: scripted.id,
    generate: async (request) =>
      request.outputSchema?.name === "agent_suggestion"
        ? {
            message: {
              role: "assistant",
              content: JSON.stringify({
                name: "Order helper",
                description: "Looks up orders",
                prompt: "Look up orders.",
                tools: ["orders_get_order", "orders_cancel_order", "keyed_get_order"],
                knowledgeBases: [],
                cases: [],
              }),
            },
            finishReason: "stop",
            usage: { input: 1, output: 1, total: 2, cost: 0.4 },
          }
        : scripted.generate(request),
  }
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    runs,
    triggers: TriggerStore.memory(),
    secretStore: SecretStore.memory(),
    secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 7).toString("base64") } },
    identity,
    listAccounts: async () =>
      (await identity.listUsers()).map(({ id, email, name, role, disabled }) => ({ id, email, name, role, disabled })),
    activeUser: async (id) => {
      const account = await identity.user(id)
      return account && !account.disabled ? account : undefined
    },
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    model,
  })
  const app = application.builder
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => rm(directory, { recursive: true, force: true }),
    () => app.close(),
    () => server.stop(true),
  )
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  const person = (name: string) =>
    userSession(url, identity, { email: `${name}@example.test`, name, role: "contributor" })
  const ada = await person("ada")
  const bob = await person("bob")
  await app.settings.update({ ...app.settings.get(), egress: { approvedInternalHosts: ["127.0.0.1"] } })
  const workspace = (await admin.client.workspace.list())[0]!
  await admin.client.workspace.setMembers(workspace.id, {
    members: [
      { userID: admin.account.id, role: "admin" },
      { userID: ada.account.id, role: "viewer" },
      { userID: bob.account.id, role: "viewer" },
    ],
  })
  const team = await admin.client.workspace.createTeam(workspace.id, { name: "Pilot" })
  const join = (...userIDs: string[]) =>
    admin.client.team.update(team.id, {
      members: userIDs.map((userID) => ({ userID: Id.User.parse(userID), role: "member" as const })),
    })
  const settings = async (personalAgents: Record<string, unknown>) => {
    const current = await admin.client.settings.get()
    await admin.client.settings.update({
      ...current,
      personalAgents: { ...current.personalAgents, teams: [Id.Team.parse(team.id)], ...personalAgents },
    })
  }
  await join(ada.account.id)
  await settings({})
  const actor = Access.actor((await identity.user(admin.account.id))!)
  const toolbox = async (name: string, extra: { auth?: boolean; credential?: boolean }) => {
    const created = await app.toolboxes.create(toolboxInput(name, extra), actor)
    if (!("detail" in created)) throw new Error(JSON.stringify(created))
    const published = await app.toolboxes.publish(created.detail.id, {}, actor)
    if (!published || !("detail" in published)) throw new Error(JSON.stringify(published))
    await app.toolboxes.maintainers(created.detail.id, { maintainers: [actor.id], visibility: "org" }, actor)
    return created.detail.id
  }
  const orders = await toolbox("orders", { auth: true })
  await toolbox("keyed", { credential: true })
  const input = (extra: Record<string, unknown> = {}) => ({
    name: "Order helper",
    prompt: "Look up orders.",
    tools: [{ toolbox: orders }],
    ...extra,
  })
  const finished = async (client: typeof ada.client, runID: string) => {
    await client.run.events(runID, { onEvent: () => {} })
    return client.run.get(runID)
  }
  return { url, app, runs, identity, admin, ada, bob, join, settings, orders, input, finished }
}

const refused = { status: 403 }

test("only people with the right reach the personal agent routes, and only their own agents", async () => {
  const w = await world()
  const { personalAgent } = w.bob.client
  await expect(personalAgent.list()).rejects.toMatchObject(refused)
  await expect(personalAgent.resources()).rejects.toMatchObject(refused)
  await expect(personalAgent.suggest({ description: "Orders" })).rejects.toMatchObject(refused)
  await expect(personalAgent.create(w.input())).rejects.toMatchObject(refused)

  const made = await w.ada.client.personalAgent.create(w.input())
  // Outside the group the answer is the refusal; inside it, someone else's agent does not exist.
  await expect(personalAgent.get(made.id)).rejects.toMatchObject(refused)
  await w.join(w.ada.account.id, w.bob.account.id)
  for (const call of [
    () => personalAgent.get(made.id),
    () => personalAgent.update(made.id, w.input()),
    () => personalAgent.remove(made.id),
    () => personalAgent.schedules(made.id),
  ])
    await expect(call()).rejects.toMatchObject({ status: 404 })
  // Neither of them makes a shared agent, and no field turns a personal one into one.
  await expect(w.ada.client.agent.create({ name: "Shared", prompt: "p" })).rejects.toMatchObject(refused)
  await expect(
    w.ada.client.personalAgent.update(made.id, { ...w.input(), subagents: [] } as never),
  ).rejects.toMatchObject({ status: 400 })

  await w.join()
  await expect(w.ada.client.personalAgent.create(w.input({ name: "Second" }))).rejects.toMatchObject(refused)
  expect((await w.ada.client.personalAgent.list()).map((agent) => agent.id)).toEqual([made.id])
})

test("a personal agent reads only, with its owner's own access, and only offers what its owner can use", async () => {
  const w = await world()
  const resources = await w.ada.client.personalAgent.resources()
  expect(resources.toolboxes.map((box) => [box.name, box.operations.map((entry) => entry.tool)])).toEqual([
    ["orders", ["orders_get_order"]],
  ])
  const proposal = await w.ada.client.personalAgent.suggest({ description: "Look up orders" })
  expect(proposal.tools.flatMap((box) => box.operations.map((entry) => entry.tool))).toEqual(["orders_get_order"])
  await expect(
    w.ada.client.personalAgent.create(w.input({ tools: [{ toolbox: w.orders, tools: ["cancel_order"] }] })),
  ).rejects.toMatchObject({ status: 400 })
  // The same rule holds below the routes, whoever saves.
  const write = await w.app.agents.createPersonal(
    AgentSpec.Input.parse({ name: "Writer", prompt: "p", tools: [{ toolbox: w.orders, version: 1 }] }),
    Access.actor((await w.identity.user(w.ada.account.id))!),
  )
  expect(write).toMatchObject({ errors: expect.anything() })

  const made = await w.ada.client.personalAgent.create(w.input())
  expect(made.access.tools.map((tool) => tool.name)).toContain("orders_get_order")
  expect(made.access.tools.map((tool) => tool.name)).not.toContain("orders_cancel_order")

  // Only a shared connection exists, which a shared agent would use and this one must not.
  await w.app.secrets.put(w.admin.account.id, "ADMIN_TOKEN", "admin-connection-secret")
  const shared = await fetch(`${w.url}/api/connections`, {
    method: "POST",
    headers: { authorization: `Bearer ${w.admin.token}`, "content-type": "application/json" },
    body: JSON.stringify({ toolboxID: w.orders, authSchemeID: "orders_auth", scope: "shared", secret: "ADMIN_TOKEN" }),
  })
  expect(shared.status).toBe(201)
  const run = await w.ada.client.run.create({ task: "Order 1", agentID: made.id })
  await w.finished(w.ada.client, run.id)
  const events = JSON.stringify(await w.runs.events(run.id))
  expect(events).toContain("No connection is configured for auth scheme 'orders_auth'")
  expect(events).not.toContain("admin-connection-secret")
  await expect(w.bob.client.run.create({ task: "Order 1", agentID: made.id })).rejects.toThrow()
})

test("trials stay out of sight, the limit holds and suggestions count against spending", async () => {
  const w = await world()
  await w.settings({ maxPerPerson: 1 })
  const trial = await w.ada.client.personalAgent.create(w.input({ trial: true }))
  expect(trial.trial).toBe(true)
  expect(await w.ada.client.personalAgent.list()).toEqual([])
  expect((await w.ada.client.agent.list()).map((agent) => agent.id)).not.toContain(trial.id)
  const again = await w.ada.client.personalAgent.create(w.input({ trial: true }))
  await expect(w.ada.client.personalAgent.get(trial.id)).rejects.toMatchObject({ status: 404 })
  expect((await w.ada.client.personalAgent.update(again.id, w.input())).trial).toBe(false)
  expect((await w.ada.client.personalAgent.list()).map((agent) => agent.id)).toEqual([again.id])
  // Never published, and still there to talk to, for its owner only.
  expect((await w.ada.client.agent.list()).map((agent) => agent.id)).toContain(again.id)
  expect((await w.bob.client.agent.list()).map((agent) => agent.id)).not.toContain(again.id)
  await expect(w.ada.client.personalAgent.create(w.input({ name: "Second" }))).rejects.toMatchObject({
    status: 400,
    message: expect.stringContaining("1 personal agents"),
  })

  await w.admin.client.settings.update({
    ...(await w.admin.client.settings.get()),
    quotas: { users: { [w.ada.account.id]: { daily: 0.5 } } },
  })
  await w.ada.client.personalAgent.suggest({ description: "Orders" })
  await w.ada.client.personalAgent.suggest({ description: "Orders" })
  await expect(w.ada.client.personalAgent.suggest({ description: "Orders" })).rejects.toMatchObject({
    status: 400,
    message: expect.stringContaining("spending limit"),
  })
})

test("an unused agent is warned about in the inbox, then removed", async () => {
  const w = await world()
  const made = await w.ada.client.personalAgent.create(w.input())
  const later = (days: number) => new Date(Date.now() + days * DAY)
  expect(await w.app.myAgents.sweep(later(10))).toEqual({ removed: [] })
  expect((await w.ada.client.inbox.list({ kind: "result" })).items).toEqual([])
  expect(await w.app.myAgents.sweep(later(80))).toEqual({ removed: [] })
  expect((await w.ada.client.inbox.list({ kind: "result" })).items).toMatchObject([
    { sourceKind: "personal_agent", agentID: made.id, agent: "Order helper" },
  ])
  // Still inside the notice period.
  expect(await w.app.myAgents.sweep(later(91))).toEqual({ removed: [] })
  expect(await w.app.myAgents.sweep(later(95))).toEqual({ removed: [made.id] })
  expect(await w.ada.client.personalAgent.list()).toEqual([])
})

const daily = (extra: Partial<PersonalAgent.ScheduleInput> = {}) => ({
  frequency: "daily" as const,
  time: "09:00",
  timeZone: "Europe/Paris",
  task: "Summarise the orders",
  ...extra,
})

test("a schedule runs as its owner into their inbox, and stops with their right or account", async () => {
  const w = await world()
  const made = await w.ada.client.personalAgent.create(w.input({ tools: [] }))
  const schedule = await w.ada.client.personalAgent.createSchedule(made.id, daily())
  expect(schedule).toMatchObject({ frequency: "daily", time: "09:00", timeZone: "Europe/Paris", enabled: true })
  expect(new Date(schedule.nextRunAt!).toLocaleTimeString("en-GB", { timeZone: "Europe/Paris" })).toBe("09:00:00")
  await expect(w.bob.client.personalAgent.removeSchedule(made.id, schedule.id)).rejects.toMatchObject(refused)

  const first = await w.app.triggers.runDue(new Date(Date.now() + DAY + 60_000))
  expect(first.failed).toEqual([])
  expect(first.started).toHaveLength(1)
  const run = await w.finished(w.ada.client, first.started[0]!)
  expect((await w.runs.get(run.id))?.userID).toBe(w.ada.account.id)
  expect((await w.ada.client.inbox.list({ kind: "result" })).items.map((item) => item.runID)).toContain(run.id)

  await w.join()
  const without = await w.app.triggers.runDue(new Date(Date.now() + 2 * DAY + 60_000))
  expect(without).toMatchObject({ started: [], failed: [{ triggerID: schedule.id }] })
  await expect(w.ada.client.personalAgent.createSchedule(made.id, daily())).rejects.toMatchObject(refused)
  // Pausing and removing need no right.
  expect(
    await w.ada.client.personalAgent.updateSchedule(made.id, schedule.id, daily({ enabled: false })),
  ).toMatchObject({ enabled: false })

  await w.join(w.ada.account.id)
  await w.ada.client.personalAgent.updateSchedule(made.id, schedule.id, daily({ frequency: "weekly", weekday: 1 }))
  expect(await w.ada.client.personalAgent.schedules(made.id)).toMatchObject([{ frequency: "weekly", weekday: 1 }])
  await w.admin.client.user.update(w.ada.account.id, { disabled: true })
  const disabled = await w.app.triggers.runDue(new Date(Date.now() + 9 * DAY))
  expect(disabled).toMatchObject({ started: [], failed: [{ triggerID: schedule.id }] })
})

test("a 9:00 schedule stays at 9:00 local time across clock changes", () => {
  const next = (after: string) => Trigger.nextRun("0 9 * * *", after, "Europe/Paris")
  // Clocks go forward on 28 March 2027 and back on 31 October 2027.
  expect(next("2027-03-27T00:00:00Z")).toBe("2027-03-27T08:00:00.000Z")
  expect(next("2027-03-27T12:00:00Z")).toBe("2027-03-28T07:00:00.000Z")
  expect(next("2027-10-30T12:00:00Z")).toBe("2027-10-31T08:00:00.000Z")
  // A time the clock skips runs an hour later, and a repeated one runs once.
  expect(Trigger.nextRun("30 2 * * *", "2027-03-27T12:00:00Z", "Europe/Paris")).toBe("2027-03-28T01:30:00.000Z")
  expect(Trigger.nextRun("30 2 * * *", "2027-10-30T12:00:00Z", "Europe/Paris")).toBe("2027-10-31T00:30:00.000Z")
  expect(Trigger.nextRun("30 2 * * *", "2027-10-31T00:30:00Z", "Europe/Paris")).toBe("2027-11-01T01:30:00.000Z")
})
