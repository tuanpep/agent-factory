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
import { httpMcp } from "../../../packages/builder/test/lib/http-mcp"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0)) await stop()
})

async function setup(script: ScriptedModel.Reply[] = []) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-mcp-egress-server-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    toolboxes: ToolboxStore.memory(),
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    env: {},
    runs: Store.memory(),
    model: ScriptedModel.create(script).model,
  })
  const app = application.builder
  const approve = (...approvedInternalHosts: string[]) =>
    app.settings.update({ ...app.settings.get(), permission: { "*": "allow" }, egress: { approvedInternalHosts } })
  await approve()
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => app.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const admin = await adminSession(server.url.origin, identity)
  const contributor = await userSession(server.url.origin, identity, { email: "contributor@example.test" })
  return { approve, admin: admin.client, client: contributor.client }
}

const input = (url: string) => ({
  name: "echo",
  prefix: "echo",
  sources: [{ type: "mcp" as const, transport: { type: "http" as const, url, headers: {} } }],
})

test("a contributor cannot point an MCP connection at loopback, private or metadata addresses", async () => {
  await using remote = httpMcp({ names: () => ["ping"] })
  const ctx = await setup()
  const port = new URL(remote.url).port
  const urls = [
    remote.url,
    `http://localhost:${port}/mcp`,
    `http://app.localhost:${port}/mcp`,
    `http://[::1]:${port}/mcp`,
    `http://[::ffff:127.0.0.1]:${port}/mcp`,
    `http://2130706433:${port}/mcp`,
    "http://0.0.0.0/mcp",
    "http://10.0.0.5/mcp",
    "http://172.16.0.5/mcp",
    "http://192.168.1.5/mcp",
    "http://169.254.169.254/latest/meta-data/",
    "http://[fd00:ec2::254]/mcp",
    "http://[fe80::1]/mcp",
  ]
  for (const url of urls) await expect(ctx.client.toolbox.create(input(url))).rejects.toMatchObject({ status: 400 })
  expect(remote.seen).toEqual([])
})

test("test, sync and a run stop reaching an internal host once it is no longer approved", async () => {
  await using remote = httpMcp({ tools: () => [{ name: "ping", annotations: { readOnlyHint: true } }] })
  const ctx = await setup([{ calls: [{ name: "echo_ping", arguments: {} }] }, { text: "Done." }])
  await ctx.approve("127.0.0.1")
  const created = await ctx.client.toolbox.create(input(remote.url))
  const review = await ctx.client.toolbox.submit(created.id, { expectedDraftVersion: created.draftVersion })
  await ctx.admin.toolbox.approve(created.id, review.id, { expectedDraftVersion: created.draftVersion })
  const published = await ctx.client.toolbox.get(created.id)
  const agent = await ctx.admin.agent.create({
    name: "assistant",
    tools: [{ toolbox: created.id, version: published.publishedVersion!, tools: ["ping"] }],
  })

  await ctx.approve()
  const seen = remote.seen.length
  await expect(ctx.client.toolbox.testSource(created.id, { sourceID: "mcp" })).rejects.toMatchObject({ status: 400 })
  await expect(ctx.client.toolbox.sync(created.id, { sourceID: "mcp" })).rejects.toMatchObject({ status: 400 })
  await ctx.client.run.create({ task: "ping", agentID: agent.id }).then(
    async (run) => {
      while (["queued", "running"].includes((await ctx.client.run.get(run.id)).status)) await Bun.sleep(10)
    },
    () => undefined,
  )
  expect(remote.seen.length).toBe(seen)
  expect(remote.called).toEqual([])

  // Approving the host again reconnects without a restart.
  await ctx.approve("127.0.0.1")
  const run = await ctx.client.run.create({ task: "ping", agentID: agent.id })
  while (["queued", "running"].includes((await ctx.client.run.get(run.id)).status)) await Bun.sleep(10)
  expect(remote.called).toEqual(["ping"])
})

test("a redirect from an approved host is not followed to another and its body is not reported", async () => {
  await using target = httpMcp({ names: () => ["ping"] })
  const front = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => new Response("upstream-secret-body", { status: 307, headers: { location: target.url } }),
  })
  cleanup.push(() => front.stop(true))
  const ctx = await setup()
  await ctx.approve("localhost")
  const created = await ctx.client.toolbox.create(input(`http://localhost:${front.port}/mcp`))
  const failed = await ctx.client.toolbox.testSource(created.id, { sourceID: "mcp" }).catch((cause: unknown) => cause)
  expect(failed).toMatchObject({ status: 400 })
  expect(JSON.stringify(failed)).toContain("HTTP 307")
  expect(JSON.stringify(failed)).not.toContain("upstream-secret-body")
  expect(target.seen).toEqual([])
})
