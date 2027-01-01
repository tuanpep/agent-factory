/** AGE-141: a team lead sees the counts and exceptions of the team's agents, and no conversation. */
import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentRecordStore } from "@xone/builder/agent-record-store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { TriggerStore } from "@xone/builder/trigger-store"

import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0)) await stop()
})

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-team-view-"))
  const identity = IdentityStore.memory()
  const files = FileStore.memory()
  const application = await Server.compose(await Config.load({ directory }), {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    agentRecords: AgentRecordStore.memory(),
    registry: RegistryStore.memory(),
    toolboxes: ToolboxStore.memory(),
    triggers: TriggerStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model: ScriptedModel.create([{ text: "Done." }, { error: new Model.Error("provider", "secret failure detail") }])
      .model,
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => application.builder.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  const person = (name: string) => userSession(url, identity, { email: `${name}@example.test`, name })
  return { admin, lead: await person("lead"), member: await person("member"), outsider: await person("outsider") }
}

async function waitFor<T>(read: () => Promise<T>, ok: (value: T) => boolean) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const value = await read()
    if (ok(value)) return value
    await Bun.sleep(20)
  }
  throw new Error("Timed out")
}

test("a lead sees counts and exceptions only, and loses the view with the role", async () => {
  const { admin, lead, member } = await setup()
  await lead.client.auth.me()
  await member.client.auth.me()
  const workspaceID = (await admin.client.auth.me()).workspaces![0]!.id
  const team = await admin.client.workspace.createTeam(workspaceID, { name: "Payables", grant: "viewer" })
  await admin.client.team.update(team.id, {
    members: [
      { userID: lead.account.id, role: "lead" },
      { userID: member.account.id, role: "member" },
    ],
  })
  const agent = await admin.client.agent.create({ name: "helper", prompt: "Help." })
  await admin.client.agent.grant(agent.id, { audience: { kind: "team", teamID: team.id } })

  const first = await member.client.run.create({ agentID: agent.id, task: "a private question" })
  await waitFor(
    () => member.client.run.get(first.id),
    (run) => run.status !== "running",
  )
  const second = await member.client.run.create({ agentID: agent.id, task: "another private question" })
  await waitFor(
    () => member.client.run.get(second.id),
    (run) => run.status !== "running",
  )

  expect((await lead.client.teamView.led()).teams).toEqual([{ id: team.id, name: "Payables" }])
  expect((await member.client.teamView.led()).teams).toEqual([])
  await expect(member.client.teamView.get(team.id)).rejects.toMatchObject({ status: 404 })

  const seen = await waitFor(
    () => lead.client.teamView.get(team.id),
    (view) => view.agents[0]?.month.runs === 2,
  )
  expect(seen.agents).toHaveLength(1)
  expect(seen.agents[0]).toMatchObject({
    name: "helper",
    ownerName: "Admin",
    state: "active",
    month: { runs: 2, completed: 0.5, people: 1, toolErrors: null },
    previous: { runs: 0, completed: null },
  })
  expect(seen.exceptions).toMatchObject([{ kind: "failure", name: "helper", count: 1 }])
  const text = JSON.stringify(seen)
  for (const hidden of ["private question", "secret failure detail", "Done.", first.id, second.id, member.account.id])
    expect(text).not.toContain(hidden)
  await expect(lead.client.run.get(first.id)).rejects.toBeDefined()

  expect(seen.review).toBeNull()
  await lead.client.teamView.review(team.id, { month: seen.month })
  expect((await lead.client.teamView.get(team.id)).review).toMatchObject({ by: "lead" })
  await expect(member.client.teamView.review(team.id, { month: seen.month })).rejects.toMatchObject({ status: 404 })

  await admin.client.team.update(team.id, { members: [{ userID: lead.account.id, role: "member" }] })
  await expect(lead.client.teamView.get(team.id)).rejects.toMatchObject({ status: 404 })
  await expect(lead.client.teamView.review(team.id, { month: seen.month })).rejects.toMatchObject({ status: 404 })
  expect((await lead.client.teamView.led()).teams).toEqual([])
})
