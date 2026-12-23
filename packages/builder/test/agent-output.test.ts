import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { Hash } from "../src/hash"
import { ProviderStore } from "../src/provider-store"
import { RegistryStore } from "../src/registry-store"
import { ToolboxStore } from "../src/toolbox-store"
import { adminActor } from "./lib/native"

const output = {
  schema: {
    type: "object",
    properties: {
      amount: { type: "number" },
      decision: { type: "string", enum: ["approve", "reject"] },
    },
    required: ["amount", "decision"],
    additionalProperties: false,
  },
  files: [{ name: "review.md", mediaType: "text/markdown", required: true }],
}

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-agent-output-"))
  const builder = await Builder.create(await Config.load({ directory }), {
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    files: FileStore.memory(),
    providers: ProviderStore.memory(),
    secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 3).toString("base64") } },
    toolboxes: ToolboxStore.memory(),
    env: {},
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

async function created(builder: Builder.Info, input: object) {
  const saved = await builder.agents.create(AgentSpec.Input.parse(input), adminActor)
  if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
  return saved.spec
}

async function savedDraft(builder: Builder.Info, id: string, input: object) {
  const saved = await builder.agents.saveDraft(id, AgentSpec.SaveDraftInput.parse(input), adminActor)
  if (!saved || !("draft" in saved)) throw new Error(JSON.stringify(saved))
  return saved.draft
}

async function published(builder: Builder.Info, id: string) {
  const result = await builder.agents.publish(id, {}, adminActor)
  if (!result || !("version" in result)) throw new Error(JSON.stringify(result))
  return result.version
}

async function exported(builder: Builder.Info, id: string, version?: number) {
  const result = await builder.agents.export(id, version === undefined ? {} : { version }, adminActor)
  if (!result || !("manifest" in result)) throw new Error(JSON.stringify(result))
  return result.manifest as Record<string, unknown>
}

test("a declared result and required file reach the compiled agent through draft save and publish", async () => {
  await using ctx = await setup()
  const agent = await created(ctx.builder, { name: "expenses" })
  const draft = await savedDraft(ctx.builder, agent.id, { name: "expenses", io: { output } })
  expect(draft.spec.io?.output).toEqual(output)

  const version = await published(ctx.builder, agent.id)
  expect(version.spec.io?.output).toEqual(output)
  expect(ctx.builder.engine.agents.get(agent.id)?.output).toEqual(output)
})

// Not run by default and currently failing: the agent manifest (`Manifest.AgentInfo`) has no `io`, so export drops the
// declarations and import cannot restore them. Turn into `test` once the manifest carries `io`.
test.todo("a declared result and required file survive export and import", async () => {
  await using ctx = await setup()
  const agent = await created(ctx.builder, { name: "expenses", io: { output } })
  const manifest = await exported(ctx.builder, agent.id)
  const imported = await ctx.builder.agents.import({ manifest: { ...manifest, name: "expenses-copy" } }, adminActor)
  if (!imported || !("spec" in imported)) throw new Error(JSON.stringify(imported))
  expect(imported.spec.io?.output).toEqual(output)

  const version = await published(ctx.builder, imported.spec.id)
  expect(ctx.builder.engine.agents.get(imported.spec.id)?.output).toEqual(output)
  expect(await exported(ctx.builder, imported.spec.id, version.version)).toHaveProperty("io.output", output)
})

test("an unchanged legacy spec keeps its hash", async () => {
  // Pinned so that a default added to a stored declaration shows up as a changed hash.
  const stored = AgentSpec.Info.parse({
    id: "agt_00000000-0000-7000-8000-000000000001",
    name: "legacy",
    io: { output: { schema: { type: "object" }, files: [{ name: "review.md" }] } },
  })
  expect(Hash.agent(stored)).toBe("6b405c95f8ceabec40dce1d19138fb75f9cff7c92a8f9f814f99204192b12894")

  await using ctx = await setup()
  const agent = await created(ctx.builder, { name: "legacy", io: stored.io })
  const first = await published(ctx.builder, agent.id)
  const { id: _, ...input } = agent
  const draft = await savedDraft(ctx.builder, agent.id, input)
  expect(draft.hash).toBe(first.hash)
  expect(draft.spec.io).toStrictEqual(stored.io)
  expect(await published(ctx.builder, agent.id)).toMatchObject({ version: first.version, hash: first.hash })
})
