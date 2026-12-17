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
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Id } from "@xone/contracts/id"

import { Password } from "../../src/auth/password"
import { Server } from "../../src/server"

const directory = await mkdtemp(path.join(tmpdir(), "xone-chat-e2e-"))
const config = await Config.load({ directory, env: { OPENAI_API_KEY: "sk-test" } })
const files = FileStore.memory()
const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: true })
const write = (filename: string, content: string) => ({
  calls: [{ name: "write_file", arguments: { filename, content } }],
})
const task = (description: string) => ({
  calls: [{ name: "task", arguments: { agent: "writer", description, prompt: description } }],
})
const scripted = ScriptedModel.create([
  write("résumé.md", "# Résumé\r\n"),
  task("First child"),
  write("first-child.md", "first"),
  { text: "First child done." },
  task("Second child"),
  write("second-child.md", "second"),
  { text: "Second child done." },
  { text: "Note written." },
]).model
const now = new Date().toISOString()
const identity = IdentityStore.memory()
await identity.createUser({
  id: Id.create("user"),
  email: "admin@example.com",
  name: "Admin",
  role: "admin",
  passwordHash: await Password.hash("chat-fixture-password"),
  disabled: false,
  createdAt: now,
  updatedAt: now,
})
const app = await Server.compose(config, {
  agents: AgentStore.memory(),
  registry: RegistryStore.memory(),
  identity,
  files,
  artifacts,
  runs: Store.memory(),
  model: {
    id: scripted.id,
    async generate(request) {
      const response = await scripted.generate(request)
      for (const call of response.message.toolCalls ?? []) if (call.name === "task") call.id = "reused_task_id"
      return response
    },
  },
})
const writer = await app.builder.agents.create(
  AgentSpec.Input.parse({ name: "writer", mode: "subagent", tools: [{ pack: "files" }] }),
)
if (!("spec" in writer)) throw new Error("The fixture writer did not compile")
const assistant = await app.builder.agents.create(
  AgentSpec.Input.parse({
    name: "assistant",
    tools: [{ pack: "files" }],
    subagents: [writer.spec.id],
  }),
)
if (!("spec" in assistant)) throw new Error("The fixture agent did not compile")
const server = Server.listen(app, { hostname: "127.0.0.1", port: Number(process.env.CHAT_FIXTURE_PORT ?? 3148) })
console.log(`Chat fixture ready: ${server.url.origin}`)

async function shutdown() {
  server.stop(true)
  await app.builder.close()
  await rm(directory, { recursive: true, force: true })
  process.exit(0)
}
process.once("SIGINT", shutdown)
process.once("SIGTERM", shutdown)
