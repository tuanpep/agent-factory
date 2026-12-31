import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { PostgresAgentStore } from "@xone/builder/agent-store/postgres"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { AuditStore } from "@xone/builder/audit-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"

import { tmpDatabase } from "../../../packages/agent/test/lib/postgres"
import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

async function setup(agents: AgentStore.Store = AgentStore.memory()) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-agent-retire-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const audit = AuditStore.memory()
  const application = await Server.compose(config, {
    agents,
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    audit,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model: ScriptedModel.create([{ text: "Done." }]).model,
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => application.builder.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const admin = await adminSession(server.url.origin, identity)
  return { url: server.url.origin, identity, admin, audit, agents }
}

async function retireKeepsHistory(agents: AgentStore.Store) {
  const ctx = await setup(agents)
  const created = await ctx.admin.client.agent.create({ name: "orders", prompt: "Take orders." })
  const draft = await ctx.admin.client.agent.saveDraft(created.id, { ...created, prompt: "Take more orders." })
  const published = await ctx.admin.client.agent.publish(created.id, { expectedDraftRevision: draft.revision })
  await ctx.admin.client.agent.promote(created.id, "production", { version: published.version })

  const opened = await ctx.admin.client.agent.openChange(created.id, { baseVersion: published.version })
  const edited = await ctx.admin.client.agent.updateChange(created.id, opened.id, {
    ...created,
    prompt: "Changed orders.",
    expectedRevision: opened.revision,
  })
  await ctx.admin.client.agent.submitChange(created.id, opened.id, { expectedRevision: edited.revision })
  const approved = await ctx.admin.client.agent.approveChange(created.id, opened.id, {
    expectedRevision: edited.revision,
    note: "Ship it",
  })

  const rejectedOpen = await ctx.admin.client.agent.openChange(created.id, {
    baseVersion: approved.review!.publishedVersion!,
  })
  const rejectedEdit = await ctx.admin.client.agent.updateChange(created.id, rejectedOpen.id, {
    ...created,
    prompt: "Rejected orders.",
    expectedRevision: rejectedOpen.revision,
  })
  await ctx.admin.client.agent.submitChange(created.id, rejectedOpen.id, { expectedRevision: rejectedEdit.revision })
  await ctx.admin.client.agent.rejectChange(created.id, rejectedOpen.id, {
    expectedRevision: rejectedEdit.revision,
    note: "Not yet",
  })

  const versions = await ctx.admin.client.agent.versions(created.id)
  expect(versions.length).toBeGreaterThan(1)
  await ctx.admin.client.agent.remove(created.id)

  expect((await ctx.admin.client.agent.list()).some((agent) => agent.id === created.id)).toBe(false)
  await expect(ctx.admin.client.run.create({ agentID: created.id, task: "Run it." })).rejects.toThrow(/Unknown agent/)
  await expect(ctx.admin.client.run.create({ agentID: created.id, task: "Draft.", draft: true })).rejects.toThrow(
    /Unknown agent/,
  )
  await expect(ctx.admin.client.run.create({ agentID: created.id, task: "Pinned.", version: 1 })).rejects.toThrow(
    /Unknown agent/,
  )
  await expect(ctx.admin.client.session.create({ agentID: created.id })).rejects.toThrow(/Unknown agent|not found/i)
  await expect(ctx.admin.client.agent.draft(created.id)).rejects.toMatchObject({ status: 404 })

  const kept = await ctx.admin.client.agent.versions(created.id)
  expect(kept.map((entry) => entry.version)).toEqual(versions.map((entry) => entry.version))
  expect((await ctx.admin.client.agent.version(created.id, 1)).spec.prompt).toBe("Take orders.")
  const approvals = await ctx.admin.client.agent.changes(created.id)
  expect(approvals.map((change) => change.id).toSorted()).toEqual([opened.id, rejectedOpen.id].toSorted())
  expect(await ctx.admin.client.agent.change(created.id, opened.id)).toMatchObject({ state: "approved" })

  const contributor = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", role: "contributor" })
  await expect(contributor.client.agent.versions(created.id)).rejects.toMatchObject({ status: 404 })
  await expect(contributor.client.agent.changes(created.id)).rejects.toMatchObject({ status: 404 })

  const again = await ctx.admin.client.agent.create({ name: "orders", prompt: "New orders." })
  expect(again.id).not.toBe(created.id)
  expect(again.name).toBe("orders")

  const audit = await ctx.admin.client.audit.config()
  const named = (type: string) => audit.items.filter((item) => item.type === type && item.target === created.id)
  for (const type of [
    "config.agent.draft_saved",
    "config.agent.published",
    "config.agent.promoted",
    "config.agent.approved",
    "config.agent.rejected",
    "config.agent.removed",
  ]) {
    expect(named(type).length, type).toBeGreaterThan(0)
    expect(named(type)[0]).toMatchObject({ actor: ctx.admin.account.id, target: created.id })
  }
  expect(JSON.stringify(audit.items)).not.toContain("Take orders.")
  expect(JSON.stringify(audit.items)).not.toContain("Changed orders.")
}

test("retiring an agent stops it, frees its name and keeps versions for an admin", async () => {
  await retireKeepsHistory(AgentStore.memory())
})

test.skipIf(!process.env.XONE_TEST_DATABASE_URL)(
  "PostgreSQL retirement keeps versions and lets the name be reused",
  async () => {
    await using database = await tmpDatabase()
    const agents = await PostgresAgentStore.open(database.url)
    cleanup.push(() => agents.close())
    await retireKeepsHistory(agents)
  },
)
