import { expect, test } from "bun:test"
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

import { Server } from "../src/server"
import { adminSession } from "./lib/client"

async function withServer(run: (context: Awaited<ReturnType<typeof open>>) => Promise<void>) {
  const ctx = await open()
  try {
    await run(ctx)
  } finally {
    ctx.server.stop(true)
    await ctx.builder.close()
    await rm(ctx.directory, { recursive: true, force: true })
  }
}

async function open() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-config-revision-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 1).toString("base64") } },
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model: ScriptedModel.create([]).model,
  })
  const server = Server.listen(application, { port: 0 })
  const admin = await adminSession(server.url.origin, identity)
  return { server, builder: application.builder, directory, admin }
}

test("agent update requires a revision and refuses a stale one in the same process", async () => {
  await withServer(async ({ admin }) => {
    const created = await admin.client.agent.create({ name: "shared-editor", prompt: "First." })
    const detail = await admin.client.agent.get(created.id)
    expect(detail.revision).toBe(1)

    const missing = await admin.client.agent
      .update(created.id, { ...detail.spec, prompt: "Without revision." } as never)
      .catch((cause: unknown) => cause)
    expect(missing).toMatchObject({ status: 400 })

    await admin.client.agent.update(created.id, {
      ...detail.spec,
      prompt: "Second.",
      revision: detail.revision,
    })
    const stale = await admin.client.agent
      .update(created.id, { ...detail.spec, prompt: "Stale.", revision: detail.revision } as never)
      .catch((cause: unknown) => cause)
    expect(stale).toMatchObject({ status: 409 })
    expect((await admin.client.agent.get(created.id)).spec.prompt).toBe("Second.")
  })
})

test("other config updates use the client's revision instead of the builder's in-memory revision", async () => {
  await withServer(async ({ admin }) => {
    const provider = await admin.client.provider.create({
      name: "shared-provider",
      models: ["model-1"],
      apiKey: "sk-shared-provider-key",
    })
    await admin.client.provider.update(provider.id, { name: "shared-provider", models: ["model-2"], revision: 1 })
    const staleProvider = await admin.client.provider
      .update(provider.id, { name: "shared-provider", models: ["model-3"], revision: 1 })
      .catch((cause: unknown) => cause)
    expect(staleProvider).toMatchObject({ status: 409 })
    expect((await admin.client.provider.get(provider.id)).models).toEqual(["model-2"])

    const prompt = await admin.client.registry.create({ kind: "prompt", name: "shared", spec: { body: "One." } })
    await admin.client.registry.update(prompt.id, {
      kind: "prompt",
      name: "shared",
      spec: { body: "Two." },
      revision: 1,
    })
    const stalePrompt = await admin.client.registry
      .update(prompt.id, { kind: "prompt", name: "shared", spec: { body: "Three." }, revision: 1 })
      .catch((cause: unknown) => cause)
    expect(stalePrompt).toMatchObject({ status: 409 })
    expect((await admin.client.registry.get(prompt.id)).spec).toEqual({ body: "Two." })

    const settings = await admin.client.settings.get()
    await admin.client.settings.update({ ...settings, maxSteps: 4 })
    const staleSettings = await admin.client.settings
      .update({ ...settings, maxSteps: 7 })
      .catch((cause: unknown) => cause)
    expect(staleSettings).toMatchObject({ status: 409 })
    expect((await admin.client.settings.get()).maxSteps).toBe(4)

    const policy = await admin.client.registry.create({
      kind: "policy",
      name: "shared-ceiling",
      spec: { rules: { "*": "ask" } },
    })
    const ceiling = await admin.client.settings.ceiling()
    await admin.client.settings.setCeiling({ policyID: policy.id, revision: ceiling.revision })
    const staleCeiling = await admin.client.settings
      .setCeiling({ policyID: null, revision: ceiling.revision })
      .catch((cause: unknown) => cause)
    expect(staleCeiling).toMatchObject({ status: 409 })
    expect((await admin.client.settings.ceiling()).policyID).toBe(policy.id)

    const preferences = await admin.client.settings.preferences()
    await admin.client.settings.updatePreferences({
      pinnedAgentIDs: ["agt_00000000-0000-7000-8000-000000000001"],
      revision: preferences.revision,
    })
    const stalePreferences = await admin.client.settings
      .updatePreferences({ pinnedAgentIDs: [], revision: preferences.revision })
      .catch((cause: unknown) => cause)
    expect(stalePreferences).toMatchObject({ status: 409 })
    expect((await admin.client.settings.preferences()).pinnedAgentIDs).toHaveLength(1)

    const secret = await admin.client.secret.put("SHARED_TOKEN", { value: "first-secret-value" })
    await admin.client.secret.put("SHARED_TOKEN", { value: "second-secret-value", revision: secret.revision })
    const staleSecret = await admin.client.secret
      .put("SHARED_TOKEN", { value: "stale-secret-value", revision: secret.revision })
      .catch((cause: unknown) => cause)
    expect(staleSecret).toMatchObject({ status: 409 })
  })
})

test("registry items lists every item in full to signed-in callers only", async () => {
  await withServer(async ({ admin, server }) => {
    const prompt = await admin.client.registry.create({ kind: "prompt", name: "tone", spec: { body: "Calm." } })
    const skill = await admin.client.registry.create({ kind: "skill", name: "search", spec: { body: "Search." } })

    expect(await admin.client.registry.items()).toEqual([
      await admin.client.registry.get(prompt.id),
      await admin.client.registry.get(skill.id),
    ])
    expect((await fetch(`${server.url.origin}/api/registry-items`)).status).toBe(401)
  })
})
