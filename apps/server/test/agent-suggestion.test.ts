/** Drafting an agent from a description over the real server and client. */
import { expect, test } from "bun:test"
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

async function setup(reply: (request: Model.Request) => string) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-suggest-server-"))
  const identity = IdentityStore.memory()
  const files = FileStore.memory()
  const asked: Model.Request[] = []
  const model: Model.Info = {
    id: "test-model",
    generate: async (request) => {
      asked.push(request)
      return {
        message: { role: "assistant", content: reply(request) },
        finishReason: "stop",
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
    secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 9).toString("base64") } },
    model,
  })
  const server = Server.listen(application, { port: 0 })
  const url = server.url.origin
  return {
    url,
    identity,
    asked,
    admin: await adminSession(url, identity),
    async [Symbol.asyncDispose]() {
      server.stop(true)
      await application.builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

const proposed = (tools: string[], knowledgeBases: string[]) =>
  JSON.stringify({
    name: "Returns: helper!",
    description: "Answers return questions",
    prompt: "Help customers with returns.",
    tools,
    knowledgeBases,
    cases: [
      {
        name: "Refund window",
        task: "How long do I have?",
        rubric: "Says 30 days",
        contains: "",
        document: "",
        tool: "not_offered",
      },
    ],
  })

test("a suggestion saves nothing and holds only what the author can use; the draft stays unpublished", async () => {
  let content = ""
  await using ctx = await setup(() => content)
  const { admin } = ctx
  const other = await userSession(ctx.url, ctx.identity, { email: "other@example.test", role: "contributor" })
  const mine = await admin.client.knowledge.create({ name: "returns", description: "Return rules" })
  const hidden = await other.client.knowledge.create({ name: "private-notes", description: "Someone else's" })
  const toolbox = await admin.client.toolbox.create({
    name: "clock",
    prefix: "clock",
    sources: [{ type: "native", tools: ["get_current_time"] }],
  })
  await admin.client.toolbox.publish(toolbox.id, {})
  content = proposed(["get_current_time", "invented_tool"], [mine.id, hidden.id])

  const suggestion = await admin.client.agent.suggest({ description: "Help with returns" })
  expect(suggestion.name).toBe("Returns helper")
  expect(suggestion.tools.map((box) => [box.toolbox, box.operations.map((entry) => entry.operation)])).toEqual([
    [toolbox.id, ["get_current_time"]],
  ])
  expect(suggestion.knowledgeBases.map((base) => base.id)).toEqual([mine.id])
  expect(suggestion.cases[0]?.assertions).toEqual([{ type: "finished_ok" }])
  expect(String(ctx.asked[0]?.messages[1]?.content)).not.toContain("private-notes")
  expect(await admin.client.agent.specs()).toEqual([])

  const input = {
    name: suggestion.name,
    prompt: suggestion.prompt,
    tools: suggestion.tools.map((box) => ({
      toolbox: box.toolbox,
      version: box.version,
      tools: box.operations.map((entry) => entry.operation),
    })),
  }
  await expect(admin.client.agent.createDraft({ ...input, knowledgeBases: [hidden.id] })).rejects.toThrow()
  expect(await admin.client.agent.specs()).toEqual([])
  const created = await admin.client.agent.createDraft({ ...input, knowledgeBases: [mine.id] })
  expect(await admin.client.agent.versions(created.id)).toEqual([])
  expect(await admin.client.agentTest.list(created.id)).toEqual([])
  await admin.client.agentTest.create(created.id, suggestion.cases[0]!)

  // The next suggestion does not reuse the name.
  expect((await admin.client.agent.suggest({ description: "Again" })).name).toBe("Returns helper 2")
})

test("an unusable reply is refused, and contributors may not draft", async () => {
  await using ctx = await setup(() => "no")
  await expect(ctx.admin.client.agent.suggest({ description: "Help" })).rejects.toThrow()
  const other = await userSession(ctx.url, ctx.identity, { email: "other@example.test", role: "contributor" })
  await expect(other.client.agent.suggest({ description: "Help" })).rejects.toThrow()
  await expect(other.client.agent.createDraft({ name: "Sneaky" })).rejects.toThrow()
  expect(ctx.asked).toHaveLength(1)
})
