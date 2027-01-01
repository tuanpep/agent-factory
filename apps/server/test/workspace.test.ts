import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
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
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { Client } from "@xone/contracts/client"

import { Toolbox } from "@xone/contracts/toolbox"
import { Trigger } from "@xone/contracts/trigger"

import { Server } from "../src/server"
import { ADMIN, adminSession, tokenFor, userSession, withCreateDefaults } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

async function setup(script: ScriptedModel.Reply[] = []) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-workspace-server-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: true })
  const identity = IdentityStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    toolboxes: ToolboxStore.memory(),
    secretStore: SecretStore.memory(),
    secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 7).toString("base64") } },
    publicUrl: "https://chat.example.test",
    identity,
    files,
    artifacts,
    env: {},
    runs: Store.memory(),
    model: ScriptedModel.create(script).model,
  })
  const app = application.builder
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => app.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  return { app, identity, artifacts, url: server.url.origin }
}

test("a migrated install lists the default workspace and refuses a second one while isolation is off", async () => {
  const ctx = await setup()
  const admin = await adminSession(ctx.url, ctx.identity)
  const me = await admin.client.auth.me()
  expect(me.installRole).toBe("admin")
  expect(me.workspacesEnforced).toBe(false)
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
    body: JSON.stringify({ name: "invoices", ownerID: outsider.account.id, purpose: "Test agent." }),
  })
  expect(created.status).toBe(201)
  // A builder's publish is not live until someone else approves it, so only its maintainers find it.
  expect(await outsider.client.agent.list({ workspaceID: finance.id })).toEqual([])
  expect(
    (await outsider.client.agent.list({ workspaceID: finance.id, maintained: "true" })).map((item) => item.name),
  ).toEqual(["invoices"])
  expect(
    (await admin.client.agent.list({ workspaceID: finance.id, maintained: "true" })).map((item) => item.name),
  ).toEqual(["invoices"])
  expect((await admin.client.agent.specs({ workspaceID: finance.id })).map((item) => item.spec.name)).toEqual([
    "invoices",
  ])
  expect((await admin.client.agent.specs()).map((item) => item.spec.name).toSorted()).toEqual(["invoices", "ledger"])
  await admin.client.workspace.setMembers(support.id, {
    members: [
      { userID: admin.account.id, role: "admin" },
      { userID: outsider.account.id, role: "viewer" },
    ],
  })
  await expect(outsider.client.agent.list()).rejects.toMatchObject({ status: 403 })
})

async function isolated(script: ScriptedModel.Reply[] = []) {
  const ctx = await setup(script)
  const admin = await adminSession(ctx.url, ctx.identity)
  const settings = await admin.client.settings.get()
  await admin.client.settings.update({ ...settings, workspaces: { enforce: true } })
  const finance = await admin.client.workspace.create({ name: "Finance", slug: "finance" })
  const member = await userSession(ctx.url, ctx.identity, { email: "member@example.test", role: "contributor" })
  await admin.client.workspace.invite(finance.id, { email: member.account.email, name: "Member", role: "builder" })
  const scoped = (token: string, workspaceID: string, ownerID: string) =>
    withCreateDefaults(
      Client.create({
        baseUrl: ctx.url,
        token,
        fetch: Object.assign((input: RequestInfo | URL, init?: RequestInit) => {
          const url = new URL(input instanceof Request ? input.url : String(input))
          url.searchParams.set("workspaceID", workspaceID)
          return fetch(url, init)
        }, fetch),
      }),
      ownerID,
    )
  /** Gives the member this role in Finance, or removes them. */
  const role = (next?: "viewer" | "builder" | "operator" | "admin") =>
    admin.client.workspace.setMembers(finance.id, {
      members: [
        { userID: admin.account.id, role: "admin" },
        ...(next ? [{ userID: member.account.id, role: next }] : []),
      ],
    })
  const call = (token: string, method: string, route: string, body?: unknown) =>
    fetch(`${ctx.url}${route}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const finished = async (client: typeof admin.client, agentID: string, task = "hello") => {
    const run = await client.run.create({ agentID, task })
    await client.run.agUi(run.id, { onEvent: () => undefined })
    return client.run.get(run.id)
  }
  return {
    ...ctx,
    admin,
    finance,
    member,
    inFinance: scoped(admin.token, finance.id, admin.account.id),
    role,
    call,
    finished,
  }
}

test("tool catalog, registry categories and search follow the selected workspace", async () => {
  const { admin, member, inFinance, finance } = await isolated()
  expect((await admin.client.auth.me()).workspacesEnforced).toBe(true)
  const publish = async (
    client: typeof admin.client,
    name: string,
    category: string,
    tool: "get_current_time" | "read_file",
  ) => {
    const created = await client.toolbox.create({
      name,
      category,
      prefix: name,
      sources: [{ type: "native", tools: [tool] }],
    })
    return client.toolbox.publish(created.id, {})
  }
  const outside = await publish(admin.client, "outside", "shared", "get_current_time")
  const inside = await publish(inFinance, "inside", "money", "read_file")
  const hiddenItem = await admin.client.registry.create({
    kind: "prompt",
    name: "outside-voice",
    category: "shared",
    spec: { body: "One." },
  })
  await inFinance.registry.create({ kind: "prompt", name: "inside-voice", category: "money", spec: { body: "Two." } })

  for (const client of [inFinance, member.client]) {
    expect((await client.catalog.tools()).map((tool) => tool.source.toolboxID)).toEqual([inside.id])
    expect(await client.catalog.categories()).toEqual([{ name: "money", count: 1 }])
    expect((await client.registry.categories()).map((category) => category.name)).toEqual(["money"])
  }
  expect(await admin.client.catalog.tools()).toHaveLength(2)
  expect((await admin.client.catalog.tools({ workspaceID: finance.id })).map((t) => t.source.toolboxID)).toEqual([
    inside.id,
  ])

  await expect(member.client.registry.usage(hiddenItem.id)).rejects.toMatchObject({ status: 404 })
  await expect(member.client.toolbox.versions(outside.id)).rejects.toMatchObject({ status: 404 })

  const ledger = await admin.client.agent.create({ name: "ledger" })
  const invoices = await inFinance.agent.create({ name: "invoices" })
  await admin.client.session.create({ agentID: ledger.id })
  const kept = await inFinance.session.create({ agentID: invoices.id })
  expect((await inFinance.search.query({})).conversations.map((session) => session.id)).toEqual([kept.id])
  await expect(member.client.session.create({ agentID: ledger.id })).rejects.toMatchObject({ status: 400 })
  await expect(member.client.session.create({})).rejects.toMatchObject({ status: 400 })

  await admin.client.marketplace.add("github")
  await expect(inFinance.marketplace.add("github")).rejects.toMatchObject({ status: 400 })
  await expect(member.client.marketplace.add("github")).rejects.toMatchObject({ status: 400 })
})

test("a member removed from their only workspace stays removed", async () => {
  const { admin, finance, member, app } = await isolated()
  await admin.client.agent.create({ name: "ledger" })
  await admin.client.workspace.setMembers(finance.id, { members: [{ userID: admin.account.id, role: "admin" }] })
  expect((await member.client.auth.me()).workspaces).toEqual([])
  expect(await member.client.workspace.list()).toEqual([])
  expect(await member.client.agent.list()).toEqual([])
  expect(await app.workspaces.store.removedUsers()).toEqual([member.account.id])
})

test("viewers cannot create toolboxes in an isolated workspace", async () => {
  const { admin, finance, member } = await isolated()
  await admin.client.workspace.setMembers(finance.id, { members: [{ userID: member.account.id, role: "viewer" }] })
  await expect(
    member.client.toolbox.create({
      name: "nope",
      prefix: "nope",
      sources: [{ type: "native", tools: ["get_current_time"] }],
    }),
  ).rejects.toMatchObject({ status: 403 })
  expect(await admin.client.toolbox.list()).toEqual([])
})

const replies = (count: number) => Array.from({ length: count }, () => ({ text: "Private answer." }))

test("workspace delegation keeps the admin rules for callers it does not cover", async () => {
  const off = await setup()
  const founder = await adminSession(off.url, off.identity)
  const agent = await founder.client.agent.create({ name: "assistant" })
  const narrow = Client.create({
    baseUrl: off.url,
    token: await tokenFor(off.url, ADMIN.email, ADMIN.password, ["read", "write"]),
  })
  await expect(narrow.agent.create({ name: "other" })).rejects.toMatchObject({ status: 403 })
  await expect(narrow.trigger.list(agent.id)).rejects.toMatchObject({ status: 403 })
  await expect(narrow.channel.senders("chn_missing")).rejects.toMatchObject({ status: 403 })

  const { url, inFinance, member, role } = await isolated()
  const limited = Client.create({
    baseUrl: url,
    token: await tokenFor(url, ADMIN.email, ADMIN.password, ["read", "write"]),
  })
  const inside = await inFinance.agent.create({ name: "inside" })
  await expect(limited.trigger.list(inside.id)).rejects.toMatchObject({ status: 403 })
  expect((await member.client.agent.create({ name: "mine" })).name).toBe("mine")
  expect(
    (await member.client.registry.create({ kind: "prompt", name: "voice", spec: { body: "Be brief." } })).name,
  ).toBe("voice")
  const guard = await member.client.registry.create({
    kind: "guardrail",
    name: "cards",
    spec: { type: "pii", types: ["card"], stages: ["output"], action: "redact" },
  })
  const http = {
    kind: "guardrail" as const,
    name: "outbound",
    spec: {
      type: "http" as const,
      url: "https://guard.example.test/check",
      credential: { secret: "ADMIN_KEY" },
      verdict: { pointer: "/blocked", block: [true] },
      stages: ["output" as const],
    },
  }
  await expect(member.client.registry.create(http)).rejects.toMatchObject({ status: 403 })
  await expect(
    member.client.registry.update(guard.id, { ...http, name: "cards", revision: guard.revision }),
  ).rejects.toMatchObject({
    status: 403,
  })
  expect((await inFinance.registry.create(http)).name).toBe("outbound")
  await role("viewer")
  await expect(member.client.agent.create({ name: "theirs" })).rejects.toMatchObject({ status: 403 })
})

test("a workspace builder finds and reopens their own agents without the admin list", async () => {
  const { admin, member, inFinance, role } = await isolated()
  await expect(member.client.agent.specs()).rejects.toMatchObject({ status: 403 })
  const names = async () => (await member.client.agent.list({ maintained: "true" })).map((item) => item.name)

  const draft = await member.client.agent.createDraft({ name: "sketch", prompt: "One." })
  const imported = await member.client.agent.import({ manifest: { apiVersion: "xone.dev/agent/v1", name: "copied" } })
  expect((await names()).toSorted()).toEqual(["copied", "sketch"])
  expect((await member.client.agent.draft(draft.id)).spec.prompt).toBe("One.")
  expect((await member.client.agent.get(imported.spec.id)).maintainers?.map((item) => item.id)).toEqual([
    member.account.id,
  ])
  await member.client.agent.publish(draft.id)
  expect((await names()).toSorted()).toEqual(["copied", "sketch"])

  const settings = await admin.client.settings.get()
  await admin.client.settings.update({ ...settings, registry: { ...settings.registry, autoPromote: false } })
  const held = await member.client.agent.create({ name: "held" })
  await inFinance.agent.create({ name: "someone-elses" })
  expect((await member.client.agent.list()).map((item) => item.name)).not.toContain("held")
  expect(await names()).toContain("held")
  expect(await names()).not.toContain("someone-elses")
  await role("viewer")
  expect(await names()).toContain("held")
  expect((await member.client.agent.get(held.id)).spec.name).toBe("held")
  await role()
  expect(await names()).toEqual([])
})

test("agent drafts, change requests and imports refuse resources of another workspace", async () => {
  const { admin, member, inFinance, call } = await isolated()
  const prompt = await admin.client.registry.create({
    kind: "prompt",
    name: "outside-voice",
    spec: { body: "Outside." },
  })
  const guardrail = await admin.client.registry.create({
    kind: "guardrail",
    name: "cards",
    spec: { type: "pii", types: ["card"], stages: ["output"], action: "redact" },
  })
  const outside = await admin.client.agent.create({ name: "outside" })
  await admin.client.agent.maintainers(outside.id, { maintainers: [member.account.id] })
  await admin.client.registry.maintainers(prompt.id, { maintainers: [member.account.id] })
  const agent = await member.client.agent.create({ name: "inside", prompt: "One." })

  await expect(member.client.agent.create({ name: "guarded", guardrails: [guardrail.id] })).rejects.toMatchObject({
    status: 400,
  })
  await expect(member.client.agent.saveDraft(agent.id, { ...agent, prompts: [prompt.id] })).rejects.toMatchObject({
    status: 400,
  })
  await expect(member.client.agent.saveDraft(agent.id, { ...agent, subagents: [outside.id] })).rejects.toMatchObject({
    status: 400,
  })
  const change = await member.client.agent.openChange(agent.id, { baseVersion: 1 })
  await expect(
    member.client.agent.updateChange(agent.id, change.id, {
      ...agent,
      prompts: [prompt.id],
      expectedRevision: 1,
    }),
  ).rejects.toMatchObject({ status: 400 })
  expect((await member.client.agent.get(agent.id)).spec.prompts).toEqual([])

  const manifest = { apiVersion: "xone.dev/agent/v1" as const, name: "outside" }
  const item = { kind: "prompt" as const, manifest: { name: "outside-voice", description: "d", body: "Two." } }
  await expect(member.client.agent.import({ manifest, agentID: outside.id })).rejects.toMatchObject({ status: 404 })
  await expect(member.client.agent.import({ manifest })).rejects.toMatchObject({ status: 400 })
  await expect(inFinance.agent.import({ manifest })).rejects.toMatchObject({ status: 400 })
  await expect(
    member.client.agent.import({
      manifest: { ...manifest, name: "copied", prompts: [{ prompt: "outside-voice", version: 1 }] },
    }),
  ).rejects.toMatchObject({ status: 400 })
  await expect(member.client.registry.import({ ...item, itemID: prompt.id })).rejects.toMatchObject({ status: 404 })
  await expect(member.client.registry.import(item)).rejects.toMatchObject({ status: 400 })
  // An install admin who names no workspace still updates an existing agent wherever it lives.
  expect((await admin.client.agent.import({ manifest: { ...manifest, name: "inside" } })).spec.id).toBe(agent.id)

  expect((await call(member.token, "POST", "/api/toolboxes/import", { manifest: {}, toolboxID: "tbx_1" })).status).toBe(
    404,
  )
})

test("run and session pages hold only the workspace's records, and operators see no run content", async () => {
  const { admin, member, inFinance, role, finished } = await isolated(replies(4))
  const inside = await inFinance.agent.create({ name: "inside" })
  const outside = await admin.client.agent.create({ name: "outside" })
  const first = await finished(admin.client, inside.id)
  const session = await admin.client.session.create({ agentID: inside.id })
  await finished(admin.client, outside.id)
  await admin.client.session.create({ agentID: outside.id })

  const page = await inFinance.run.list({ limit: 1 })
  expect(page.items.map((run) => run.id)).toEqual([first.id])
  expect(page.nextCursor).toBeNull()
  const sessions = await inFinance.session.list({ limit: 1 })
  expect(sessions.items.map((item) => item.id)).toEqual([session.id])
  expect(sessions).toMatchObject({ total: 1, counts: { active: 1, archived: 0 } })
  expect((await inFinance.search.query({ limit: 1 })).conversations.map((item) => item.id)).toEqual([session.id])

  await role("operator")
  const [audited] = (await member.client.run.list()).items
  expect(first.answer).toBe("Private answer.")
  expect(audited).toMatchObject({ id: first.id, status: "completed", task: "", answer: null })
  expect(audited?.snapshot).toBeUndefined()
  expect(audited?.parts).toBeUndefined()
  expect(JSON.stringify(audited)).not.toContain("Private")
})

test("the AG-UI stream refuses whoever the native event stream refuses", async () => {
  const { url, identity, admin, member, inFinance, finance, role, call, finished } = await isolated(replies(1))
  const inside = await inFinance.agent.create({ name: "inside" })
  const run = await finished(member.client, inside.id)
  const both = async (token: string, expected: number) => {
    for (const stream of ["events", "ag-ui"]) {
      const response = await call(token, "GET", `/api/runs/${run.id}/${stream}`)
      await response.body?.cancel()
      expect(response.status, stream).toBe(expected)
    }
  }
  await both(member.token, 200)
  await both(admin.token, 200)
  await both("xone_pat_unknown", 401)
  const outsider = await userSession(url, identity, { email: "outsider@example.test" })
  await both(outsider.token, 404)
  await admin.client.workspace.invite(finance.id, { email: outsider.account.email, name: "Operator", role: "operator" })
  await both(outsider.token, 404)
  await role()
  await both(member.token, 404)
  await expect(member.client.run.cancel(run.id)).rejects.toMatchObject({ status: 404 })
})

test("files, approvals and memory of a workspace go away with membership", async () => {
  const { admin, member, inFinance, app, artifacts, role, call } = await isolated([
    { text: "Writing.", calls: [{ name: "write_file", arguments: { filename: "note.txt", content: "hi" } }] },
  ])
  const created = await inFinance.toolbox.create({
    name: "core",
    prefix: "core",
    sources: [{ type: "native", tools: ["write_file"] }],
  })
  const box = await admin.client.toolbox.publish(created.id, {})
  const inside = await inFinance.agent.create({
    name: "inside",
    tools: [{ toolbox: box.id, version: box.publishedVersion! }],
  })
  const run = await member.client.run.create({ agentID: inside.id, task: "write" })
  await member.client.run.agUi(run.id, { onEvent: () => undefined })
  const [wait] = await member.client.wait.list()
  expect(wait?.runID).toBe(run.id)
  await artifacts.write({ filename: "a.txt", content: "a" }, { runID: run.id, step: 1, callID: "call" })
  const files = await member.client.artifact.list()
  expect(files.total).toBe(1)
  const file = files.items[0]!.id
  const home = (await admin.client.auth.me()).workspaces.find((item) => item.slug === "default")!.id
  expect((await admin.client.artifact.list({ workspaceID: home })).total).toBe(0)
  expect(await (await call(admin.token, "GET", `/api/waits?workspaceID=${home}`)).json()).toEqual([])
  await app.engine.store.saveRule({
    id: "rule_1",
    agentID: inside.id,
    userID: member.account.id,
    tool: "write_file",
    pattern: "*",
    action: "allow",
    createdAt: new Date().toISOString(),
  })
  const own = `user:${member.account.id}`
  const general = await app.memoryStore.save(own, "Likes tea")
  const kept = await app.memoryStore.save(`${own}/agent:${inside.id}`, "Invoices close on Friday")
  expect(await member.client.permission.rules()).toHaveLength(1)
  expect(await member.client.memory.list()).toHaveLength(2)
  const base = await member.client.knowledge.create({ name: "books" })

  await role()
  expect(await member.client.artifact.list()).toMatchObject({ items: [], total: 0 })
  await expect(member.client.artifact.link(file)).rejects.toMatchObject({ status: 404 })
  expect(await member.client.wait.list()).toEqual([])
  expect(await member.client.permission.list()).toEqual([])
  await expect(member.client.wait.get(wait!.id)).rejects.toMatchObject({ status: 404 })
  await expect(member.client.wait.reply(wait!.id, { action: wait!.actions[0]! })).rejects.toMatchObject({
    status: 404,
  })
  await expect(member.client.permission.reply(wait!.id, "once")).rejects.toMatchObject({ status: 404 })
  expect(await member.client.permission.rules()).toEqual([])
  await expect(member.client.permission.forget("rule_1")).rejects.toMatchObject({ status: 404 })
  expect((await member.client.memory.list()).map((memory) => memory.id)).toEqual([general.id])
  expect((await member.client.memory.export()).memories.map(({ memory }) => memory.id)).toEqual([general.id])
  await expect(member.client.memory.versions(kept.id)).rejects.toMatchObject({ status: 404 })
  await expect(
    member.client.memory.update(kept.id, { text: "Changed", expectedRevision: kept.revision }),
  ).rejects.toMatchObject({ status: 404 })
  await expect(member.client.memory.remove(kept.id)).rejects.toMatchObject({ status: 404 })
  await expect(member.client.memory.discard(kept.id)).rejects.toMatchObject({ status: 404 })
  await admin.client.run.cancel(run.id)

  // Output stays in the workspace it was made in, even for an install admin.
  const elsewhere = await admin.client.knowledge.create({ name: "elsewhere" })
  await expect(admin.client.knowledge.promote(elsewhere.id, { artifactID: file })).rejects.toMatchObject({
    status: 404,
  })
  expect((await admin.client.knowledge.promote(base.id, { artifactID: file })).name).toBe("a.txt")
})

test("knowledge search and preview stay inside the workspace", async () => {
  const { admin, member, inFinance, app } = await isolated()
  const seed = async (client: typeof admin.client, name: string) => {
    const base = await client.knowledge.create({ name, visibility: "org" })
    await client.knowledge.upload(base.id, new Blob(["Payroll closes monthly."], { type: "text/plain" }), "p.txt")
    return base
  }
  const outside = await seed(admin.client, "outside")
  const inside = await seed(inFinance, "inside")
  await app.knowledge.settled()
  for (const client of [member.client, inFinance]) {
    expect((await client.knowledge.search({ q: "payroll" })).map((hit) => hit.knowledgeBaseID)).toEqual([inside.id])
    const preview = await client.knowledge.preview({ q: "payroll" })
    expect(preview.sources.map((source) => source.knowledgeBaseID)).toEqual([inside.id])
  }
  const named = await member.client.knowledge.preview({ q: "payroll", knowledgeBaseIDs: [outside.id] })
  expect(named).toEqual({ hits: [], sources: [{ knowledgeBaseID: outside.id, status: "unavailable" }] })
  expect(await admin.client.knowledge.search({ q: "payroll" })).toHaveLength(2)
})

test("pinned agents are limited to their workspace", async () => {
  const { admin, member, inFinance } = await isolated()
  const outside = await admin.client.agent.create({ name: "outside" })
  const inside = await inFinance.agent.create({ name: "inside" })
  const enforce = async (on: boolean) =>
    admin.client.settings.update({ ...(await admin.client.settings.get()), workspaces: { enforce: on } })
  await enforce(false)
  const { revision } = await admin.client.settings.preferences()
  await admin.client.settings.updatePreferences({ pinnedAgentIDs: [outside.id, inside.id], revision })
  await enforce(true)
  expect((await member.client.settings.preferences()).pinnedAgentIDs).toEqual([inside.id])
  const saved = await member.client.settings.updatePreferences({
    pinnedAgentIDs: [outside.id, inside.id],
    revision: 0,
  })
  expect(saved.pinnedAgentIDs).toEqual([inside.id])
})

function securedToolbox(name: string): Toolbox.Input {
  return Toolbox.Input.parse({
    name,
    prefix: name,
    auth: [{ id: "api_auth", type: "bearer", hosts: ["api.example.test"], scheme: "https" }],
    sources: [
      {
        type: "api",
        id: "api",
        name: "API",
        baseUrl: "https://api.example.test",
        credentials: [],
        allowHosts: ["api.example.test"],
        limits: { rateLimitPerMinute: 0, timeoutMs: 5000 },
        operations: [
          {
            name: "get_order",
            description: "Look up orders.",
            method: "GET",
            path: "/orders",
            parameters: { type: "object", additionalProperties: false, properties: {} },
            fixed: { query: {} },
            response: { select: ["id"], maxBytes: 2000 },
            risk: "read",
          },
        ],
      },
    ],
  })
}

test("connections follow their toolbox's workspace, and only shared ones use workspace secrets", async () => {
  const { admin, member, inFinance, finance, app, role, call } = await isolated()
  const outside = await admin.client.toolbox.create(securedToolbox("outside"))
  const inside = await inFinance.toolbox.create(securedToolbox("inside"))
  await app.secrets.put(member.account.id, "MINE", "member-secret-value")
  const foreign = { toolboxID: outside.id, authSchemeID: "api_auth", scope: "personal" as const, secret: "MINE" }
  const refused = await call(member.token, "POST", "/api/connections", foreign)
  expect(refused.status).toBe(400)
  expect(await refused.text()).toContain("Unknown toolbox")
  const oauth = await call(member.token, "POST", "/api/connections/oauth/start", {
    toolboxID: outside.id,
    authSchemeID: "api_auth",
  })
  expect(await oauth.text()).toContain("Unknown toolbox")

  await admin.client.workspace.putSecret(finance.id, "VAULT", { value: "workspace-secret-value" })
  const own = { ...foreign, toolboxID: inside.id }
  const connect = async (method: string, route: string, body?: unknown) =>
    call(member.token, method, `/api/connections${route}`, body)
  expect((await connect("POST", "", { ...own, secret: "VAULT" })).status).toBe(400)
  await role("admin")
  const shared = (await (await connect("POST", "", { ...own, scope: "shared", secret: "VAULT" })).json()) as {
    id: string
  }
  expect((await connect("PATCH", `/${shared.id}`, { secret: "VAULT" })).status).toBe(200)
  const personal = (await (await connect("POST", "", own)).json()) as { id: string }
  expect((await connect("PATCH", `/${personal.id}`, { secret: "VAULT" })).status).toBe(400)

  await role()
  expect((await connect("GET", `/${personal.id}`)).status).toBe(404)
  expect((await connect("PATCH", `/${personal.id}`, { disabled: true })).status).toBe(404)
  expect((await connect("DELETE", `/${personal.id}`)).status).toBe(404)
})

test("triggers and channels need authority in the workspace and stop when their user leaves it", async () => {
  const { url, identity, admin, member, inFinance, finance, role, call } = await isolated(replies(2))
  const inside = await inFinance.agent.create({ name: "inside" })
  const outsider = await userSession(url, identity, { email: "outsider@example.test" })
  const channel = await admin.client.channel.create({
    name: "Desk",
    agentID: inside.id,
    workspaceID: "W1",
    outboundURL: "https://desk.example.test/hook",
    inboundSecret: "inbound-signing-key-used-by-tests-only-0000",
    outboundSecret: "outbound-signing-key-used-by-tests-only-000",
  })
  await admin.client.channel.addSender(channel.id, { senderID: "U1", userID: member.account.id })
  await expect(
    admin.client.channel.addSender(channel.id, { senderID: "U2", userID: outsider.account.id }),
  ).rejects.toMatchObject({ status: 400 })
  await expect(outsider.client.channel.senders(channel.id)).rejects.toMatchObject({ status: 403 })
  await expect(member.client.channel.senders(channel.id)).rejects.toMatchObject({ status: 403 })
  await role("admin")
  expect(await member.client.channel.senders(channel.id)).toHaveLength(1)

  const helper = await userSession(url, identity, { email: "helper@example.test" })
  await helper.client.runAs.grant({ granteeID: member.account.id })
  const input = { kind: "webhook" as const, taskTemplate: "Handle it", runAs: helper.account.id }
  await expect(member.client.trigger.create(inside.id, input)).rejects.toMatchObject({ status: 403 })
  const { trigger, secret } = await member.client.trigger.create(inside.id, { ...input, runAs: member.account.id })
  await expect(member.client.trigger.update(inside.id, trigger.id, input)).rejects.toMatchObject({ status: 403 })
  await admin.client.workspace.invite(finance.id, { email: helper.account.email, name: "Helper", role: "viewer" })
  await member.client.trigger.update(inside.id, trigger.id, input)

  const fire = () =>
    fetch(`${url}/api/triggers/webhook/${trigger.id}`, {
      method: "POST",
      headers: { "content-type": "application/json", [Trigger.WEBHOOK_SECRET_HEADER]: secret! },
      body: "{}",
    })
  expect((await fire()).status).toBe(201)
  await role("admin")
  expect((await fire()).status).toBe(400)

  await admin.client.agent.create({ name: "outside-ledger" })
  const draftless = await call(member.token, "POST", "/api/runs", { agentID: inside.id, label: "none", task: "x" })
  expect(draftless.status).toBe(400)
  expect(await draftless.text()).not.toContain("outside-ledger")
  const missing = await call(member.token, "POST", "/api/sessions", { agentID: inside.id, label: "none" })
  expect(missing.status).toBe(400)
  expect(await missing.text()).not.toContain("outside-ledger")
})

test("a refused team update changes nothing", async () => {
  const { url, identity, admin, member, finance, role } = await isolated()
  await role("admin")
  const outsider = await userSession(url, identity, { email: "outsider@example.test" })
  const team = await admin.client.workspace.createTeam(finance.id, { name: "Payables", grant: "viewer" })
  await expect(
    member.client.team.update(team.id, {
      grant: "operator",
      members: [{ userID: outsider.account.id, role: "member" }],
    }),
  ).rejects.toMatchObject({ status: 403 })
  expect((await admin.client.team.get(team.id)).grant).toBe("viewer")
})

/** One of each resource the member maintains, an open change request on each, and every way to write to them. */
async function maintained() {
  const ctx = await isolated()
  const { app, admin, member, inFinance } = ctx
  const me = member.client
  const actor = Access.actor(member.account)
  const agent = await me.agent.create({ name: "ledger", prompt: "One." })
  const voice = { kind: "skill" as const, name: "voice", spec: { body: "Be brief." } }
  const item = await me.registry.create(voice)
  // Contributor toolboxes are published through review, so an admin's toolbox lists the member instead.
  const box = {
    name: "core",
    prefix: "core",
    sources: [{ type: "native" as const, tools: ["get_current_time" as const] }],
  }
  const created = await inFinance.toolbox.create(box)
  const live = (await admin.client.toolbox.publish(created.id, {})).publishedVersion!
  await admin.client.toolbox.maintainers(created.id, { maintainers: [member.account.id], visibility: "org" })
  const base = await me.knowledge.create({ name: "notes", visibility: "org" })
  const file = new Blob(["Payroll closes monthly."], { type: "text/plain" })
  const document = await me.knowledge.upload(base.id, file, "p.txt")

  const at = { expectedRevision: 1 }
  const users = { maintainers: [member.account.id] }
  const changes = async (
    api: typeof me.agent | typeof me.registry | typeof me.toolbox,
    id: string,
    baseVersion = 1,
  ) => {
    const { id: change } = await api.openChange(id, { baseVersion })
    const kind = api === me.agent ? "agent" : api === me.registry ? "registry" : "toolbox"
    return {
      [`${kind}.openChange`]: () => api.openChange(id, { baseVersion }),
      [`${kind}.submitChange`]: () => api.submitChange(id, change, at),
      [`${kind}.approveChange`]: () => api.approveChange(id, change, at),
      [`${kind}.rejectChange`]: () => api.rejectChange(id, change, at),
      [`${kind}.rebaseChange`]: () => api.rebaseChange(id, change, at),
      ...(kind === "agent"
        ? { "agent.updateChange": () => me.agent.updateChange(id, change, { ...agent, ...at }) }
        : {}),
      ...(kind === "registry"
        ? { "registry.updateChange": () => me.registry.updateChange(id, change, { ...voice, ...at }) }
        : {}),
      ...(kind === "toolbox"
        ? {
            "toolbox.updateChange": () => me.toolbox.updateChange(id, change, { ...box, ...at }),
            "toolbox.runChecks": () => me.toolbox.runChecks(id, change),
          }
        : {}),
    }
  }
  const writes: Record<string, () => Promise<unknown>> = {
    ...(await changes(me.agent, agent.id)),
    ...(await changes(me.registry, item.id)),
    ...(await changes(me.toolbox, created.id, live)),
    "agent.update": () => me.agent.update(agent.id, { ...agent, revision: 1 }),
    "agent.saveDraft": () => me.agent.saveDraft(agent.id, { ...agent, prompt: "Two." }),
    "agent.publish": () => me.agent.publish(agent.id),
    "agent.promote": () => me.agent.promote(agent.id, "production", { version: 1 }),
    "agent.maintainers": () => me.agent.maintainers(agent.id, users),
    "agent.updatePin": () => app.agents.updatePin(agent.id, item.id, 1, actor),
    "agent.scoreRuns": () => me.agent.scoreRuns(agent.id, { scorerID: "s", runIDs: ["run_1"], maxCost: 1 }),
    "agent.import": () => me.agent.import({ manifest: { apiVersion: "xone.dev/agent/v1", name: "ledger" } }),
    "agent.remove": () => me.agent.remove(agent.id),
    "registry.update": () => me.registry.update(item.id, { ...voice, revision: item.revision }),
    "registry.publish": () => me.registry.publish(item.id),
    "registry.promote": () => me.registry.promote(item.id, "production", { version: 1 }),
    "registry.deprecate": () => me.registry.deprecate(item.id, 1, {}),
    "registry.maintainers": () => me.registry.maintainers(item.id, users),
    "registry.upload": () => me.registry.upload(item.id, file, "a.txt"),
    "registry.removeFile": () => app.registry.removeFile(item.id, "fil_1", actor),
    "registry.remove": () => me.registry.remove(item.id),
    "toolbox.update": () => me.toolbox.update(created.id, { ...box, description: "Two." }),
    "toolbox.maintainers": () => me.toolbox.maintainers(created.id, { ...users, visibility: "private" }),
    "toolbox.test": () =>
      app.toolboxes.test(created.id, { operation: "get_current_time", arguments: {}, confirm: false }, actor),
    "toolbox.testSource": () => me.toolbox.testSource(created.id),
    "toolbox.sync": () => me.toolbox.sync(created.id),
    "toolbox.submit": () => me.toolbox.submit(created.id, { expectedDraftVersion: 1 }),
    "toolbox.deprecate": () => app.toolboxes.deprecate(created.id, live, actor),
    "toolbox.remove": () => me.toolbox.remove(created.id),
    "knowledge.update": () => me.knowledge.update(base.id, { name: "renamed" }),
    "knowledge.upload": () => me.knowledge.upload(base.id, file, "q.txt"),
    "knowledge.removeDocument": () => me.knowledge.removeDocument(base.id, document.id),
    "knowledge.retryIndexing": () => me.knowledge.retryIndexing(base.id, document.id),
    "knowledge.reindex": () => me.knowledge.reindex(base.id),
    "knowledge.remove": () => me.knowledge.remove(base.id),
  }
  const expectRefused = async () => {
    for (const [name, write] of Object.entries(writes))
      expect(
        await write().then(
          () => "allowed",
          (cause: Error) => cause.message,
        ),
        name,
      ).toBe("Workspace role required")
  }
  return { ...ctx, agent, item, expectRefused }
}

test("a maintainer demoted to viewer keeps reading and loses every write", async () => {
  const { admin, member, agent, role, expectRefused } = await maintained()
  await role("viewer")
  await expectRefused()
  expect((await member.client.agent.draft(agent.id)).spec.prompt).toBe("One.")
  expect(await member.client.agent.changes(agent.id)).toHaveLength(1)

  for (const granted of ["builder", "operator", "admin"] as const) {
    await role(granted)
    expect((await member.client.agent.saveDraft(agent.id, { ...agent, prompt: granted })).spec.prompt).toBe(granted)
  }

  await role("viewer")
  const settings = await admin.client.settings.get()
  await admin.client.settings.update({ ...settings, workspaces: { enforce: false } })
  expect(
    (
      await member.client.agent.update(agent.id, {
        ...agent,
        name: "renamed",
        revision: (await member.client.agent.get(agent.id)).revision,
      })
    ).name,
  ).toBe("renamed")
})

test("losing a team's builder grant takes a maintainer's writes away", async () => {
  const { admin, member, finance, agent, role, expectRefused } = await maintained()
  const team = await admin.client.workspace.createTeam(finance.id, { name: "Payables", grant: "builder" })
  await admin.client.team.update(team.id, { members: [{ userID: member.account.id, role: "member" }] })
  await role("viewer")
  expect((await member.client.agent.saveDraft(agent.id, { ...agent, prompt: "Team." })).spec.prompt).toBe("Team.")
  await admin.client.team.update(team.id, { grant: "viewer" })
  await expectRefused()
  await admin.client.team.update(team.id, { grant: "builder" })
  expect((await member.client.agent.saveDraft(agent.id, { ...agent, prompt: "Back." })).spec.prompt).toBe("Back.")
  await admin.client.team.update(team.id, { members: [] })
  await expectRefused()
})
