/** A real server with an admin and two builders of the default workspace, isolation enforced. */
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

import { Server } from "../../src/server"
import { adminSession, userSession } from "./client"

export async function plainSetup(cleanup: (() => unknown)[]) {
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
async function isolated(cleanup: (() => unknown)[]) {
  const ctx = await plainSetup(cleanup)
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
export async function toolbox(
  ctx: Awaited<ReturnType<typeof plainSetup>>,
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

export async function builderSetup(cleanup: (() => unknown)[]) {
  const ctx = await isolated(cleanup)
  return {
    ...ctx,
    toolbox: (name: string, tool: string, visibility: "private" | "org") => toolbox(ctx, name, tool, visibility),
  }
}
