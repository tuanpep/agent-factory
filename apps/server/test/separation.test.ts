import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { Artifacts } from "@xone/builder/artifacts"
import { Config } from "@xone/agent/config"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { Client } from "@xone/contracts/client"
import { Registry } from "@xone/contracts/registry"
import { afterEach, expect, test } from "bun:test"

import { Server } from "../src/server"
import { adminSession, userSession, withCreateDefaults } from "./lib/client"
import { enableMcp } from "./lib/mcp"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0).reverse()) await stop()
})

/** A server in the mode a new install starts in, with two admins: `author` builds, `second` decides. */
async function setup(mode: "observe" | "enforce" = "enforce") {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-separation-"))
  cleanup.push(() => rm(directory, { recursive: true, force: true }))
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const application = await Server.compose(await Config.load({ directory }), {
    newInstallMode: mode,
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    toolboxes: ToolboxStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: false }),
    runs: Store.memory(),
    model: ScriptedModel.create(Array.from({ length: 30 }, () => ({ text: "Done." }))).model,
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => application.builder.close(),
    () => server.stop(true),
  )
  const url = server.url.origin
  const author = await adminSession(url, identity)
  const second = await userSession(url, identity, { email: "second@example.test", role: "admin" })
  const app = application.builder
  await enableMcp(app)
  const enforce = () => app.settings.update({ ...app.settings.get(), governance: { mode: "enforce" } })
  return { url, identity, app, author, second, enforce }
}

type Ctx = Awaited<ReturnType<typeof setup>>

const approveVersion = (ctx: Ctx, id: string, version: number) =>
  ctx.second.client.approval.approve(`${id}.${version}`, {})

/** Saves the draft with another prompt and publishes it, both as the author. */
async function publishNext(ctx: Ctx, id: string, prompt: string) {
  const draft = await ctx.author.client.agent.draft(id)
  await ctx.author.client.agent.saveDraft(id, { ...draft.spec, prompt, expectedRevision: draft.revision })
  return ctx.author.client.agent.publish(id)
}

const NOT_APPROVED = /has not been approved by a second person|No approved version/

async function refusals(ctx: Ctx, type: string) {
  return (await ctx.author.client.audit.config({ type: type as never })).items
}

test("an unapproved version is refused by latest, by number, by default, by key and through MCP", async () => {
  const ctx = await setup()
  const spec = await ctx.author.client.agent.create({ name: "orders", description: "Orders.", prompt: "Take orders." })
  const run = ctx.author.client.run
  for (const selector of [{ label: "latest" }, { version: 1 }, {}])
    await expect(run.create({ agentID: spec.id, task: "hi", ...selector })).rejects.toThrow(NOT_APPROVED)

  const key = await ctx.author.client.agentKey.create(spec.id, { name: "caller" })
  const keyed = Client.create({ baseUrl: ctx.url, token: key.key })
  for (const selector of [{}, { label: "latest" }, { version: 1 }])
    await expect(keyed.run.create({ task: "hi", ...selector })).rejects.toThrow(NOT_APPROVED)
  const called = await mcpCall(ctx, key.key, "ask_orders")
  expect(called.isError).toBe(true)
  // Nothing of the agent is live, so MCP does not even offer it.
  expect(called.content[0]!.text).toMatch(/Unknown tool|has not been approved|No approved version/)

  // Publishing moved nothing live, whatever automatic promotion says.
  expect(ctx.app.settings.get().registry.autoPromote).not.toBe(false)
  await expect(ctx.author.client.agent.promote(spec.id, "production", { version: 1 })).rejects.toMatchObject({
    status: 400,
  })

  // The maintainer may still test the draft.
  await finished(ctx, (await run.create({ agentID: spec.id, task: "hi", draft: true })).id)

  await approveVersion(ctx, spec.id, 1)
  expect((await run.create({ agentID: spec.id, task: "hi" })).status).toBeDefined()
  expect((await keyed.run.create({ task: "hi" })).status).toBeDefined()
  expect((await mcpCall(ctx, key.key, "ask_orders")).isError).toBeUndefined()
})

test("an old chat pinned to an unapproved version and a child agent are refused", async () => {
  const ctx = await setup("observe")
  const child = await ctx.author.client.agent.create({ name: "child", prompt: "Help.", mode: "subagent" })
  const parent = await ctx.author.client.agent.create({
    name: "parent",
    prompt: "Delegate.",
    subagents: [{ agent: child.id, label: "latest" }],
  })
  const solo = await ctx.author.client.agent.create({ name: "solo", description: "Solo.", prompt: "Help." })
  const session = await ctx.author.client.session.create({ agentID: solo.id, version: 1 })
  const first = await ctx.author.client.run.create({ sessionID: session.id, task: "hi" })
  await finished(ctx, first.id)
  const key = await ctx.author.client.agentKey.create(solo.id, { name: "caller" })
  expect((await mcpCall(ctx, key.key, "ask_solo")).isError).toBeUndefined()

  await ctx.enforce()
  // The version production still names was never approved, so MCP refuses it too.
  const called = await mcpCall(ctx, key.key, "ask_solo")
  expect(called.isError).toBe(true)
  expect(called.content[0]!.text).toMatch(NOT_APPROVED)
  await expect(ctx.author.client.run.create({ sessionID: session.id, task: "again" })).rejects.toThrow(NOT_APPROVED)

  // The parent's own version is approved; the version of the child it would call is not.
  await approveVersion(ctx, parent.id, 1)
  await expect(ctx.author.client.run.create({ agentID: parent.id, task: "hi" })).rejects.toThrow(NOT_APPROVED)
  await approveVersion(ctx, child.id, 1)
  expect((await ctx.author.client.run.create({ agentID: parent.id, task: "hi" })).status).toBeDefined()
})

test("rolling back to an approved version needs no new decision", async () => {
  const ctx = await setup()
  const spec = await ctx.author.client.agent.create({ name: "orders", prompt: "One." })
  await approveVersion(ctx, spec.id, 1)
  await publishNext(ctx, spec.id, "Two.")
  await approveVersion(ctx, spec.id, 2)
  expect((await ctx.author.client.agent.versions(spec.id)).length).toBe(2)
  await ctx.author.client.agent.promote(spec.id, "production", { version: 1 })
  const run = await ctx.author.client.run.create({ agentID: spec.id, task: "hi" })
  expect(run.parts?.find((part) => part.kind === "agent")?.version).toBe(1)

  await publishNext(ctx, spec.id, "Three.")
  await expect(ctx.author.client.agent.promote(spec.id, "production", { version: 3 })).rejects.toMatchObject({
    status: 400,
  })
})

test("neither the admin who wrote a version nor one who edited a draft may approve it", async () => {
  const ctx = await setup()
  const spec = await ctx.author.client.agent.create({ name: "orders", prompt: "One." })
  const edited = await ctx.second.client.agent.draft(spec.id)
  await ctx.second.client.agent.saveDraft(spec.id, {
    ...edited.spec,
    prompt: "Two.",
    expectedRevision: edited.revision,
  })
  await ctx.author.client.agent.publish(spec.id)

  for (const client of [ctx.author.client, ctx.second.client]) {
    const item = (await client.approval.list({})).find((entry) => entry.id === `${spec.id}.2`)
    expect(item?.blocked).toBe("contributor")
    await expect(client.approval.approve(`${spec.id}.2`, {})).rejects.toMatchObject({ status: 403 })
  }
  expect(await refusals(ctx, "config.agent.approval_refused")).toHaveLength(2)

  const third = await userSession(ctx.url, ctx.identity, { email: "third@example.test", role: "admin" })
  await third.client.approval.approve(`${spec.id}.2`, {})
  const [approved] = await refusals(ctx, "config.agent.approved")
  expect(approved).toMatchObject({ actor: third.account.id, target: spec.id, version: 2 })
  expect(approved!.contributors?.toSorted()).toEqual([ctx.author.account.id, ctx.second.account.id].toSorted())
})

test("all four review routes refuse the author and a draft editor, and record it", async () => {
  const ctx = await setup()
  const mine = ctx.author.client
  const theirs = ctx.second.client

  // Agent change request, on a version the author also wrote.
  const spec = await mine.agent.create({ name: "orders", prompt: "One." })
  await approveVersion(ctx, spec.id, 1)
  const agentChange = await mine.agent.openChange(spec.id, { baseVersion: 1 })
  const agentEdit = await mine.agent.updateChange(spec.id, agentChange.id, {
    ...agentChange.spec,
    prompt: "Two.",
    expectedRevision: 1,
  })
  await mine.agent.submitChange(spec.id, agentChange.id, { expectedRevision: agentEdit.revision })
  await expect(
    mine.agent.approveChange(spec.id, agentChange.id, { expectedRevision: agentEdit.revision }),
  ).rejects.toMatchObject({ status: 403 })

  // Library change request.
  const prompt = await mine.registry.create(
    Registry.Input.parse({ kind: "prompt", name: "voice", description: "Voice", spec: { body: "One." } }),
  )
  await mine.registry.publish(prompt.id, {})
  const libraryChange = await mine.registry.openChange(prompt.id, { baseVersion: 1 })
  const libraryEdit = await mine.registry.updateChange(prompt.id, libraryChange.id, {
    kind: "prompt",
    name: "voice",
    category: "common",
    description: "Voice",
    spec: { body: "Two." },
    expectedRevision: 1,
  })
  await mine.registry.submitChange(prompt.id, libraryChange.id, { expectedRevision: libraryEdit.revision })
  await expect(
    mine.registry.approveChange(prompt.id, libraryChange.id, { expectedRevision: libraryEdit.revision }),
  ).rejects.toMatchObject({ status: 403 })

  // Toolbox draft review: the author created it, the second admin edited a draft and neither may decide.
  const toolbox = await mine.toolbox.create({
    name: "clock",
    description: "Clock.",
    prefix: "clock",
    sources: [{ type: "native", tools: ["get_current_time"] }],
  })
  await expect(mine.toolbox.publish(toolbox.id, {})).rejects.toMatchObject({ status: 400 })
  const updated = await theirs.toolbox.update(toolbox.id, {
    name: "clock",
    description: "The clock.",
    prefix: "clock",
    sources: [{ type: "native", tools: ["get_current_time"] }],
    expectedDraftVersion: toolbox.draftVersion,
  })
  const review = await mine.toolbox.submit(toolbox.id, { expectedDraftVersion: updated.draftVersion })
  for (const client of [mine, theirs])
    await expect(
      client.toolbox.approve(toolbox.id, review.id, { expectedDraftVersion: updated.draftVersion }),
    ).rejects.toMatchObject({ status: 403 })
  const third = await userSession(ctx.url, ctx.identity, { email: "third@example.test", role: "admin" })
  await third.client.toolbox.approve(toolbox.id, review.id, { expectedDraftVersion: updated.draftVersion })

  // Toolbox change request.
  const published = (await mine.toolbox.get(toolbox.id)).publishedVersion!
  const toolboxChange = await mine.toolbox.openChange(toolbox.id, { baseVersion: published })
  const toolboxEdit = await mine.toolbox.updateChange(toolbox.id, toolboxChange.id, {
    name: "clock",
    description: "A clock.",
    prefix: "clock",
    sources: [{ type: "native", tools: ["get_current_time"] }],
    expectedRevision: 1,
  })
  await mine.toolbox.submitChange(toolbox.id, toolboxChange.id, { expectedRevision: toolboxEdit.revision })
  await expect(
    mine.toolbox.approveChange(toolbox.id, toolboxChange.id, { expectedRevision: toolboxEdit.revision }),
  ).rejects.toMatchObject({ status: 403 })
  await theirs.toolbox.approveChange(toolbox.id, toolboxChange.id, { expectedRevision: toolboxEdit.revision })

  expect(await refusals(ctx, "config.agent.approval_refused")).toHaveLength(1)
  expect(await refusals(ctx, "config.library.approval_refused")).toHaveLength(1)
  expect(await refusals(ctx, "config.toolbox.approval_refused")).toHaveLength(3)
  expect((await refusals(ctx, "config.toolbox.approved")).map((entry) => entry.actor).toSorted()).toEqual(
    [third.account.id, ctx.second.account.id].toSorted(),
  )

  // A second person releases the agent change, and it goes live.
  await theirs.agent.approveChange(spec.id, agentChange.id, { expectedRevision: agentEdit.revision })
  const run = await mine.run.create({ agentID: spec.id, task: "hi" })
  expect(run.parts?.find((part) => part.kind === "agent")?.version).toBe(2)

  // Going back to an approved toolbox build is still one step.
  const builds = (await mine.toolbox.versions(toolbox.id)).filter((entry) => entry.status === "published")
  const detail = await mine.toolbox.rollback(toolbox.id, { version: builds[0]!.version })
  expect(detail.publishedVersion).toBeGreaterThan(builds.at(-1)!.version)
})

test("observe lists everything enforcing would stop, and an admin confirms what was live", async () => {
  const ctx = await setup("observe")
  const spec = await ctx.author.client.agent.create({ name: "orders", prompt: "One." })
  const toolbox = await ctx.author.client.toolbox.create({
    name: "clock",
    description: "Clock.",
    prefix: "clock",
    sources: [{ type: "native", tools: ["get_current_time"] }],
  })
  await ctx.author.client.toolbox.publish(toolbox.id, {})

  // Observing stops nothing.
  expect((await ctx.author.client.run.create({ agentID: spec.id, task: "hi" })).status).toBeDefined()
  const report = await ctx.author.client.agent.releaseObserve()
  expect(report).toMatchObject({ mode: "observe", approvers: 2 })
  expect(report.items.find((item) => item.id === spec.id)).toMatchObject({
    version: 1,
    reason: "unapproved",
    labels: ["latest", "production"],
    contributors: [ctx.author.account.id],
    eligibleApprovers: 1,
  })
  expect(report.items.find((item) => item.id === toolbox.id)).toMatchObject({
    reason: "unapproved",
    labels: ["published"],
  })

  await approveVersion(ctx, spec.id, 1)
  await ctx.second.client.approval.approve(
    `${toolbox.id}.${(await ctx.author.client.toolbox.get(toolbox.id)).publishedVersion}`,
    {},
  )
  expect((await ctx.author.client.agent.releaseObserve()).items).toEqual([])
  await ctx.enforce()
  expect((await ctx.author.client.run.create({ agentID: spec.id, task: "hi" })).status).toBeDefined()
})

test("with one approver nothing is released, and the draft is all that runs", async () => {
  const ctx = await setup()
  await ctx.identity.updateUser({ ...ctx.second.account, role: "contributor" })
  const raw = withCreateDefaults(ctx.author.client, ctx.author.account.id)
  const spec = await raw.agent.create({ name: "orders", prompt: "One." })
  await expect(raw.approval.approve(`${spec.id}.1`, {})).rejects.toMatchObject({ status: 403 })
  expect((await raw.agent.releaseObserve()).items.find((item) => item.id === spec.id)?.eligibleApprovers).toBe(0)
  await expect(raw.run.create({ agentID: spec.id, task: "hi" })).rejects.toThrow(NOT_APPROVED)
})

async function finished(ctx: Ctx, runID: string) {
  while ((await ctx.author.client.run.get(runID)).status === "running") await Bun.sleep(10)
}

/** One tool call over MCP with a fresh session. */
async function mcpCall(ctx: Ctx, token: string, name: string) {
  const headers = {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  }
  const post = (body: object, session?: string) =>
    fetch(`${ctx.url}/api/mcp`, {
      method: "POST",
      headers: { ...headers, ...(session ? { "mcp-session-id": session } : {}) },
      body: JSON.stringify({ jsonrpc: "2.0", ...body }),
    })
  const initialized = await post({
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
  })
  const session = initialized.headers.get("mcp-session-id")!
  await initialized.text()
  await (await post({ method: "notifications/initialized" }, session)).text()
  const response = await post({ id: 2, method: "tools/call", params: { name, arguments: { task: "hi" } } }, session)
  const text = await response.text()
  const messages = response.headers.get("content-type")?.includes("text/event-stream")
    ? text
        .split("\n")
        .filter((line) => line.startsWith("data: "))
        .map((line) => JSON.parse(line.slice(6)))
    : [JSON.parse(text)]
  return messages.at(-1).result as { isError?: boolean; content: { text?: string }[] }
}
