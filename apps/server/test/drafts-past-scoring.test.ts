/** Draft test cases and scoring of past runs over the real server and client. */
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
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Provider } from "@xone/contracts/provider"

import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-drafts-server-"))
  const identity = IdentityStore.memory()
  const files = FileStore.memory()
  const asked: Model.Request[] = []
  const judged: Model.Request[] = []
  const reply = (content: string): Model.Response => ({
    message: { role: "assistant", content },
    finishReason: "stop",
    usage: { input: 10, output: 5, total: 15, cost: 0.01 },
  })
  const drafted = {
    cases: [
      {
        name: "Refund window",
        task: "How long do I have to return an item?",
        rubric: "Says 30 days",
        contains: "30 days",
        document: "returns.md",
        tool: "not_a_tool",
      },
      { name: "", task: "", rubric: "", contains: "", document: "", tool: "" },
    ],
  }
  const model: Model.Info = {
    id: "test-model",
    generate: async (request) => {
      const system = String(request.messages[0]?.content)
      if (system.startsWith("You write draft test cases")) {
        asked.push(request)
        return reply(JSON.stringify(drafted))
      }
      if (!system.startsWith("You are an evaluation judge")) return reply("You have 30 days.")
      judged.push(request)
      return reply(JSON.stringify({ value: 1, reason: "Fine" }))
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
    judged,
    admin: await adminSession(url, identity),
    async [Symbol.asyncDispose]() {
      server.stop(true)
      await application.builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

const price = { inputPerMTok: 1, outputPerMTok: 1 }

test("drafts come from the prompt and the knowledge the author may retrieve, and are not saved", async () => {
  await using ctx = await setup()
  const { admin } = ctx
  const other = await userSession(ctx.url, ctx.identity, { email: "other@example.test", role: "contributor" })
  const shared = await admin.client.knowledge.create({ name: "Returns", visibility: "org" })
  await admin.client.knowledge.upload(shared.id, new Blob(["Items can be returned within 30 days."]), "returns.md")
  const hidden = await other.client.knowledge.create({ name: "Hidden", visibility: "private" })
  await other.client.knowledge.upload(hidden.id, new Blob(["The vault code is 9911."]), "vault.md")
  const provider = await admin.client.provider.create(
    Provider.CreateInput.parse({ name: "main", models: ["priced"], apiKey: "synthetic-key" }),
  )
  const agent = await admin.client.agent.create(
    AgentSpec.Input.parse({
      name: "returns",
      prompt: "Answer questions about returns.",
      provider: provider.id,
      knowledgeBases: [shared.id, hidden.id],
    }),
  )

  const result = await admin.client.agentTest.generate(agent.id, { count: 3 })
  expect(result.documents).toEqual(["returns.md"])
  expect(result.cost).toBe(0.01)
  expect(result.drafts).toHaveLength(1)
  expect(result.drafts[0]?.assertions).toEqual([
    { type: "finished_ok" },
    { type: "answer_contains", text: "30 days" },
    { type: "citation", document: "returns.md" },
    { type: "judge", rubric: "Says 30 days", provider: provider.id, threshold: 0.7 },
  ])
  const sent = JSON.stringify(ctx.asked[0]?.messages)
  expect(sent).toContain("Answer questions about returns.")
  expect(sent).toContain("within 30 days")
  expect(sent).not.toContain("9911")
  expect(await admin.client.agentTest.list(agent.id)).toEqual([])

  await expect(other.client.agentTest.generate(agent.id, {})).rejects.toThrow()
})

test("a scorer runs over chosen past runs within the cost limit and access rules", async () => {
  await using ctx = await setup()
  const { admin } = ctx
  const maintainer = await userSession(ctx.url, ctx.identity, { email: "keeper@example.test", role: "contributor" })
  const other = await userSession(ctx.url, ctx.identity, { email: "other@example.test", role: "contributor" })
  const provider = await admin.client.provider.create(
    Provider.CreateInput.parse({
      name: "main",
      models: ["priced", "unlisted"],
      pricing: { priced: price },
      apiKey: "synthetic-key",
    }),
  )
  const input = { name: "helper", prompt: "Help.", provider: provider.id }
  const agent = await admin.client.agent.create(AgentSpec.Input.parse(input))
  const finished = async (client: typeof admin.client, task: string) => {
    const { id } = await client.run.create({ agentID: agent.id, task })
    await client.run.events(id, { onEvent: () => {} })
    return id
  }
  const mine = await finished(maintainer.client, "Mine")
  const second = await finished(maintainer.client, "Second")
  const theirs = await finished(other.client, "Theirs")
  // Added after the runs, so live scoring has not scored them.
  const sample = { rate: 0 }
  const { revision } = await admin.client.agent.get(agent.id)
  await admin.client.agent.update(agent.id, {
    revision,
    ...AgentSpec.Input.parse({
      ...input,
      scoring: {
        scorers: [
          { id: "judged", check: { type: "judge", rubric: "Helpful" }, sample },
          { id: "said", check: { type: "answer_contains", text: "30 days" }, sample },
          { id: "unpriced", check: { type: "judge", rubric: "Helpful", model: "unlisted" }, sample },
        ],
      },
    }),
  })
  await admin.client.agent.maintainers(agent.id, { maintainers: [maintainer.account.id] })

  await expect(
    other.client.agent.scoreRuns(agent.id, { scorerID: "said", runIDs: [theirs], maxCost: 0 }),
  ).rejects.toThrow("maintainer")

  const free = await maintainer.client.agent.scoreRuns(agent.id, {
    scorerID: "said",
    runIDs: [mine, theirs, "run_missing"],
    maxCost: 0,
  })
  expect(free.results.map((result) => result.status)).toEqual(["scored", "not_found", "not_found"])
  expect(free.results[0]?.score?.value).toBe(1)

  const refused = await maintainer.client.agent.scoreRuns(agent.id, { scorerID: "judged", runIDs: [mine], maxCost: 0 })
  expect(refused.results.map((result) => result.status)).toEqual(["over_limit"])
  expect(ctx.judged).toHaveLength(0)

  // One call is estimated at just over 0.008 dollars (8192 output tokens), and each costs 0.01.
  const limited = await admin.client.agent.scoreRuns(agent.id, {
    scorerID: "judged",
    runIDs: [mine, second],
    maxCost: 0.012,
  })
  expect(limited.results.map((result) => result.status)).toEqual(["scored", "over_limit"])
  expect(limited.cost).toBe(0.01)
  expect(ctx.judged).toHaveLength(1)

  const again = await admin.client.agent.scoreRuns(agent.id, { scorerID: "judged", runIDs: [mine], maxCost: 1 })
  expect(again.results.map((result) => result.status)).toEqual(["already_scored"])
  expect(ctx.judged).toHaveLength(1)

  await expect(
    admin.client.agent.scoreRuns(agent.id, { scorerID: "unpriced", runIDs: [mine], maxCost: 1 }),
  ).rejects.toThrow("price")
})
