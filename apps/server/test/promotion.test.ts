/** AGE-114, AGE-142: sharing a personal agent on the same record, and asking for a new one. */
import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { PostgresStore } from "@xone/agent/store/postgres"
import { Access } from "@xone/builder/access"
import { AgentGrantStore } from "@xone/builder/agent-grant-store"
import { PostgresAgentGrantStore } from "@xone/builder/agent-grant-store/postgres"
import { AgentRecordStore } from "@xone/builder/agent-record-store"
import { PostgresAgentRecordStore } from "@xone/builder/agent-record-store/postgres"
import { AgentRequestStore } from "@xone/builder/agent-request-store"
import { PostgresAgentRequestStore } from "@xone/builder/agent-request-store/postgres"
import { AgentStore } from "@xone/builder/agent-store"
import { PostgresAgentStore } from "@xone/builder/agent-store/postgres"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { AuditStore } from "@xone/builder/audit-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { MemoryStore } from "@xone/builder/memory-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { WorkspaceStore } from "@xone/builder/workspace-store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Id } from "@xone/contracts/id"
import { Memory } from "@xone/contracts/memory"
import type { Promotion } from "@xone/contracts/promotion"

import { tmpDatabase, url as databaseURL } from "../../../packages/agent/test/lib/postgres"
import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0).toReversed()) await stop()
})

async function memoryStores() {
  return {
    agents: AgentStore.memory(),
    agentRecords: AgentRecordStore.memory(),
    agentGrants: AgentGrantStore.memory(),
    agentRequests: AgentRequestStore.memory(),
    runs: Store.memory(),
  }
}

async function postgresStores() {
  const database = await tmpDatabase()
  const sql = Database.open(database.url)
  cleanup.push(
    () => database[Symbol.asyncDispose](),
    () => sql.close(),
  )
  await Migrations.applyAll(
    sql,
    [
      PostgresStore,
      PostgresAgentStore,
      PostgresAgentRecordStore,
      PostgresAgentGrantStore,
      PostgresAgentRequestStore,
    ].map((adapter) => adapter.migration),
  )
  return {
    agents: PostgresAgentStore.connect(sql),
    agentRecords: PostgresAgentRecordStore.connect(sql),
    agentGrants: PostgresAgentGrantStore.connect(sql),
    agentRequests: PostgresAgentRequestStore.connect(sql),
    runs: PostgresStore.connect(sql),
  }
}

type Stores = Awaited<ReturnType<typeof memoryStores>>

/** Things of ada's that must never reach the shared agent. */
const MARKERS = [
  "my salary",
  "zelda@marker.test",
  "Zelda Marker",
  "Quentin Secretname",
  "UNSELECTED-CHAT",
  "MEMORY-MARKER",
  "SECRET-MARKER-9182",
  "FILE-MARKER",
]

async function world(stores: Stores) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-promotion-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const memoryStore = MemoryStore.memory()
  const scripted = ScriptedModel.create(Array.from({ length: 60 }, () => ({ text: "Done." })))
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    ...stores,
    memoryStore,
    registry: RegistryStore.memory(),
    audit: AuditStore.memory(),
    workspaceStore: WorkspaceStore.memory(),
    secretStore: SecretStore.memory(),
    secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 9).toString("base64") } },
    identity,
    listAccounts: async () =>
      (await identity.listUsers()).map(({ id, email, name, role, disabled, approver }) => ({
        id,
        email,
        name,
        role,
        disabled,
        ...(approver === undefined ? {} : { approver }),
      })),
    activeUser: async (id) => {
      const account = await identity.user(id)
      return account && !account.disabled ? account : undefined
    },
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    model: scripted.model,
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => rm(directory, { recursive: true, force: true }),
    () => application.builder.close(),
    () => server.stop(true),
  )
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  const person = (name: string, role: "admin" | "contributor" = "contributor") =>
    userSession(url, identity, { email: `${name.split(" ")[0]!.toLowerCase()}@example.test`, name, role })
  const ada = await person("Ada Lovelace")
  const bob = await person("Bob")
  const builder = await person("Builder", "admin")
  await person("Zelda Marker")
  const workspace = (await admin.client.workspace.list())[0]!
  await admin.client.workspace.setMembers(workspace.id, {
    members: [admin, builder, ada, bob].map((user) => ({
      userID: user.account.id,
      role: user === ada || user === bob ? ("viewer" as const) : ("admin" as const),
    })),
  })
  const team = await admin.client.workspace.createTeam(workspace.id, { name: "Pilot" })
  await admin.client.team.update(team.id, { members: [{ userID: Id.User.parse(ada.account.id), role: "member" }] })
  const settings = await admin.client.settings.get()
  await admin.client.settings.update({ ...settings, personalAgents: { teams: [Id.Team.parse(team.id)] } })
  const make = async (name = "Order helper", prompt = "Help with orders.") => {
    const saved = await application.builder.agents.createPersonal(
      AgentSpec.Input.parse({ name, prompt, description: "Helps" }),
      Access.actor((await identity.user(ada.account.id))!),
    )
    if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
    return saved.spec
  }
  const chat = async (agentID: string, task: string) => {
    const session = await ada.client.session.create({ agentID })
    const run = await ada.client.run.create({ task, agentID, sessionID: session.id })
    for (let index = 0; index < 100; index++) {
      if ((await ada.client.run.get(run.id)).status !== "running") break
      await Bun.sleep(10)
    }
    return { sessionID: session.id, runID: run.id }
  }
  const request = (examples: { sessionID: string }[] = [], name = "Order helper"): Promotion.RequestInput => ({
    audience: { kind: "company" },
    ownerID: Id.User.parse(ada.account.id),
    name,
    purpose: "Answer questions about orders.",
    examples,
  })
  return {
    url,
    identity,
    app: application.builder,
    memoryStore,
    scripted,
    admin,
    ada,
    bob,
    builder,
    team,
    make,
    chat,
    request,
  }
}

const adapters: [string, () => Promise<Stores>][] = [
  ["memory", memoryStores],
  ...(databaseURL ? [["postgres", postgresStores] as [string, () => Promise<Stores>]] : []),
]

describe.each(adapters)("promotion (%s)", (_name, open) => {
  test("nothing private reaches the shared agent, and what runs is what was reviewed", async () => {
    const w = await world(await open())
    await w.ada.client.secret.put("ORDERS_KEY", { value: "SECRET-MARKER-9182" })
    const spec = await w.make(
      "Order helper",
      "Help with orders. Ask Quentin Secretname or Zelda Marker (zelda@marker.test). Key SECRET-MARKER-9182.",
    )
    const chosen = await w.chat(spec.id, "Where is order 7 for Zelda Marker?")
    const unchosen = await w.chat(spec.id, "UNSELECTED-CHAT about my salary")
    await w.memoryStore.save(Memory.sharedNamespace(spec.id), "MEMORY-MARKER", {
      source: { by: "maintainer", userID: w.ada.account.id },
    } as never)
    expect(await w.memoryStore.list(Memory.sharedNamespace(spec.id))).toHaveLength(1)
    const file = await w.ada.client.session.upload(unchosen.sessionID, new Blob(["FILE-MARKER"]), "FILE-MARKER.txt")

    // Only its creator may propose it.
    await expect(w.admin.client.promotion.submit(spec.id, w.request())).rejects.toMatchObject({ status: 404 })
    const preview = await w.ada.client.promotion.preview(spec.id, w.request([{ sessionID: chosen.sessionID }]))
    expect(preview.flags.map((flag) => flag.excerpt)).toEqual(
      expect.arrayContaining(["zelda@marker.test", "Quentin Secretname", "Zelda Marker"]),
    )
    const submitted = await w.ada.client.promotion.submit(spec.id, w.request([{ sessionID: chosen.sessionID }]))
    expect(submitted.state).toBe("pending")
    // The agent stays personal and working while it waits.
    await expect(w.admin.client.agent.get(spec.id)).rejects.toMatchObject({ status: 404 })
    await w.chat(spec.id, "Still mine?")

    // Without the duty or a builder role there is nothing to see.
    expect(await w.bob.client.promotion.list()).toEqual([])
    await expect(w.bob.client.promotion.get(submitted.id)).rejects.toMatchObject({ status: 404 })
    await expect(w.bob.client.approval.list({ kind: "promotion" })).rejects.toMatchObject({ status: 403 })

    const changed = await w.builder.client.promotion.update(submitted.id, {
      expectedRevision: submitted.revision,
      prompt: `${submitted.candidate.spec.prompt}\nBe brief.`,
    })
    const tested = await w.builder.client.promotion.test(submitted.id, { model: "scripted" })
    expect(tested.ready).toBe(true)
    // Results and decisions hold only for the revision they were made on.
    await expect(
      w.admin.client.promotion.decide(submitted.id, { decision: "approve", expectedRevision: changed.revision }),
    ).rejects.toMatchObject({ status: 409 })
    await expect(w.admin.client.approval.approve(submitted.id)).rejects.toMatchObject({ status: 400 })
    // A contributor cannot approve.
    await expect(
      w.builder.client.promotion.decide(submitted.id, { decision: "approve", expectedRevision: tested.revision }),
    ).rejects.toMatchObject({ status: 403 })

    const queued = await w.admin.client.approval.list({ kind: "promotion" })
    expect(queued.map((item) => item.id)).toEqual([submitted.id])
    const approved = await w.admin.client.promotion.decide(submitted.id, {
      decision: "approve",
      expectedRevision: tested.revision,
      budget: { monthly: 5 },
    })
    expect(approved.state).toBe("approved")

    const detail = await w.admin.client.agent.get(spec.id)
    expect(detail.spec.id).toBe(spec.id)
    expect(detail.spec.prompt).toBe(tested.candidate.spec.prompt)
    expect(detail.spec.memory.scope).toBe("none")
    const record = await w.admin.client.agent.record(spec.id)
    expect(record).toMatchObject({ scope: "company", ownerID: w.ada.account.id, riskTier: "read-only" })
    expect((await w.admin.client.settings.get()).quotas.agents?.[spec.id]).toEqual({ monthly: 5 })

    const before = w.scripted.requests.length
    const run = await w.bob.client.run.create({ task: "Hello", agentID: spec.id })
    for (let index = 0; index < 100 && w.scripted.requests.length === before; index++) await Bun.sleep(10)
    expect(JSON.stringify(w.scripted.requests.at(-1)!.messages)).toContain("Be brief.")
    expect(run.id).toBeDefined()

    const shown = JSON.stringify([
      detail,
      await w.admin.client.agent.versions(spec.id),
      await w.admin.client.agent.version(spec.id, 1),
      await w.admin.client.agent.draft(spec.id),
      await w.admin.client.agentTest.list(spec.id),
      await w.admin.client.promotion.get(submitted.id),
      await w.admin.client.approval.list({ state: "all" }),
      await w.app.memory.listShared(spec.id, Access.actor((await w.identity.user(w.admin.account.id))!)),
      await w.admin.client.run.list(),
      await w.admin.client.session.list(),
      await w.admin.client.audit.config(),
      await w.admin.client.artifact.list(),
      await w.admin.client.agent.releaseHistory(spec.id),
      await w.admin.client.agent.evidence(spec.id, 1),
      await w.admin.client.agent.scores(spec.id),
      // Searching for what only her conversations hold finds nothing.
      await w.admin.client.search.query({ q: "salary" }),
    ])
    for (const marker of MARKERS) expect(shown).not.toContain(marker)
    // Her conversations from before stay hers.
    for (const conversation of [chosen, unchosen]) {
      await expect(w.admin.client.session.get(conversation.sessionID)).rejects.toMatchObject({ status: 404 })
      await expect(w.admin.client.run.get(conversation.runID)).rejects.toMatchObject({ status: 404 })
      expect((await w.ada.client.run.get(conversation.runID)).id).toBe(conversation.runID)
    }
    expect(await w.memoryStore.list(Memory.sharedNamespace(spec.id))).toEqual([])
    await expect(w.admin.client.run.artifacts(unchosen.runID)).rejects.toMatchObject({ status: 404 })
    expect(file.id).toBeDefined()
    const inbox = await w.ada.client.inbox.list({ kind: "result" })
    expect(inbox.items.find((item) => item.request)?.request).toMatchObject({ state: "approved", kind: "promotion" })
  }, 30_000)

  test("answering asked changes keeps the request, and only what was confirmed is sent", async () => {
    const w = await world(await open())
    const spec = await w.make()
    const chat = await w.chat(spec.id, "Where is my order?")
    const request = w.request([{ sessionID: chat.sessionID }])
    const preview = await w.ada.client.promotion.preview(spec.id, request)
    const first = await w.ada.client.promotion.submit(spec.id, { ...request, digest: preview.digest })
    expect(first.candidate).toEqual(preview.candidate)
    expect(first.abilities).toEqual(preview.abilities)
    const changed = await w.builder.client.promotion.update(first.id, { expectedRevision: 1, prompt: "Be brief." })
    await w.admin.client.promotion.decide(first.id, {
      decision: "changes",
      expectedRevision: changed.revision,
      note: "Say who it is for.",
    })
    await expect(
      w.ada.client.promotion.submit(spec.id, { ...request, purpose: "Other.", digest: "stale" }),
    ).rejects.toMatchObject({ status: 409 })
    const again = await w.ada.client.promotion.submit(spec.id, request)
    expect(again).toMatchObject({ id: first.id, state: "pending", note: null })
    // The builder who edited it is still a contributor.
    expect(again.contributions.map((entry) => entry.userID)).toEqual([w.builder.account.id])
    const tested = await w.admin.client.promotion.test(first.id, { model: "scripted" })
    await expect(
      w.builder.client.promotion.decide(first.id, { decision: "approve", expectedRevision: tested.revision }),
    ).rejects.toThrow()
  }, 30_000)

  test("two approvers make one decision, a taken name must change, and a rejection changes nothing", async () => {
    const w = await world(await open())
    await w.admin.client.agent.create({
      name: "Orders",
      prompt: "Shared.",
      ownerID: w.admin.account.id,
      purpose: "Orders.",
    })
    const spec = await w.make("Orders")
    const chat = await w.chat(spec.id, "Where is my order?")

    const first = await w.ada.client.promotion.submit(spec.id, w.request([{ sessionID: chat.sessionID }], "Orders"))
    await expect(w.ada.client.promotion.submit(spec.id, w.request())).rejects.toMatchObject({ status: 400 })
    const rejected = await w.admin.client.promotion.decide(first.id, {
      decision: "reject",
      expectedRevision: first.revision,
      note: "Not yet.",
    })
    expect(rejected.state).toBe("rejected")
    await w.chat(spec.id, "Still works?")
    await expect(w.admin.client.agent.get(spec.id)).rejects.toMatchObject({ status: 404 })

    const withdrawn = await w.ada.client.promotion.submit(spec.id, w.request([], "Orders"))
    expect((await w.ada.client.promotion.withdraw(withdrawn.id)).state).toBe("withdrawn")

    const again = await w.ada.client.promotion.submit(spec.id, w.request([{ sessionID: chat.sessionID }], "Orders"))
    const tested = await w.admin.client.promotion.test(again.id, { model: "scripted" })
    await expect(
      w.admin.client.promotion.decide(again.id, { decision: "approve", expectedRevision: tested.revision }),
    ).rejects.toMatchObject({ status: 400 })
    const decide = (user: typeof w.admin) =>
      user.client.promotion.decide(again.id, {
        decision: "approve",
        expectedRevision: tested.revision,
        name: "Order desk",
      })
    const both = await Promise.allSettled([decide(w.admin), decide(w.builder)])
    expect(both.map((result) => result.status).toSorted()).toEqual(["fulfilled", "rejected"])
    expect((await w.admin.client.agent.get(spec.id)).spec.name).toBe("Order desk")
    expect(await w.admin.client.agent.versions(spec.id)).toHaveLength(1)
  }, 30_000)

  test("a request for a new agent makes nothing until approved, and never exceeds its tier", async () => {
    const w = await world(await open())
    const description = {
      name: "Invoice clerk",
      purpose: "Check invoices.",
      inScope: ["Match invoices to orders"],
      outOfScope: ["Paying"],
      systems: ["Billing"],
      limits: "No payments.",
      contactID: Id.User.parse(w.bob.account.id),
      measures: ["Time to check", "Error rate", "Invoices per week"],
    }
    await expect(w.ada.client.jobRequest.create({ ...description, measures: ["One"] })).rejects.toMatchObject({
      status: 400,
    })
    const before = (await w.admin.client.agent.list()).length
    const refused = await w.ada.client.jobRequest.create(description)
    await w.admin.client.approval.reject(refused.id, { note: "We have one." })
    expect(await w.admin.client.agent.list()).toHaveLength(before)
    const told = await w.ada.client.inbox.list({ kind: "result" })
    expect(told.items.find((item) => item.sourceID === refused.id)?.request).toMatchObject({
      state: "rejected",
      note: "We have one.",
    })
    expect(await w.bob.client.jobRequest.list()).toEqual([])

    const asked = await w.ada.client.jobRequest.create(description)
    expect(asked).toMatchObject({ state: "pending", agentID: null })
    await w.admin.client.approval.approve(asked.id, { riskTier: "read-only", builderID: w.builder.account.id })
    const made = await w.ada.client.jobRequest.get(asked.id)
    expect(made).toMatchObject({
      state: "approved",
      riskTier: "read-only",
      permissions: { read: "allow", write: "deny", destructive: "deny" },
    })
    const record = await w.admin.client.agent.record(made.agentID!)
    expect(record).toMatchObject({ riskTier: "read-only", liveTier: "read-only", ownerID: w.ada.account.id })
    expect((await w.admin.client.agent.get(made.agentID!)).spec.prompt).toContain("Match invoices to orders")
  }, 30_000)
})
