import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"

import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-workspace-server-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: true })
  const identity = IdentityStore.memory()
  const application = await Server.compose(config, {
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    toolboxes: ToolboxStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    files,
    artifacts,
    env: {},
    runs: Store.memory(),
    model: ScriptedModel.create([]).model,
  })
  const app = application.builder
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => app.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  return { app, identity, url: server.url.origin }
}

test("a migrated install lists the default workspace and refuses a second one while isolation is off", async () => {
  const ctx = await setup()
  const admin = await adminSession(ctx.url, ctx.identity)
  const me = await admin.client.auth.me()
  expect(me.installRole).toBe("admin")
  expect(me.workspaces).toHaveLength(1)
  expect(me.workspaces[0]?.slug).toBe("default")
  expect(me.workspaces[0]?.role).toBe("admin")
  await expect(admin.client.workspace.create({ name: "Finance", slug: "finance" })).rejects.toMatchObject({
    status: 403,
  })
  const contributor = await userSession(ctx.url, ctx.identity, { email: "pat@example.test", role: "contributor" })
  const theirs = await contributor.client.auth.me()
  expect(theirs.workspaces[0]?.role).toBe("viewer")
  const agent = await admin.client.agent.create({ name: "assistant" })
  expect((await contributor.client.agent.list()).map((item) => item.name)).toEqual(["assistant"])
  expect((await admin.client.agent.get(agent.id)).spec.name).toBe("assistant")
})

test("with isolation on, a member of one workspace cannot read the other workspace", async () => {
  const ctx = await setup()
  const admin = await adminSession(ctx.url, ctx.identity)
  const settings = await admin.client.settings.get()
  await admin.client.settings.update({ ...settings, workspaces: { enforce: true } })
  const finance = await admin.client.workspace.create({ name: "Finance", slug: "finance" })
  const support = await admin.client.workspace.create({ name: "Support", slug: "support" })
  const outsider = await userSession(ctx.url, ctx.identity, { email: "fin@example.test", role: "contributor" })
  await outsider.client.auth.me()
  const home = (await admin.client.auth.me()).workspaces.find((item) => item.slug === "default")
  expect(home).toBeDefined()
  const kept = (await admin.client.workspace.members(home!.id)).filter(
    (member) => member.userID !== outsider.account.id,
  )
  await admin.client.workspace.setMembers(home!.id, {
    members: kept.map((member) => ({ userID: member.userID, role: member.directRole ?? member.role })),
  })
  await admin.client.workspace.setMembers(finance.id, {
    members: [
      { userID: admin.account.id, role: "admin" },
      { userID: outsider.account.id, role: "builder" },
    ],
  })
  const agent = await admin.client.agent.create({ name: "ledger" })
  expect(agent.name).toBe("ledger")
  const hidden = await fetch(`${ctx.url}/api/agents/${agent.id}`, {
    headers: { authorization: `Bearer ${outsider.token}` },
  })
  expect(hidden.status).toBe(404)
  expect((await outsider.client.agent.list({ workspaceID: finance.id })).map((item) => item.name)).toEqual([])
  expect((await outsider.client.agent.list()).map((item) => item.name)).toEqual([])
  const created = await fetch(`${ctx.url}/api/agents?workspaceID=${finance.id}`, {
    method: "POST",
    headers: { authorization: `Bearer ${outsider.token}`, "content-type": "application/json" },
    body: JSON.stringify({ name: "invoices" }),
  })
  expect(created.status).toBe(201)
  expect((await outsider.client.agent.list({ workspaceID: finance.id })).map((item) => item.name)).toEqual(["invoices"])
  expect((await admin.client.agent.list({ workspaceID: finance.id })).map((item) => item.name)).toEqual(["invoices"])
  expect(
    (await admin.client.agent.specs({ workspaceID: finance.id })).map((item) => item.spec.name),
  ).toEqual(["invoices"])
  expect((await admin.client.agent.specs()).map((item) => item.spec.name).toSorted()).toEqual(["invoices", "ledger"])
  await admin.client.workspace.setMembers(support.id, {
    members: [
      { userID: admin.account.id, role: "admin" },
      { userID: outsider.account.id, role: "viewer" },
    ],
  })
  await expect(outsider.client.agent.list()).rejects.toMatchObject({ status: 403 })
})
