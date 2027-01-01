/**
 * A published version runs what it was published with. Every case changes something mutable after publishing and
 * looks at what a new run of that version is actually given.
 */
import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Registry } from "@xone/contracts/registry"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { ProviderStore } from "../src/provider-store"
import { RegistryStore } from "../src/registry-store"
import { adminActor, nativeInput, publishNative } from "./lib/native"

const item = (input: object) => Registry.Input.parse(input)
const spec = (input: object) => AgentSpec.Input.parse(input)

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-release-"))
  const config = await Config.load({ directory })
  const scripted = ScriptedModel.create(Array.from({ length: 20 }, () => ({ text: "Done." })))
  const builder = await Builder.create(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    files: FileStore.memory(),
    runs: Store.memory(),
    env: {},
    native: { workspaceDir: path.join(directory, "workspace") },
    model: scripted.model,
    providers: ProviderStore.memory(),
    secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 1).toString("base64") } },
  })
  return {
    builder,
    scripted,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

type Context = Awaited<ReturnType<typeof setup>>

async function created(builder: Builder.Info, input: object) {
  const saved = await builder.registry.create(item(input))
  if (!("item" in saved)) throw new Error(JSON.stringify(saved))
  return saved.item
}

async function agent(builder: Builder.Info, input: object) {
  const saved = await builder.agents.create(spec(input), adminActor)
  if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
  return saved.spec
}

/** Saves a new body of a prompt and moves `production` to it. */
async function move(builder: Builder.Info, id: string, input: object) {
  const current = builder.registry.get(id)!
  const saved = await builder.registry.update(id, { ...item(input), revision: current.revision! })
  if (!saved || !("item" in saved)) throw new Error(JSON.stringify(saved))
}

/** Runs the agent once and returns the system prompt the model was given. */
async function system(ctx: Context, agentID: string, version?: number) {
  const before = ctx.scripted.requests.length
  await ctx.builder.engine.run({ task: "go", agentID, ...(version === undefined ? {} : { version }) })
  return ctx.scripted.requests[before]!.messages.find((message) => message.role === "system")!.content as string
}

const block = (body: string) => ({ kind: "prompt", name: "tone", spec: { body } })

describe("a published version", () => {
  test("keeps its prompt block when the block's production label moves", async () => {
    await using ctx = await setup()
    const tone = await created(ctx.builder, block("FIRST-TONE"))
    const clerk = await agent(ctx.builder, { name: "clerk", prompts: [tone.id] })
    await move(ctx.builder, tone.id, block("SECOND-TONE"))

    expect(await system(ctx, clerk.id)).toContain("FIRST-TONE")
    expect(ctx.builder.agents.release(clerk.id, 1)?.manifest.agent.parts).toMatchObject([
      { kind: "prompt", id: tone.id, version: 1 },
    ])
  })

  test("keeps its subagent's version when the child's label moves", async () => {
    await using ctx = await setup()
    const child = await agent(ctx.builder, { name: "child", prompt: "one", mode: "subagent" })
    const parent = await agent(ctx.builder, { name: "parent", subagents: [child.id] })
    await ctx.builder.agents.update(child.id, {
      ...spec({ name: "child", prompt: "two", mode: "subagent" }),
      revision: 1,
    })

    expect(ctx.builder.engine.agents.get(parent.id)?.children?.[0]?.prompt).toContain("one")
  })

  test("keeps its step limit when the platform default changes", async () => {
    await using ctx = await setup()
    const clerk = await agent(ctx.builder, { name: "clerk" })
    const settings = ctx.builder.settings.get()
    await ctx.builder.settings.update({ ...settings, maxSteps: settings.maxSteps + 5 })

    expect(ctx.builder.engine.agents.get(clerk.id)?.maxSteps).toBe(settings.maxSteps)
  })

  test("keeps the toolbox build a version range resolved to", async () => {
    await using ctx = await setup()
    const clock = await publishNative(ctx.builder, { name: "clock", tools: ["get_current_time"] })
    const clerk = await agent(ctx.builder, { name: "clerk", tools: [{ toolbox: clock.id, version: "^0.1" }] })
    const changed = nativeInput({ name: "clock", tools: ["get_current_time"], description: "Changed." })
    await ctx.builder.toolboxes.update(clock.id, changed, adminActor)
    const next = await ctx.builder.toolboxes.publish(clock.id, {}, adminActor)
    if (!next || !("detail" in next)) throw new Error(JSON.stringify(next))

    expect(ctx.builder.engine.agents.get(clerk.id)?.tools[0]?.pin?.toolboxVersion).toBe(clock.version)
  })

  test("keeps a referenced item from being removed after the draft drops it", async () => {
    await using ctx = await setup()
    const tone = await created(ctx.builder, block("FIRST-TONE"))
    const clerk = await agent(ctx.builder, { name: "clerk", prompts: [tone.id] })
    await ctx.builder.agents.saveDraft(clerk.id, { ...spec({ name: "clerk" }) }, adminActor)

    expect(await ctx.builder.registry.remove(tone.id)).toMatchObject({ errors: [{ path: ["id"] }] })
    expect(await system(ctx, clerk.id)).toContain("FIRST-TONE")
  })

  test("publishing again after a dependency moved makes a new version with a new digest", async () => {
    await using ctx = await setup()
    const tone = await created(ctx.builder, block("FIRST-TONE"))
    const clerk = await agent(ctx.builder, { name: "clerk", prompts: [tone.id] })
    const digest = (version: number) => ctx.builder.agents.release(clerk.id, version)!.digest

    expect(await ctx.builder.agents.publish(clerk.id, {}, adminActor)).toMatchObject({ version: { version: 1 } })
    await move(ctx.builder, tone.id, block("SECOND-TONE"))
    expect(await ctx.builder.agents.publish(clerk.id, {}, adminActor)).toMatchObject({ version: { version: 2 } })
    expect(digest(2)).not.toBe(digest(1))
    expect(await system(ctx, clerk.id)).toContain("SECOND-TONE")
    expect(await system(ctx, clerk.id, 1)).toContain("FIRST-TONE")

    // The same pinned inputs again are the same evidence identity, whatever the version number.
    await move(ctx.builder, tone.id, block("FIRST-TONE"))
    await ctx.builder.registry.promote(tone.id, "production", { version: 1 }, adminActor)
    expect(await ctx.builder.agents.publish(clerk.id, {}, adminActor)).toMatchObject({ version: { version: 3 } })
    expect(digest(3)).toBe(digest(1))
  })

  test("is refused with a delegation cycle, and publishes nothing", async () => {
    await using ctx = await setup()
    const first = await agent(ctx.builder, { name: "first", mode: "all" })
    const second = await agent(ctx.builder, { name: "second", mode: "all", subagents: [first.id] })
    await ctx.builder.agents.saveDraft(first.id, { ...spec({ name: "first", mode: "all", subagents: [second.id] }) })

    const published = await ctx.builder.agents.publish(first.id, {}, adminActor)
    expect(published).toMatchObject({ errors: [{ path: ["subagents", 0] }] })
    expect(await ctx.builder.agents.versions(first.id)).toHaveLength(1)
  })

  test("is refused with a missing dependency, and publishes nothing", async () => {
    await using ctx = await setup()
    const clerk = await agent(ctx.builder, { name: "clerk" })
    const missing = "grd_00000000-0000-7000-8000-000000000099"
    const saved = await ctx.builder.agents.update(clerk.id, {
      ...spec({ name: "clerk", prompt: "new", guardrails: [missing] }),
      revision: 1,
    })

    expect(saved).toMatchObject({ errors: [{ path: ["guardrails", 0] }] })
    expect(await ctx.builder.agents.versions(clerk.id)).toHaveLength(1)
    expect(ctx.builder.agents.get(clerk.id)?.spec.prompt).toBe("")
  })
})

test("an export of a released version locks what it was published with", async () => {
  await using ctx = await setup()
  const tone = await created(ctx.builder, block("FIRST-TONE"))
  const clerk = await agent(ctx.builder, { name: "clerk", prompts: [tone.id] })
  await move(ctx.builder, tone.id, block("SECOND-TONE"))

  const exported = await ctx.builder.agents.export(clerk.id, { version: 1, lock: "true" }, adminActor)
  expect(exported).toMatchObject({ manifest: { lock: [{ kind: "prompt", name: "tone", version: 1 }] } })
})

test("a test result names what it ran against, and a changed dependency gives another identity", async () => {
  await using ctx = await setup()
  const tone = await created(ctx.builder, block("FIRST-TONE"))
  const clerk = await agent(ctx.builder, { name: "clerk", prompts: [tone.id] })
  const saved = await ctx.builder.agentTests.create(clerk.id, {
    name: "answers",
    task: "go",
    assertions: [{ type: "finished_ok" }],
  })
  if (!saved || "errors" in saved) throw new Error(JSON.stringify(saved))
  const run = async (agent: { draft: true } | { version: number }) => {
    const result = await ctx.builder.agentTests.run(clerk.id, { caseID: saved.id, candidate: { agent } })
    if (!result || "errors" in result) throw new Error(JSON.stringify(result))
    return result
  }
  const release = ctx.builder.agents.release(clerk.id, 1)!

  const draft = await run({ draft: true })
  const published = await run({ version: 1 })
  // Equal content still stays two targets; the digest is what a later comparison reads.
  expect(draft.identity).toMatchObject({ target: { kind: "draft", revision: 1 }, digest: release.digest })
  expect(published.identity).toMatchObject({ target: { kind: "version", version: 1 }, digest: release.digest })

  await move(ctx.builder, tone.id, block("SECOND-TONE"))
  expect((await run({ draft: true })).identity?.digest).not.toBe(release.digest)
  expect((await run({ version: 1 })).identity?.digest).toBe(release.digest)
  expect(ctx.scripted.requests.at(-1)!.messages[0]!.content).toContain("FIRST-TONE")
})

test("a run already accepted is recovered from its release, and a later settings deny still applies", async () => {
  await using ctx = await setup()
  const clock = await publishNative(ctx.builder, { name: "clock", tools: ["get_current_time"] })
  const tone = await created(ctx.builder, block("FIRST-TONE"))
  const clerk = await agent(ctx.builder, {
    name: "clerk",
    prompts: [tone.id],
    tools: [{ toolbox: clock.id, version: clock.version }],
  })
  const outcome = await ctx.builder.engine.run({ task: "go", agentID: clerk.id })
  const stored = (await ctx.builder.engine.store.get(outcome.runID))!

  await move(ctx.builder, tone.id, block("SECOND-TONE"))
  await ctx.builder.agents.publish(clerk.id, {}, adminActor)
  const settings = ctx.builder.settings.get()
  await ctx.builder.settings.update({ ...settings, permission: { get_current_time: "deny" } })

  const recovered = await ctx.builder.engine.agents.recover!(stored)
  expect(recovered).toMatchObject({ permission: { get_current_time: "deny" } })
  expect(recovered && "prompt" in recovered && recovered.prompt).toContain("FIRST-TONE")
  expect(ctx.builder.engine.agents.get(clerk.id)?.permission).toMatchObject({ get_current_time: "deny" })
})

test("a release keeps the model it resolved, and holds no key", async () => {
  await using ctx = await setup()
  const saved = await ctx.builder.providers.create({ name: "lab", models: ["first"], apiKey: "sk-release-test-key" })
  if (!("provider" in saved)) throw new Error(JSON.stringify(saved))
  const clerk = await agent(ctx.builder, { name: "clerk", provider: saved.provider.id })
  await ctx.builder.providers.update(saved.provider.id, {
    name: "lab",
    models: ["second", "first"],
    revision: saved.provider.revision,
  })

  expect(ctx.builder.engine.agents.get(clerk.id)?.model).toBe("first")
  const release = ctx.builder.agents.release(clerk.id, 1)!
  expect(release.manifest.agent.model).toMatchObject({ provider: saved.provider.id, model: "first" })
  expect(JSON.stringify(release)).not.toContain("sk-release-test-key")
})

test("neither a guardrail edit nor a label move changes a published agent until it is published again", async () => {
  await using ctx = await setup()
  const guard = (pattern: string) => ({
    kind: "guardrail",
    name: "own",
    spec: { type: "pattern", words: [pattern], action: "block", stages: ["input"] },
  })
  const own = await created(ctx.builder, guard("FIRST"))
  const clerk = await agent(ctx.builder, { name: "clerk", guardrails: [own.id] })
  const status = async (task: string) => (await ctx.builder.engine.run({ task, agentID: clerk.id })).status

  await move(ctx.builder, own.id, guard("SECOND"))
  expect(await status("FIRST")).toBe("blocked")
  expect(await status("SECOND")).toBe("completed")

  // Moving production back and forth moves the label and nothing else.
  const live = () => ctx.builder.registry.get(own.id)!.labels!.production!
  for (const version of [1, 2, 1].filter((target) => target !== live())) {
    await ctx.builder.registry.promote(own.id, "production", { version, expectedVersion: live() }, adminActor)
    expect(await status("FIRST")).toBe("blocked")
    expect(await status("SECOND")).toBe("completed")
  }

  // Publishing the agent again is what picks up the guardrail's latest version, whatever its labels say.
  await ctx.builder.agents.publish(clerk.id, {}, adminActor)
  expect(await status("FIRST")).toBe("completed")
  expect(await status("SECOND")).toBe("blocked")
})

test("a release keeps its guardrail version, and a guardrail added to the platform still applies", async () => {
  await using ctx = await setup()
  const guard = (name: string, pattern: string) => ({
    kind: "guardrail",
    name,
    spec: { type: "pattern", words: [pattern], action: "block", stages: ["input"] },
  })
  const own = await created(ctx.builder, guard("own", "FORBIDDEN"))
  const clerk = await agent(ctx.builder, { name: "clerk", guardrails: [own.id] })
  await move(ctx.builder, own.id, guard("own", "OTHER"))
  const status = async (task: string) => (await ctx.builder.engine.run({ task, agentID: clerk.id })).status

  expect(await status("FORBIDDEN")).toBe("blocked")
  expect(await status("OTHER")).toBe("completed")

  const added = await created(ctx.builder, guard("added", "SECRET"))
  const settings = ctx.builder.settings.get()
  await ctx.builder.settings.update({ ...settings, guardrails: [added.id] })
  expect(await status("SECRET")).toBe("blocked")
})
