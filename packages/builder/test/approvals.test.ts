import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import type { Auth } from "@xone/contracts/auth"
import { Registry } from "@xone/contracts/registry"

import { Access } from "../src/access"
import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { RegistryStore } from "../src/registry-store"
import { nativeInput } from "./lib/native"

const admin: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000001",
  email: "admin@example.com",
  name: "Admin",
  role: "admin",
  approver: true,
}
const author: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000002",
  email: "ada@example.com",
  name: "Ada",
  role: "contributor",
}
const approver: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000003",
  email: "pat@example.com",
  name: "Pat",
  role: "contributor",
  approver: true,
}

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-approvals-"))
  const config = await Config.load({ directory })
  const builder = await Builder.create(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    files: FileStore.memory(),
    native: { workspaceDir: path.join(directory, "workspace") },
    runs: Store.memory(),
    model: ScriptedModel.create([]).model,
  })
  return {
    builder,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

async function pendingReviews(builder: Builder.Info) {
  const created = await builder.toolboxes.create(nativeInput({ name: "clock", tools: ["get_current_time"] }), author)
  if (!("detail" in created)) throw new Error(JSON.stringify(created))
  const toolbox = await builder.toolboxes.submit(
    created.detail.id,
    { expectedDraftVersion: created.detail.draftVersion },
    author,
  )
  if (!toolbox || !("review" in toolbox)) throw new Error(JSON.stringify(toolbox))

  const prompt = await builder.registry.create(
    Registry.Input.parse({
      kind: "prompt",
      name: "voice",
      description: "Voice",
      spec: { body: "One." },
    }),
    admin,
  )
  if (!("item" in prompt)) throw new Error(JSON.stringify(prompt))
  await builder.registry.publish(prompt.item.id, {}, admin)
  const openedLibrary = await builder.registry.openChange(prompt.item.id, { baseVersion: 1 }, admin)
  if (!openedLibrary || !("change" in openedLibrary)) throw new Error(JSON.stringify(openedLibrary))
  const editedLibrary = await builder.registry.updateChange(
    prompt.item.id,
    openedLibrary.change.id,
    {
      kind: "prompt",
      name: "voice",
      category: "common",
      description: "Voice",
      spec: { body: "Two." },
      expectedRevision: 1,
    },
    admin,
  )
  if (!editedLibrary || !("change" in editedLibrary)) throw new Error(JSON.stringify(editedLibrary))
  const library = await builder.registry.submitChange(
    prompt.item.id,
    openedLibrary.change.id,
    { expectedRevision: editedLibrary.change.revision },
    admin,
  )
  if (!library || !("change" in library) || !library.change.review) throw new Error(JSON.stringify(library))

  const agent = await builder.agents.create(
    AgentSpec.Input.parse({ name: "helper", prompt: "One.", ownerID: admin.id, purpose: "Help." }),
    admin,
  )
  if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
  await builder.agents.publish(agent.spec.id, {}, admin)
  const openedAgent = await builder.agents.openChange(agent.spec.id, { baseVersion: 1 }, admin)
  if (!openedAgent || !("change" in openedAgent)) throw new Error(JSON.stringify(openedAgent))
  const editedAgent = await builder.agents.updateChange(
    agent.spec.id,
    openedAgent.change.id,
    { ...agent.spec, prompt: "Two.", expectedRevision: 1 },
    admin,
  )
  if (!editedAgent || !("change" in editedAgent)) throw new Error(JSON.stringify(editedAgent))
  const released = await builder.agents.submitChange(
    agent.spec.id,
    openedAgent.change.id,
    { expectedRevision: editedAgent.change.revision },
    admin,
  )
  if (!released || !("change" in released) || !released.change.review) throw new Error(JSON.stringify(released))

  return {
    toolbox: toolbox.review,
    library: library.change.review,
    agent: released.change.review,
    toolboxID: created.detail.id,
    promptID: prompt.item.id,
    agentID: agent.spec.id,
    libraryChangeID: openedLibrary.change.id,
    agentChangeID: openedAgent.change.id,
    libraryRevision: editedLibrary.change.revision,
    agentRevision: editedAgent.change.revision,
  }
}

test("every open review appears once and a contributor without the duty cannot list", async () => {
  await using ctx = await setup()
  const pending = await pendingReviews(ctx.builder)
  const listed = ctx.builder.approvals.list({}, admin)
  // The agent's own first version was published without anyone else looking at it, so it waits too.
  expect(listed.map((item) => item.id).toSorted()).toEqual(
    [`${pending.agentID}.1`, pending.agent.id, pending.library.id, pending.toolbox.id].toSorted(),
  )
  expect(new Set(listed.map((item) => item.id)).size).toBe(4)
  expect(listed.map((item) => item.kind).toSorted()).toEqual(["agent", "agent", "library", "toolbox"])
  expect(() => ctx.builder.approvals.list({}, author)).toThrow(Access.ForbiddenError)
})

test("a non-admin approver decides in the queue, and the old route gives the same result", async () => {
  await using ctx = await setup()
  const pending = await pendingReviews(ctx.builder)
  const decided = await ctx.builder.approvals.approve(pending.toolbox.id, { note: "Ship it" }, approver)
  if (!decided || !("item" in decided)) throw new Error(JSON.stringify(decided))
  expect(decided.item).toMatchObject({ id: pending.toolbox.id, state: "approved", decisionNote: "Ship it" })
  const toolbox = ctx.builder.toolboxes.get(pending.toolboxID, admin)
  expect(toolbox?.publishedVersion).toBeGreaterThan(1)

  const viaOld = await ctx.builder.agents.approveChange(
    pending.agentID,
    pending.agentChangeID,
    { expectedRevision: pending.agentRevision, note: "Ship it" },
    admin,
  )
  if (!viaOld || !("change" in viaOld)) throw new Error(JSON.stringify(viaOld))
  const queued = ctx.builder.approvals.get(pending.agent.id, admin)
  expect(queued).toMatchObject({
    state: "approved",
    decisionNote: "Ship it",
    publishedVersion: viaOld.change.review?.publishedVersion,
  })

  const viaQueue = await ctx.builder.approvals.approve(pending.library.id, { note: "Ship it" }, approver)
  if (!viaQueue || !("item" in viaQueue)) throw new Error(JSON.stringify(viaQueue))
  const library = await ctx.builder.registry.change(pending.promptID, pending.libraryChangeID, admin)
  expect(library).toMatchObject({ state: "approved", review: { state: "approved", decisionNote: "Ship it" } })
})

test("two people deciding at once produce one decision", async () => {
  await using ctx = await setup()
  const pending = await pendingReviews(ctx.builder)
  const results = await Promise.all([
    ctx.builder.approvals.approve(pending.toolbox.id, {}, admin),
    ctx.builder.approvals.approve(pending.toolbox.id, {}, approver),
  ])
  const won = results.filter((result) => result && "item" in result)
  const lost = results.filter((result) => result && "errors" in result)
  expect(won).toHaveLength(1)
  expect(lost).toHaveLength(1)
  expect(ctx.builder.approvals.get(pending.toolbox.id, admin)?.state).toBe("approved")
})
