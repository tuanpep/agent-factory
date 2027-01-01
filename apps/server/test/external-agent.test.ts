/** AGE-134: admins record and import agents that run elsewhere; nobody else sees them. */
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

import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0)) await stop()
})

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-external-agent-"))
  const identity = IdentityStore.memory()
  const files = FileStore.memory()
  const application = await Server.compose(await Config.load({ directory }), {
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    env: {},
    runs: Store.memory(),
    model: ScriptedModel.create([]).model,
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => application.builder.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const url = server.url.origin
  return { url, identity, admin: await adminSession(url, identity) }
}

test("admins keep the inventory, over the API, with each change audited", async () => {
  const { url, identity, admin } = await setup()
  const contributor = await userSession(url, identity, { email: "dev@example.test" })
  expect((await fetch(`${url}/api/external-agents`)).status).toBe(401)
  await expect(contributor.client.externalAgent.list()).rejects.toMatchObject({ status: 403 })
  await expect(contributor.client.externalAgent.create({ name: "A", tool: "B" })).rejects.toMatchObject({
    status: 403,
  })

  const api = admin.client.externalAgent
  const made = await api.create({ name: "Helpdesk", tool: "Other tool", url: "https://example.test/bot" })
  await expect(api.create({ name: "helpdesk", tool: "Other tool" })).rejects.toMatchObject({ status: 409 })
  for (const url of ["ftp://example.test", "javascript:alert(1)", "https://user:secret@example.test"])
    await expect(api.create({ name: "Bad", tool: "Other tool", url })).rejects.toMatchObject({ status: 400 })
  expect(await api.import({ items: [{ name: "Reports", tool: "Other tool" }] })).toMatchObject({ added: 1 })
  await api.update(made.id, { name: "Helpdesk", tool: "Other tool", status: "stopped" })
  expect((await api.list()).map((item) => [item.name, item.status])).toEqual([
    ["Helpdesk", "stopped"],
    ["Reports", "running"],
  ])
  await api.remove(made.id)
  await expect(api.remove(made.id)).rejects.toMatchObject({ status: 404 })
  const facts = (await admin.client.audit.config()).items.filter((item) => item.type.includes("external_agent"))
  expect(facts.map((item) => item.type).toSorted()).toEqual(
    ["recorded", "recorded", "removed", "updated"].map((fact) => expect.stringContaining(fact)),
  )
  expect(facts.every((item) => item.actor === admin.account.id)).toBe(true)
})
