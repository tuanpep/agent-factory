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
import { Api } from "@xone/contracts/api"

import { Policy } from "../src/auth/policy"
import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-registry-changes-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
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
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  return { app, identity, url, admin }
}

function routePath(template: string) {
  return Api.path(template, {
    itemID: "prm_00000000-0000-7000-8000-000000000001",
    agentID: "agt_00000000-0000-7000-8000-000000000001",
    changeID: "crq_00000000-0000-7000-8000-000000000001",
  })
}

test("new registry and agent change routes are authenticated and anonymous callers are refused", async () => {
  const ctx = await setup()
  const routes = [
    ["registry.maintainers", Api.routes.registry.maintainers],
    ["registry.changes", Api.routes.registry.changes],
    ["registry.openChange", Api.routes.registry.openChange],
    ["registry.change", Api.routes.registry.change],
    ["registry.updateChange", Api.routes.registry.updateChange],
    ["registry.submitChange", Api.routes.registry.submitChange],
    ["registry.approveChange", Api.routes.registry.approveChange],
    ["registry.rejectChange", Api.routes.registry.rejectChange],
    ["registry.rebaseChange", Api.routes.registry.rebaseChange],
    ["agent.maintainers", Api.routes.agent.maintainers],
    ["agent.changes", Api.routes.agent.changes],
    ["agent.openChange", Api.routes.agent.openChange],
    ["agent.change", Api.routes.agent.change],
    ["agent.updateChange", Api.routes.agent.updateChange],
    ["agent.submitChange", Api.routes.agent.submitChange],
    ["agent.approveChange", Api.routes.agent.approveChange],
    ["agent.rejectChange", Api.routes.agent.rejectChange],
    ["agent.rebaseChange", Api.routes.agent.rebaseChange],
  ] as const
  for (const [key, route] of routes) {
    expect(Policy.MATRIX[key]).toBe("authenticated")
    const path = routePath(route.path)
    expect(Policy.match(route.method, path)).toEqual({ key, policy: "authenticated" })
    const response = await fetch(`${ctx.url}${path}`, {
      method: route.method,
      headers: route.method === "GET" ? undefined : { "content-type": "application/json" },
      body: route.method === "GET" ? undefined : "{}",
    })
    expect(response.status, key).toBe(401)
  }
})

test("registry maintainers and change requests review, publish and rebase", async () => {
  const ctx = await setup()
  const alice = await userSession(ctx.url, ctx.identity, { email: "alice@example.test", name: "Alice" })
  const bob = await userSession(ctx.url, ctx.identity, { email: "bob@example.test", name: "Bob" })

  const prompt = await ctx.admin.client.registry.create({
    kind: "prompt",
    name: "voice",
    description: "Voice",
    spec: { body: "One." },
  })
  expect(prompt.maintainers).toMatchObject([{ id: ctx.admin.account.id }])

  // Only maintainers or admins may replace maintainers.
  await expect(
    bob.client.registry.maintainers(prompt.id, { maintainers: [bob.account.id] }),
  ).rejects.toMatchObject({ status: 403 })
  await expect(ctx.admin.client.registry.maintainers(prompt.id, { maintainers: [] })).rejects.toMatchObject({
    status: 400,
  })
  const shared = await ctx.admin.client.registry.maintainers(prompt.id, {
    maintainers: [ctx.admin.account.id, alice.account.id],
  })
  expect(shared.maintainers).toMatchObject([
    { id: ctx.admin.account.id, name: ctx.admin.account.name },
    { id: alice.account.id, name: "Alice" },
  ])

  // A non-maintainer cannot write, publish or move a protected label.
  await expect(
    bob.client.registry.update(prompt.id, {
      kind: "prompt",
      name: "voice",
      revision: prompt.revision,
      spec: { body: "Not allowed." },
    }),
  ).rejects.toMatchObject({ status: 403 })
  await expect(bob.client.registry.publish(prompt.id, {})).rejects.toMatchObject({ status: 403 })
  await expect(
    bob.client.registry.promote(prompt.id, "production", { version: 1 }),
  ).rejects.toMatchObject({ status: 403 })

  // A maintainer may edit, publish and move labels.
  const updated = await alice.client.registry.update(prompt.id, {
    kind: "prompt",
    name: "voice",
    description: "Voice",
    spec: { body: "Two." },
    revision: prompt.revision,
  })
  expect((updated as { labels?: Record<string, number> }).labels).toMatchObject({ production: 2 })
  const rolledBack = await alice.client.registry.promote(prompt.id, "production", {
    version: 1,
    expectedVersion: 2,
    reason: "Rollback",
  })
  expect((rolledBack as { labels?: Record<string, number> }).labels).toMatchObject({ production: 1, latest: 2 })

  // A contributor opens a change request against a published version.
  const opened = await bob.client.registry.openChange(prompt.id, {
    baseVersion: 2,
    title: "Better voice",
    description: "Contributor proposal",
  })
  expect(opened).toMatchObject({
    itemID: prompt.id,
    baseVersion: 2,
    revision: 1,
    state: "open",
    title: "Better voice",
    description: "Contributor proposal",
    spec: { kind: "prompt", name: "voice", spec: { body: "Two." } },
    authorID: bob.account.id,
    authorName: "Bob",
    review: null,
  })
  expect((await bob.client.registry.changes(prompt.id)).map((entry) => entry.id)).toContain(opened.id)
  await expect(
    alice.client.registry.updateChange(prompt.id, opened.id, {
      kind: "prompt",
      name: "voice",
      spec: { body: "Hijack." },
      expectedRevision: 1,
    }),
  ).rejects.toMatchObject({ status: 403 })

  const edited = await bob.client.registry.updateChange(prompt.id, opened.id, {
    kind: "prompt",
    name: "voice",
    description: "Three.",
    spec: { body: "Three." },
    expectedRevision: 1,
    title: "Even better voice",
  })
  expect(edited).toMatchObject({
    revision: 2,
    title: "Even better voice",
    description: "Three.",
    spec: { spec: { body: "Three." } },
  })
  const stale = await bob.client.registry
    .updateChange(prompt.id, opened.id, {
      kind: "prompt",
      name: "voice",
      spec: { body: "Stale." },
      expectedRevision: 1,
    })
    .catch((cause: unknown) => cause)
  expect(stale).toMatchObject({ status: 409, fields: [{ path: ["expectedRevision"] }], current: { revision: 2 } })

  await expect(
    alice.client.registry.submitChange(prompt.id, opened.id, { expectedRevision: 2 }),
  ).rejects.toMatchObject({ status: 403 })
  const submitted = await bob.client.registry.submitChange(prompt.id, opened.id, {
    expectedRevision: 2,
    note: "Please review",
  })
  expect(submitted).toMatchObject({
    state: "submitted",
    review: { state: "pending", changeID: opened.id, revision: 2, submitterID: bob.account.id, note: "Please review" },
  })
  await expect(
    bob.client.registry.approveChange(prompt.id, opened.id, { expectedRevision: 2 }),
  ).rejects.toMatchObject({ status: 403 })
  const approved = await alice.client.registry.approveChange(prompt.id, opened.id, {
    expectedRevision: 2,
    note: "Looks good",
  })
  expect(approved).toMatchObject({
    state: "approved",
    review: { state: "approved", reviewerID: alice.account.id, decisionNote: "Looks good", publishedVersion: 3 },
  })
  const versions = await ctx.admin.client.registry.versions(prompt.id)
  expect(versions.at(-1)).toMatchObject({ version: 3, changelog: "Looks good" })

  // Rebasing reports conflicts when both sides changed the same spec field.
  const second = await bob.client.registry.openChange(prompt.id, { baseVersion: 3 })
  await bob.client.registry.updateChange(prompt.id, second.id, {
    kind: "prompt",
    name: "voice",
    spec: { body: "Contributor body." },
    expectedRevision: 1,
  })
  const current = await ctx.admin.client.registry.get(prompt.id)
  await alice.client.registry.update(prompt.id, {
    kind: "prompt",
    name: "voice",
    description: "Three.",
    spec: { body: "Admin body." },
    revision: current.revision,
  })
  const rebased = await bob.client.registry.rebaseChange(prompt.id, second.id, { expectedRevision: 2 })
  expect(rebased).toMatchObject({
    baseVersion: 4,
    revision: 3,
    state: "open",
    conflicts: [{ path: ["spec", "body"], message: expect.any(String) }],
    spec: { spec: { body: "Contributor body." } },
  })

  // Reject works for maintainers and editing resolves conflicts and reopens the change request.
  await bob.client.registry.submitChange(prompt.id, second.id, { expectedRevision: 3 })
  const rejected = await alice.client.registry.rejectChange(prompt.id, second.id, {
    expectedRevision: 3,
    note: "Not now",
  })
  expect(rejected).toMatchObject({ state: "rejected", review: { state: "rejected", decisionNote: "Not now" } })
  const reopened = await bob.client.registry.updateChange(prompt.id, second.id, {
    kind: "prompt",
    name: "voice",
    spec: { body: "Admin body." },
    expectedRevision: 3,
  })
  expect(reopened).toMatchObject({ revision: 4, state: "open" })
  expect(reopened.conflicts).toBeUndefined()
})

test("skill change requests rebuild from published snapshots and preserve files", async () => {
  const ctx = await setup()
  const bob = await userSession(ctx.url, ctx.identity, { email: "bob@example.test", name: "Bob" })
  const skill = await ctx.admin.client.registry.create({
    kind: "skill",
    name: "travel-guide",
    description: "Travel guidance",
    spec: { body: "Book economy." },
  })
  const file = await ctx.admin.client.registry.upload(
    skill.id,
    new Blob(["Receipts are required."], { type: "text/plain" }),
    "receipts.txt",
  )
  expect(file.name).toBe("receipts.txt")

  const versions = await ctx.admin.client.registry.versions(skill.id)
  const baseVersion = versions.at(-1)!.version
  const opened = await bob.client.registry.openChange(skill.id, {
    baseVersion,
    title: "Update travel guide",
  })
  expect(opened).toMatchObject({
    itemID: skill.id,
    baseVersion,
    revision: 1,
    state: "open",
    spec: { kind: "skill", name: "travel-guide", spec: { body: "Book economy." } },
    authorID: bob.account.id,
  })

  const edited = await bob.client.registry.updateChange(skill.id, opened.id, {
    kind: "skill",
    name: "travel-guide",
    description: "Travel guidance",
    spec: { body: "Book economy and rail." },
    expectedRevision: 1,
  })
  expect(edited).toMatchObject({
    revision: 2,
    spec: { spec: { body: "Book economy and rail." } },
  })

  const current = await ctx.admin.client.registry.get(skill.id)
  await ctx.admin.client.registry.update(skill.id, {
    kind: "skill",
    name: "travel-guide",
    description: "Travel guidance",
    spec: { body: "Book premium economy." },
    revision: current.revision,
  })
  const latest = (await ctx.admin.client.registry.versions(skill.id)).at(-1)!.version
  const rebased = await bob.client.registry.rebaseChange(skill.id, opened.id, { expectedRevision: 2 })
  expect(rebased).toMatchObject({
    baseVersion: latest,
    revision: 3,
    conflicts: [{ path: ["spec", "body"], message: expect.any(String) }],
    spec: { spec: { body: "Book economy and rail." } },
  })

  const resolved = await bob.client.registry.updateChange(skill.id, opened.id, {
    kind: "skill",
    name: "travel-guide",
    description: "Travel guidance",
    spec: { body: "Book economy and rail." },
    expectedRevision: 3,
  })
  expect(resolved).toMatchObject({ revision: 4 })
  expect(resolved.conflicts).toBeUndefined()
  await bob.client.registry.submitChange(skill.id, opened.id, { expectedRevision: 4 })
  const approved = await ctx.admin.client.registry.approveChange(skill.id, opened.id, { expectedRevision: 4 })
  expect(approved).toMatchObject({ state: "approved", review: { state: "approved" } })

  const head = await ctx.admin.client.registry.get(skill.id)
  expect(head).toMatchObject({
    kind: "skill",
    spec: { body: "Book economy and rail.", files: [expect.objectContaining({ name: "receipts.txt" })] },
  })
  const published = await ctx.admin.client.registry.version(skill.id, approved.review!.publishedVersion!)
  expect(published.spec).toMatchObject({
    body: "Book economy and rail.",
    description: "Travel guidance",
    files: [expect.objectContaining({ name: "receipts.txt" })],
  })
})

test("agent maintainers gate writes and change requests review then publish", async () => {
  const ctx = await setup()
  const alice = await userSession(ctx.url, ctx.identity, { email: "alice@example.test", name: "Alice" })
  const bob = await userSession(ctx.url, ctx.identity, { email: "bob@example.test", name: "Bob" })

  const agent = await ctx.admin.client.agent.create({ name: "assistant", prompt: "One." })
  const detail = await ctx.admin.client.agent.get(agent.id)
  expect(detail.maintainers).toMatchObject([{ id: ctx.admin.account.id }])

  await expect(bob.client.agent.maintainers(agent.id, { maintainers: [bob.account.id] })).rejects.toMatchObject({
    status: 403,
  })
  const shared = await ctx.admin.client.agent.maintainers(agent.id, {
    maintainers: [ctx.admin.account.id, alice.account.id],
  })
  expect(shared.maintainers).toMatchObject([
    { id: ctx.admin.account.id, name: ctx.admin.account.name },
    { id: alice.account.id, name: "Alice" },
  ])

  // Non-maintainers cannot save, publish or move labels.
  await expect(
    bob.client.agent.saveDraft(agent.id, { ...agent, prompt: "No." }),
  ).rejects.toMatchObject({ status: 403 })
  await expect(bob.client.agent.publish(agent.id, {})).rejects.toMatchObject({ status: 403 })
  await expect(bob.client.agent.promote(agent.id, "production", { version: 1 })).rejects.toMatchObject({
    status: 403,
  })

  // Non-maintainers cannot list, read or open agent change requests.
  await expect(bob.client.agent.changes(agent.id)).rejects.toMatchObject({ status: 403 })
  await expect(
    bob.client.agent.change(agent.id, "crq_00000000-0000-7000-8000-000000000001"),
  ).rejects.toMatchObject({ status: 403 })
  await expect(bob.client.agent.openChange(agent.id, { baseVersion: 1 })).rejects.toMatchObject({ status: 403 })

  const draft = await alice.client.agent.saveDraft(agent.id, { ...agent, prompt: "Two." })
  expect(draft.spec.prompt).toBe("Two.")
  const published = await alice.client.agent.publish(agent.id, { expectedDraftRevision: draft.revision })
  expect(published.version).toBe(2)
  const rolledBack = await alice.client.agent.promote(agent.id, "production", {
    version: 1,
    expectedVersion: 2,
  })
  expect(rolledBack).toEqual({ label: "production", version: 1 })

  await ctx.admin.client.agent.maintainers(agent.id, {
    maintainers: [ctx.admin.account.id, alice.account.id, bob.account.id],
  })
  // A maintainer opens a change request against a published version.
  const opened = await bob.client.agent.openChange(agent.id, {
    baseVersion: 2,
    title: "Better prompt",
    description: "Contributor proposal",
  })
  expect(opened).toMatchObject({
    agentID: agent.id,
    baseVersion: 2,
    revision: 1,
    state: "open",
    title: "Better prompt",
    spec: { id: agent.id, name: "assistant", prompt: "Two." },
    authorID: bob.account.id,
    authorName: "Bob",
    review: null,
  })
  expect((await bob.client.agent.changes(agent.id)).map((entry) => entry.id)).toContain(opened.id)
  await expect(
    alice.client.agent.updateChange(agent.id, opened.id, { ...agent, prompt: "Hijack.", expectedRevision: 1 }),
  ).rejects.toMatchObject({ status: 403 })

  const edited = await bob.client.agent.updateChange(agent.id, opened.id, {
    ...agent,
    prompt: "Three.",
    expectedRevision: 1,
    title: "Even better prompt",
  })
  expect(edited).toMatchObject({ revision: 2, title: "Even better prompt", spec: { prompt: "Three." } })
  await expect(
    bob.client.agent.submitChange(agent.id, opened.id, { expectedRevision: 2 }),
  ).resolves.toMatchObject({
    state: "submitted",
    review: { state: "pending", changeID: opened.id, revision: 2, submitterID: bob.account.id },
  })
  await expect(
    bob.client.agent.approveChange(agent.id, opened.id, { expectedRevision: 2 }),
  ).rejects.toMatchObject({ status: 403 })
  const approved = await alice.client.agent.approveChange(agent.id, opened.id, {
    expectedRevision: 2,
    note: "Looks good",
  })
  expect(approved).toMatchObject({
    state: "approved",
    review: { state: "approved", reviewerID: alice.account.id, publishedVersion: 3 },
  })
  const versions = await alice.client.agent.versions(agent.id)
  expect(versions.at(-1)).toMatchObject({ version: 3, changelog: "Looks good" })
  expect((await alice.client.agent.version(agent.id, 3)).spec.prompt).toBe("Three.")
  expect((await alice.client.agent.draft(agent.id)).spec.prompt).toBe("Three.")

  // Rebase merges non-conflicting changes onto the latest published version.
  const secondOpened = await bob.client.agent.openChange(agent.id, { baseVersion: 3 })
  await bob.client.agent.updateChange(agent.id, secondOpened.id, {
    ...agent,
    prompt: "Contributor prompt.",
    expectedRevision: 1,
  })
  const current = await alice.client.agent.draft(agent.id)
  await alice.client.agent.saveDraft(agent.id, {
    ...current.spec,
    description: "Admin description.",
    expectedRevision: current.revision,
  })
  const draftNow = await alice.client.agent.draft(agent.id)
  await alice.client.agent.publish(agent.id, { expectedDraftRevision: draftNow.revision })
  const rebased = await bob.client.agent.rebaseChange(agent.id, secondOpened.id, { expectedRevision: 2 })
  expect(rebased).toMatchObject({
    baseVersion: 4,
    revision: 3,
    conflicts: [],
    spec: { prompt: "Contributor prompt.", description: "Admin description." },
  })

  // Rejection and resubmission.
  await bob.client.agent.submitChange(agent.id, secondOpened.id, { expectedRevision: 3 })
  const rejected = await alice.client.agent.rejectChange(agent.id, secondOpened.id, {
    expectedRevision: 3,
    note: "Not now",
  })
  expect(rejected).toMatchObject({ state: "rejected", review: { state: "rejected", decisionNote: "Not now" } })
})
