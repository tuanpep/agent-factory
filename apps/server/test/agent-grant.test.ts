/** AGE-127: who may run an agent. */
import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentGrantStore } from "@xone/builder/agent-grant-store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { Api } from "@xone/contracts/api"
import { Client } from "@xone/contracts/client"
import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

async function setup(
  input: { agents?: AgentStore.Store; grants?: AgentGrantStore.Store; script?: ScriptedModel.Reply[] } = {},
) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-agent-grant-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const agents = input.agents ?? AgentStore.memory()
  const grants = input.grants ?? AgentGrantStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents,
    agentGrants: grants,
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model: ScriptedModel.create(input.script ?? [{ text: "Done." }]).model,
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => application.builder.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const admin = await adminSession(server.url.origin, identity)
  return { url: server.url.origin, identity, admin, agents, grants, app: application.builder }
}

test("a new agent stays open to everyone, and removing the grant hides it", async () => {
  const ctx = await setup()
  const created = await ctx.admin.client.agent.create({
    name: "orders",
    prompt: "Take orders.",
    ownerID: ctx.admin.account.id,
    purpose: "Take orders.",
  })
  const ada = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", name: "Ada", role: "contributor" })
  expect((await ada.client.agent.list()).map((agent) => agent.id)).toContain(created.id)
  const grants = await ctx.admin.client.agent.grants(created.id)
  expect(grants).toMatchObject([{ audience: { kind: "everyone" }, grantedBy: null }])

  await ctx.admin.client.agent.revokeGrant(created.id, grants[0]!.id)
  expect((await ada.client.agent.list()).map((agent) => agent.id)).not.toContain(created.id)
  expect((await ada.client.search.query({ q: "orders" })).agents.map((agent) => agent.id)).not.toContain(created.id)
  await expect(ada.client.agent.get(created.id)).rejects.toMatchObject({ status: 404 })
  const refused = ada.client.run.create({ task: "hi", agentID: created.id })
  await expect(refused).rejects.toMatchObject({ message: "No agent you can use has that ID" })
  await expect(refused).rejects.not.toMatchObject({ message: expect.stringContaining("orders") })

  const person = await ctx.admin.client.agent.grant(created.id, {
    audience: { kind: "person", userID: ada.account.id },
  })
  expect((await ada.client.agent.list()).map((agent) => agent.id)).toContain(created.id)
  const run = await ada.client.run.create({ task: "hi", agentID: created.id })
  expect(run.id).toEqual(expect.any(String))

  const audit = await ctx.admin.client.audit.config()
  expect(audit.items.map((entry) => entry.type)).toEqual(
    expect.arrayContaining(["config.agent.access_granted", "config.agent.access_revoked"]),
  )
  await ctx.admin.client.agent.revokeGrant(created.id, person.id)
})

test("an existing agent gets one everyone grant, and a later restart does not restore a removed grant", async () => {
  const agents = AgentStore.memory()
  const grants = AgentGrantStore.memory()
  const first = await setup({ agents, grants })
  const created = await first.admin.client.agent.create({
    name: "legacy",
    prompt: "Help.",
    ownerID: first.admin.account.id,
    purpose: "Help.",
  })
  const [everyone] = await first.admin.client.agent.grants(created.id)
  await first.admin.client.agent.revokeGrant(created.id, everyone!.id)
  expect(await grants.listByAgent(created.id)).toEqual([])

  const second = await setup({ agents, grants })
  const admin = await adminSession(second.url, second.identity)
  expect(await grants.listByAgent(created.id)).toEqual([])
  const ada = await userSession(second.url, second.identity, {
    email: "ada@example.test",
    name: "Ada",
    role: "contributor",
  })
  expect((await ada.client.agent.list()).map((agent) => agent.name)).not.toContain("legacy")
  void admin
})

test("a team grant lets a member run the agent and hides it from everyone else", async () => {
  const ctx = await setup()
  const created = await ctx.admin.client.agent.create({
    name: "payroll",
    prompt: "Help with payroll.",
    ownerID: ctx.admin.account.id,
    purpose: "Help with payroll.",
  })
  const ada = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", name: "Ada", role: "contributor" })
  const bob = await userSession(ctx.url, ctx.identity, { email: "bob@example.test", name: "Bob", role: "contributor" })
  const [space] = await ctx.admin.client.workspace.list()
  const team = await ctx.admin.client.workspace.createTeam(space!.id, { name: "Payables", grant: "viewer" })
  await ctx.admin.client.team.update(team.id, { members: [{ userID: ada.account.id, role: "member" }] })
  const [everyone] = await ctx.admin.client.agent.grants(created.id)
  await ctx.admin.client.agent.revokeGrant(created.id, everyone!.id)
  await expect(
    ctx.admin.client.agent.grant(created.id, {
      audience: { kind: "team", teamID: team.id },
      expiresAt: "2020-01-01T00:00:00.000Z",
    }),
  ).rejects.toMatchObject({ status: 400 })
  await ctx.admin.client.agent.grant(created.id, { audience: { kind: "team", teamID: team.id } })
  expect((await ada.client.agent.list()).map((agent) => agent.id)).toContain(created.id)
  expect((await bob.client.agent.list()).map((agent) => agent.id)).not.toContain(created.id)
  await expect(bob.client.run.create({ task: "hi", agentID: created.id })).rejects.toMatchObject({
    message: "No agent you can use has that ID",
  })
})

test("an agent stored before grants existed is usable after the upgrade", async () => {
  const agents = AgentStore.memory()
  const grants = AgentGrantStore.memory()
  const seed = await setup({ agents, grants })
  const created = await seed.admin.client.agent.create({
    name: "kept",
    prompt: "Help.",
    ownerID: seed.admin.account.id,
    purpose: "Help.",
  })
  await grants.removeByAgent(created.id)
  const fresh = AgentGrantStore.memory()
  const upgraded = await setup({ agents, grants: fresh })
  const ada = await userSession(upgraded.url, upgraded.identity, {
    email: "ada@example.test",
    name: "Ada",
    role: "contributor",
  })
  expect((await ada.client.agent.list()).map((agent) => agent.id)).toContain(created.id)
  expect(await fresh.listByAgent(created.id)).toMatchObject([{ audience: { kind: "everyone" } }])
})

async function restricted(ctx: Awaited<ReturnType<typeof setup>>, name: string) {
  const created = await ctx.admin.client.agent.create({
    name,
    description: "Restricted.",
    mode: "all",
    prompt: "Help.",
    ownerID: ctx.admin.account.id,
    purpose: "Help.",
  })
  const [everyone] = await ctx.admin.client.agent.grants(created.id)
  await ctx.admin.client.agent.revokeGrant(created.id, everyone!.id)
  return created
}

test("delegating to an agent the person has no grant for starts no run of it", async () => {
  const ctx = await setup({
    script: [
      { calls: [{ name: "task", arguments: { agent: "payroll", description: "pay", prompt: "pay" } }] },
      { text: "Done." },
      { text: "Done." },
    ],
  })
  const payroll = await restricted(ctx, "payroll")
  const desk = await ctx.admin.client.agent.create({
    name: "desk",
    prompt: "Delegate.",
    subagents: [payroll.id],
    ownerID: ctx.admin.account.id,
    purpose: "Delegate.",
  })
  const ada = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", name: "Ada", role: "contributor" })
  const run = await ada.client.run.create({ task: "hi", agentID: desk.id })
  for (let attempt = 0; attempt < 200; attempt++) {
    if ((await ctx.app.engine.store.get(run.id))?.status !== "running") break
    await Bun.sleep(10)
  }
  expect((await ctx.app.engine.store.get(run.id))?.status).toBe("completed")
  expect(await ctx.app.engine.store.children(run.id)).toEqual([])
})

test("no refusal names an agent the person has no grant for", async () => {
  const ctx = await setup()
  const payroll = await restricted(ctx, "payroll")
  const ada = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", name: "Ada", role: "contributor" })
  const unknown = "agt_00000000-0000-7000-8000-000000000000" as never
  for (const attempt of [
    () => ada.client.session.create({ agentID: payroll.id }),
    () => ada.client.session.create({ agentID: unknown }),
    () => ada.client.run.create({ task: "hi", agentID: unknown }),
  ]) {
    const error = await attempt().then(
      () => undefined,
      (cause: Error) => cause,
    )
    expect(error).toBeDefined()
    expect(error!.message).not.toContain("payroll")
  }
})

test("a removed grant is refused on every other start route", async () => {
  const ctx = await setup({ script: Array.from({ length: 4 }, () => ({ text: "Done." })) })
  const created = await ctx.admin.client.agent.create({
    name: "payroll",
    description: "Payroll.",
    prompt: "Help.",
    ownerID: ctx.admin.account.id,
    purpose: "Help.",
  })
  // An admin role would pass without a grant, so the schedule's person becomes a contributor afterwards.
  const ada = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", name: "Ada", role: "admin" })
  const key = await ada.client.agentKey.create(created.id, { name: "CI" })
  await ada.client.trigger.create(created.id, {
    kind: "cron",
    schedule: "* * * * *",
    taskTemplate: "Pay",
    runAs: ada.account.id,
  })
  const session = await ada.client.session.create({ agentID: created.id })
  await ctx.identity.updateUser({
    ...(await ctx.identity.user(ada.account.id))!,
    role: "contributor",
    updatedAt: new Date().toISOString(),
  })
  const [everyone] = await ctx.admin.client.agent.grants(created.id)
  await ctx.admin.client.agent.revokeGrant(created.id, everyone!.id)

  await ctx.app.settings.update({ ...ctx.app.settings.get(), a2aServer: { enabled: true } })

  expect((await ctx.app.triggers.runDue(new Date(Date.now() + 120_000))).started).toEqual([])
  const keyed = Client.create({ baseUrl: ctx.url, token: key.key })
  await expect(keyed.run.create({ task: "hi" })).rejects.toThrow(/No agent you can use|cannot use/)
  await expect(ada.client.run.create({ task: "hi", sessionID: session.id })).rejects.toThrow(/No agent you can use/)
  const card = await fetch(`${ctx.url}${Api.path(Api.routes.a2a.card.path, { agentID: created.id })}`, {
    headers: { authorization: `Bearer ${ada.token}` },
  })
  expect(card.status).toBe(404)
  expect(await ctx.app.engine.store.list(10)).toEqual([])
})
