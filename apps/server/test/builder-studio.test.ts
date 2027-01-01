/**
 * Builders who are not admins suggest, create, test and submit agents over the real server. Governance stays in
 * observe throughout: a builder's work must wait for a second person even where nothing else is enforced.
 */
import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import type { Model } from "@xone/agent/model"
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
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-builder-studio-"))
  const identity = IdentityStore.memory()
  const files = FileStore.memory()
  const asked: Model.Request[] = []
  const reply: { content: string; tool?: string } = { content: "Done." }
  const model: Model.Info = {
    id: "test-model",
    generate: async (request) => {
      asked.push(request)
      const call = request.messages.some((entry) => entry.role === "tool") ? undefined : reply.tool
      return {
        message: {
          role: "assistant",
          content: reply.content,
          ...(call ? { toolCalls: [{ id: "call_1", name: call, arguments: "{}" }] } : {}),
        },
        finishReason: call ? "tool_calls" : "stop",
        usage: { input: 1, output: 1, total: 2 },
      }
    },
  }
  const application = await Server.compose(await Config.load({ directory }), {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model,
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => application.builder.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  const builder = await userSession(url, identity, { email: "builder@example.test" })
  const colleague = await userSession(url, identity, { email: "colleague@example.test" })
  return { url, identity, asked, reply, admin, builder, colleague, app: application.builder }
}

/** Turns on workspace isolation and gives the two contributors the builder role in the default workspace. */
async function isolated() {
  const ctx = await setup()
  const settings = await ctx.admin.client.settings.get()
  await ctx.admin.client.settings.update({ ...settings, workspaces: { enforce: true } })
  const home = (await ctx.admin.client.auth.me()).workspaces[0]!
  await ctx.admin.client.workspace.setMembers(home.id, {
    members: [
      { userID: ctx.admin.account.id, role: "admin" },
      { userID: ctx.builder.account.id, role: "builder" },
      { userID: ctx.colleague.account.id, role: "builder" },
    ],
  })
  return { ...ctx, home }
}

/** An admin's toolbox: private to its maintainers unless shared with the organization. */
async function toolbox(
  ctx: Awaited<ReturnType<typeof setup>>,
  name: string,
  tool: string,
  visibility: "private" | "org",
) {
  const created = await ctx.admin.client.toolbox.create({
    name,
    prefix: name,
    sources: [{ type: "native", tools: [tool as "read_file"] }],
  })
  const published = await ctx.admin.client.toolbox.publish(created.id, {})
  await ctx.admin.client.toolbox.maintainers(created.id, {
    maintainers: [ctx.admin.account.id as never],
    visibility,
  })
  return { id: created.id, version: published.publishedVersion! }
}

async function resources(ctx: Awaited<ReturnType<typeof setup>>) {
  return {
    shared: await toolbox(ctx, "clock", "get_current_time", "org"),
    secret: await toolbox(ctx, "vault", "read_file", "private"),
    open: await ctx.admin.client.knowledge.create({ name: "returns", description: "Return rules", visibility: "org" }),
    closed: await ctx.admin.client.knowledge.create({ name: "payroll", description: "Salaries" }),
  }
}

test("a builder's suggestion names only what the builder may use, also when refining", async () => {
  const ctx = await isolated()
  const made = await resources(ctx)
  ctx.reply.content = JSON.stringify({
    name: "Helper",
    description: "Helps",
    prompt: "Help.",
    tools: ["get_current_time", "read_file"],
    knowledgeBases: [made.open.id, made.closed.id],
    cases: [],
  })

  const suggestion = await ctx.builder.client.agent.suggest({ description: "Help with returns" })
  expect(suggestion.tools.map((box) => box.toolbox)).toEqual([made.shared.id])
  expect(suggestion.knowledgeBases.map((base) => base.id)).toEqual([made.open.id])

  // The draft already names a toolbox and a knowledge base this builder is not offered.
  const refined = await ctx.builder.client.agent.suggest({
    description: "Also tell the time",
    current: {
      name: "Mine",
      description: "",
      prompt: "Help.",
      tools: [{ toolbox: made.secret.id }, { toolbox: made.shared.id }],
      knowledgeBases: [made.closed.id, made.open.id],
    },
  })
  expect(refined.name).toBe("Mine")
  expect(refined.tools.map((box) => box.toolbox)).toEqual([made.shared.id])
  expect(refined.kept).toEqual({ toolboxes: [made.secret.id], knowledgeBases: [made.closed.id] })
  const seen = JSON.stringify(ctx.asked.map((request) => request.messages))
  for (const hidden of ["read_file", "vault", "payroll", "Salaries", made.secret.id, made.closed.id])
    expect(seen).not.toContain(hidden)
})

test("no draft a builder saves may name a toolbox or knowledge base they cannot use", async () => {
  const ctx = await isolated()
  const made = await resources(ctx)
  const client = ctx.builder.client
  const ref = (entry: { id: string; version: number }) => ({ toolbox: entry.id, version: entry.version })
  const allowed = { name: "Mine", prompt: "Help.", tools: [ref(made.shared)] }
  const forbidden = [
    { tools: [ref(made.secret)] },
    { knowledgeBases: [made.closed.id] },
  ]

  for (const extra of forbidden) {
    await expect(client.agent.createDraft({ ...allowed, ...extra })).rejects.toThrow()
    await expect(client.agent.create({ ...allowed, ...extra })).rejects.toThrow()
  }
  const agent = await client.agent.createDraft(allowed)
  for (const extra of forbidden) {
    const draft = await client.agent.draft(agent.id)
    await expect(
      client.agent.saveDraft(agent.id, { ...draft.spec, ...extra, expectedRevision: draft.revision } as never),
    ).rejects.toThrow()
    await expect(client.agent.update(agent.id, { ...draft.spec, ...extra, revision: draft.revision } as never)).rejects
      .toThrow()
  }
  expect((await client.agent.draft(agent.id)).revision).toBe(1)
})

test("a builder creates, tests and submits, and only another person makes it live", async () => {
  const ctx = await isolated()
  const client = ctx.builder.client
  const agent = await client.agent.createDraft({ name: "Mine", prompt: "Help." })
  const testCase = await client.agentTest.create(agent.id, {
    name: "Greets",
    task: "Hello",
    assertions: [{ type: "answer_contains", text: "Done" }],
    script: [{ text: "Done." }],
  })
  const run = await client.agentTest.run(agent.id, {
    caseID: testCase.id,
    candidate: { agent: { draft: true }, overrides: [] },
    model: "scripted",
  })
  expect(run).toMatchObject({ status: "passed" })

  await client.agent.publish(agent.id, {})
  expect((await client.agent.versions(agent.id)).map((entry) => entry.awaitingApproval)).toEqual([true])
  expect((await client.agent.draft(agent.id)).labels?.production).toBeUndefined()
  await expect(client.agent.promote(agent.id, "production", { version: 1 })).rejects.toThrow()
  await expect(ctx.colleague.client.run.create({ agentID: agent.id, task: "Hi" })).rejects.toThrow()
  await expect(
    ctx.colleague.client.run.create({ agentID: agent.id, task: "Hi", label: "latest" }),
  ).rejects.toThrow()
  await expect(client.approval.approve(`${agent.id}.1`, {})).rejects.toMatchObject({ status: 403 })

  // Even with the approver duty, their own work is not theirs to decide.
  await ctx.admin.client.user.update(ctx.builder.account.id, { approver: true })
  expect((await client.approval.list({})).find((item) => item.id === `${agent.id}.1`)?.blocked).toBe("contributor")
  await expect(client.approval.approve(`${agent.id}.1`, {})).rejects.toMatchObject({ status: 403 })

  await ctx.admin.client.approval.approve(`${agent.id}.1`, {})
  expect((await client.agent.draft(agent.id)).labels?.production).toBe(1)
  expect((await client.agent.versions(agent.id))[0]?.awaitingApproval).toBeUndefined()

  // A later change waits too, through the route that saves and publishes at once. The approved version stays live.
  const draft = await client.agent.draft(agent.id)
  await client.agent.update(agent.id, { ...draft.spec, prompt: "Help more.", revision: draft.revision } as never)
  expect((await client.agent.draft(agent.id)).labels).toMatchObject({ production: 1, latest: 2 })
  await expect(client.agent.promote(agent.id, "production", { version: 2 })).rejects.toThrow()
})

test("a builder cannot approve their own change request", async () => {
  const ctx = await isolated()
  const client = ctx.builder.client
  const agent = await client.agent.create({ name: "Mine", prompt: "Help." })
  const change = await client.agent.openChange(agent.id, { baseVersion: 1 })
  const submitted = await client.agent.submitChange(agent.id, change.id, { expectedRevision: change.revision })
  await expect(
    client.agent.approveChange(agent.id, change.id, { expectedRevision: submitted.revision }),
  ).rejects.toMatchObject({ status: 403 })
})

test("test cases are written only by a builder who maintains the agent", async () => {
  const ctx = await isolated()
  const agent = await ctx.builder.client.agent.createDraft({ name: "Mine", prompt: "Help." })
  const entry = { name: "Greets", task: "Hello", assertions: [{ type: "finished_ok" as const }] }
  await expect(ctx.colleague.client.agentTest.create(agent.id, entry)).rejects.toMatchObject({ status: 403 })
  const made = await ctx.builder.client.agentTest.create(agent.id, entry)
  await expect(ctx.colleague.client.agentTest.remove(agent.id, made.id)).rejects.toMatchObject({ status: 403 })
  await expect(
    ctx.colleague.client.agentTest.run(agent.id, {
      caseID: made.id,
      candidate: { agent: { draft: true }, overrides: [] },
    }),
  ).rejects.toMatchObject({ status: 403 })

  // Losing the builder role takes the right away, though they still maintain the agent.
  await ctx.admin.client.workspace.setMembers(ctx.home.id, {
    members: [
      { userID: ctx.admin.account.id, role: "admin" },
      { userID: ctx.builder.account.id, role: "viewer" },
    ],
  })
  await expect(ctx.builder.client.agentTest.create(agent.id, entry)).rejects.toMatchObject({ status: 403 })
  await expect(ctx.builder.client.agent.createDraft({ name: "Another" })).rejects.toMatchObject({ status: 403 })
})

test("without workspace isolation, suggesting and test cases stay admin only", async () => {
  const ctx = await setup()
  const agent = await ctx.admin.client.agent.createDraft({ name: "Theirs", prompt: "Help." })
  const client = ctx.builder.client
  await expect(client.agent.suggest({ description: "Help" })).rejects.toMatchObject({ status: 403 })
  await expect(client.agent.createDraft({ name: "Mine" })).rejects.toMatchObject({ status: 403 })
  await expect(
    client.agentTest.create(agent.id, { name: "x", task: "y", assertions: [{ type: "finished_ok" }] }),
  ).rejects.toMatchObject({ status: 403 })
  expect(ctx.asked).toHaveLength(0)
})

test("the run audit says which toolbox gave the agent a tool", async () => {
  const ctx = await setup()
  const shared = await toolbox(ctx, "clock", "get_current_time", "org")
  const client = ctx.admin.client
  const agent = await client.agent.create({
    name: "Timer",
    prompt: "Tell the time.",
    tools: [{ toolbox: shared.id, version: shared.version }],
    permission: { "*": "allow" },
  })
  ctx.reply.tool = "get_current_time"
  const run = await client.run.create({ agentID: agent.id, task: "What time is it?" })
  await client.run.events(run.id, { onEvent: () => {} })
  const audit = await client.run.audit(run.id)
  expect(audit.run.actions.map((action) => [action.tool, action.grant])).toEqual([
    [
      "get_current_time",
      { source: "toolbox", toolboxID: shared.id, toolbox: "clock", version: shared.version },
    ],
  ])
})
