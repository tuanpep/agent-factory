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
import type { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"
import { Toolbox } from "@xone/contracts/toolbox"

import { Password } from "../../src/auth/password"
import { Server } from "../../src/server"
import { startIdp } from "../lib/oidc-idp"

const directory = await mkdtemp(path.join(tmpdir(), "xone-chat-e2e-"))
const config = await Config.load({ directory })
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
const HOURS_PROMPT = "Answer questions about opening hours."
const suggestion = {
  name: "Returns helper",
  description: "Answers questions about returns",
  prompt: "Help customers with returns.",
  tools: ["list_files"],
  knowledgeBases: [],
  cases: [{ name: "Refund window", task: "How long do I have?", rubric: "", contains: "30", document: "", tool: "" }],
}
const now = new Date().toISOString()
const identity = IdentityStore.memory()
const adminID = Id.create("user")
await identity.createUser({
  id: adminID,
  email: "admin@example.com",
  name: "Admin",
  role: "admin",
  passwordHash: await Password.hash("chat-fixture-password"),
  disabled: false,
  createdAt: now,
  updatedAt: now,
})
// Studio's MCP sign-in tests set these: the site's own address, and a port for a single sign-on provider.
const origin = process.env.STUDIO_FIXTURE_ORIGIN
if (process.env.STUDIO_FIXTURE_IDP_PORT)
  startIdp({
    port: Number(process.env.STUDIO_FIXTURE_IDP_PORT),
    clientID: "studio-e2e",
    clientSecret: "studio-e2e-client-secret",
    signsIn: { subject: "sso-person", email: "sso@example.com", emailVerified: true, name: "Sso Person" },
  })
const app = await Server.compose(config, {
  newInstallMode: "observe",
  ...(origin
    ? {
        env: { XONE_PUBLIC_ORIGIN: origin },
        secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 9).toString("base64") } },
      }
    : {}),
  agents: AgentStore.memory(),
  registry: RegistryStore.memory(),
  identity,
  files,
  artifacts,
  runs: Store.memory(),
  model: {
    id: scripted.id,
    async generate(request) {
      // Studio's builder test drafts an agent from a description, apart from the scripted runs.
      if (request.outputSchema?.name === "agent_suggestion")
        return {
          message: { role: "assistant", content: JSON.stringify(suggestion) },
          finishReason: "stop",
          usage: { input: 1, output: 1, total: 2 },
        }
      if (request.messages.some((message) => message.content?.toString().includes(HOURS_PROMPT)))
        return {
          message: { role: "assistant", content: "We open at nine." },
          finishReason: "stop",
          usage: { input: 1, output: 1, total: 2 },
        }
      if (request.messages.some((message) => message.content?.toString().includes(suggestion.prompt)))
        return {
          message: { role: "assistant", content: "You have 30 days." },
          finishReason: "stop",
          usage: { input: 1, output: 1, total: 2 },
        }
      const response = await scripted.generate(request)
      for (const call of response.message.toolCalls ?? []) if (call.name === "task") call.id = "reused_task_id"
      return response
    },
  },
})
const actor: Auth.Actor = {
  id: adminID,
  email: "admin@example.com",
  name: "Admin",
  role: "admin",
}
const filesToolbox = await app.builder.toolboxes.create(
  Toolbox.Input.parse({
    name: "files",
    description: "Read local inputs and save downloadable artifacts.",
    prefix: "files",
    enabled: true,
    sources: [{ type: "native", tools: ["list_files", "read_file", "write_file"] }],
  }),
  actor,
)
if (!("detail" in filesToolbox)) throw new Error("The fixture files toolbox was not created")
const published = await app.builder.toolboxes.publish(filesToolbox.detail.id, {}, actor)
if (!published || !("detail" in published) || published.detail.publishedVersion === null)
  throw new Error("The fixture files toolbox was not published")
const filesRef = { toolbox: filesToolbox.detail.id, version: published.detail.publishedVersion }
const writer = await app.builder.agents.create(
  AgentSpec.Input.parse({ name: "writer", mode: "subagent", tools: [filesRef] }),
  actor,
)
if (!("spec" in writer)) throw new Error("The fixture writer did not compile")
const assistant = await app.builder.agents.create(
  AgentSpec.Input.parse({
    name: "assistant",
    tools: [filesRef],
    subagents: [writer.spec.id],
  }),
  actor,
)
if (!("spec" in assistant)) throw new Error("The fixture agent did not compile")
// Chat's personal agent test: someone who has never used Studio, in the one team allowed to make agents.
if (!origin) {
  const samID = Id.create("user")
  await identity.createUser({
    id: samID,
    email: "sam@example.com",
    name: "Sam",
    role: "contributor",
    passwordHash: await Password.hash("chat-fixture-password"),
    disabled: false,
    createdAt: now,
    updatedAt: now,
  })
  await app.builder.toolboxes.maintainers(filesToolbox.detail.id, { maintainers: [adminID], visibility: "org" }, actor)
  await app.builder.workspaces.joinDefault(samID, "viewer")
  const workspace = (await app.builder.workspaces.list(actor))[0]!
  const team = await app.builder.workspaces.createTeam(workspace.id, { name: "Pilot", grant: "viewer" }, actor)
  if (!("id" in team)) throw new Error("The fixture team was not created")
  await app.builder.workspaces.updateTeam(team.id, { members: [{ userID: samID, role: "member" }] }, actor)
  const settings = app.builder.settings.get()
  const allowed = await app.builder.settings.update(
    { ...settings, personalAgents: { ...settings.personalAgents, teams: [team.id] } },
    actor,
  )
  if ("errors" in allowed || "conflict" in allowed) throw new Error("The fixture could not allow personal agents")
}
// Studio's Admin tests need a builder and a workspace admin. Chat leaves this unset, so isolation stays off there.
if (origin) {
  const passwordHash = await Password.hash("chat-fixture-password")
  const builderID = Id.create("user")
  const workspaceAdminID = Id.create("user")
  await identity.createUser({
    id: builderID,
    email: "builder@example.com",
    name: "Builder",
    role: "contributor",
    passwordHash,
    disabled: false,
    createdAt: now,
    updatedAt: now,
  })
  await identity.createUser({
    id: workspaceAdminID,
    email: "workspace-admin@example.com",
    name: "Workspace Admin",
    role: "contributor",
    passwordHash,
    disabled: false,
    createdAt: now,
    updatedAt: now,
  })
  // A builder shares the files toolbox's tools, and picks a model provider when drafting.
  await app.builder.toolboxes.maintainers(
    filesToolbox.detail.id,
    { maintainers: [adminID as never], visibility: "org" },
    actor,
  )
  const provider = await app.builder.providers.create(
    { name: "fixture", models: ["fixture-model"], apiKey: "not-a-real-key" },
    actor,
  )
  if (!("provider" in provider)) throw new Error(`The fixture provider was not created: ${JSON.stringify(provider)}`)
  const current = app.builder.settings.get()
  const saved = await app.builder.settings.update({ ...current, workspaces: { enforce: true } }, actor)
  if ("errors" in saved || "conflict" in saved) throw new Error("The fixture could not turn on workspace isolation")
  await app.builder.workspaces.joinDefault(builderID, "builder")
  await app.builder.workspaces.joinDefault(workspaceAdminID, "admin")
  await seedPromotion(workspaceAdminID)
}
const server = Server.listen(app, { hostname: "127.0.0.1", port: Number(process.env.CHAT_FIXTURE_PORT ?? 3148) })
console.log(`Chat fixture ready: ${server.url.origin}`)

/** A personal agent waiting to be shared, for Studio's promotion test. */
async function seedPromotion(creatorID: string) {
  const [workspace] = await app.builder.workspaces.list(actor)
  const team = await app.builder.workspaces.createTeam(workspace!.id, { name: "Pilot", grant: "viewer" }, actor)
  await app.builder.workspaces.updateTeam(
    team!.id,
    { members: [{ userID: Id.User.parse(creatorID), role: "member" }] },
    actor,
  )
  const settings = app.builder.settings.get()
  await app.builder.settings.update({ ...settings, personalAgents: { ...settings.personalAgents, teams: [Id.Team.parse(team!.id)] } }, actor)
  const creator: Auth.Actor = {
    id: creatorID as Auth.Actor["id"],
    email: "workspace-admin@example.com",
    name: "Workspace Admin",
    role: "contributor",
  }
  const saved = await app.builder.agents.createPersonal(
    AgentSpec.Input.parse({ name: "Opening hours helper", prompt: HOURS_PROMPT }),
    creator,
  )
  if (!("spec" in saved)) throw new Error("The fixture personal agent did not compile")
  const submitted = await app.builder.promotions.submit(
    saved.spec.id,
    {
      audience: { kind: "company" },
      ownerID: Id.User.parse(creatorID),
      name: "Opening hours helper",
      purpose: "Tell people when the office is open.",
    },
    creator,
  )
  if (!submitted || !("id" in submitted)) throw new Error("The fixture promotion was not submitted")
}

async function shutdown() {
  server.stop(true)
  await app.builder.close()
  await rm(directory, { recursive: true, force: true })
  process.exit(0)
}
process.once("SIGINT", shutdown)
process.once("SIGTERM", shutdown)
