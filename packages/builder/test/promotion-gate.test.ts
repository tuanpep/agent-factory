import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import type { Auth } from "@xone/contracts/auth"
import { Registry } from "@xone/contracts/registry"
import { Settings } from "@xone/contracts/settings"

import { AgentStore } from "../src/agent-store"
import { AgentTestStore } from "../src/agent-test-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { RegistryStore } from "../src/registry-store"
import { adminActor } from "./lib/native"

async function setup(script: ScriptedModel.Reply[] = []) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-promotion-gate-"))
  const config = await Config.load({ directory })
  const registry = RegistryStore.memory()
  await registry.setSettings(
    Settings.Info.parse({
      permission: { "*": "allow" },
    }),
    (await registry.state()).settings.revision,
  )
  const builder = await Builder.create(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry,
    files: FileStore.memory(),
    runs: Store.memory(),
    agentTests: AgentTestStore.memory(),
    env: {},
    native: { workspaceDir: path.join(directory, "workspace") },
    model: ScriptedModel.create(script).model,
  })
  const settings = builder.settings.get()
  await builder.settings.update({ ...settings, registry: { ...settings.registry, autoPromote: false } })
  return {
    builder,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

async function createdItem(builder: Builder.Info, input: object) {
  const saved = await builder.registry.create(Registry.Input.parse(input))
  if (!("item" in saved)) throw new Error(JSON.stringify(saved))
  return saved.item
}

describe("promotion gate on labels", () => {
  test("requireTests refuses promote on a failing follower case and admin override ships with audit", async () => {
    // First reply fails the assertion; override path still needs a model reply for the re-run after gate bypass.
    await using ctx = await setup([{ text: "wrong answer" }, { text: "still wrong" }])

    const skill = await createdItem(ctx.builder, {
      kind: "skill",
      name: "refunds",
      description: "How to refund.",
      spec: { body: "Always confirm the order id." },
    })
    const v1 = (await ctx.builder.registry.versions(skill.id))![0]!.version
    await ctx.builder.registry.promote(skill.id, "production", { version: v1 }, adminActor)

    const updated = await ctx.builder.registry.update(
      skill.id,
      Registry.Input.parse({
        kind: "skill",
        name: "refunds",
        description: "How to refund.",
        spec: { body: "Candidate body for version two." },
      }),
    )
    if (!updated || !("item" in updated)) throw new Error(JSON.stringify(updated))
    const v2 = (await ctx.builder.registry.versions(skill.id))!.at(-1)!.version
    expect(v2).toBeGreaterThan(v1)

    const agent = await ctx.builder.agents.create(
      AgentSpec.Input.parse({ name: "cashier", prompt: "Help with orders.", skills: [skill.id] }),
      adminActor,
    )
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent))

    const testCase = await ctx.builder.agentTests.create(agent.spec.id, {
      name: "refund-ok",
      task: "Refund order 42",
      assertions: [{ type: "finished_ok" }, { type: "answer_contains", text: "refunded" }],
    })
    if (!testCase || "errors" in testCase) throw new Error(JSON.stringify(testCase))

    const gate = await ctx.builder.registry.labelGate(skill.id, "production", { requireTests: true }, adminActor)
    expect(gate).toEqual({ requireTests: true })
    expect(await ctx.builder.registry.getLabelGate(skill.id, "production")).toEqual({ requireTests: true })

    const beforeBlocked = await ctx.builder.registry.releases(skill.id)
    const blocked = await ctx.builder.registry.promote(
      skill.id,
      "production",
      { version: v2, reason: "Ship candidate" },
      adminActor,
    )
    expect(blocked).toMatchObject({
      errors: expect.arrayContaining([
        expect.objectContaining({
          path: expect.arrayContaining(["gate"]),
          message: expect.stringMatching(/require|test|fail/i),
        }),
      ]),
    })
    expect((ctx.builder.registry.get(skill.id) as { labels?: Record<string, number> }).labels?.production).toBe(v1)
    expect(await ctx.builder.registry.releases(skill.id)).toEqual(beforeBlocked)

    const maintainer: Auth.Actor = {
      id: "usr_00000000-0000-7000-8000-000000000002",
      email: "maintainer@test.local",
      name: "Maintainer",
      role: "contributor",
    }
    await ctx.builder.registry.maintainers(skill.id, { maintainers: [maintainer.id] }, adminActor)
    await expect(
      ctx.builder.registry.promote(
        skill.id,
        "production",
        { version: v2, override: { reason: "Self-approve the failing gate" } },
        maintainer,
      ),
    ).rejects.toThrow("Only an admin may override a failing label gate")
    expect((ctx.builder.registry.get(skill.id) as { labels?: Record<string, number> }).labels?.production).toBe(v1)
    expect(await ctx.builder.registry.releases(skill.id)).toEqual(beforeBlocked)

    const shipped = await ctx.builder.registry.promote(
      skill.id,
      "production",
      {
        version: v2,
        override: { reason: "  Hotfix after failed gate  " },
      },
      adminActor,
    )
    expect(shipped).toMatchObject({
      item: expect.objectContaining({
        id: skill.id,
        labels: expect.objectContaining({ production: v2 }),
      }),
    })
    expect((ctx.builder.registry.get(skill.id) as { labels?: Record<string, number> }).labels?.production).toBe(v2)

    const audit = await ctx.builder.registry.releases(skill.id)
    expect(audit).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          itemID: skill.id,
          action: "promoted",
          label: "production",
          to: v2,
          reason: "Hotfix after failed gate",
          override: true,
          actor: adminActor.id,
        }),
      ]),
    )
  })

  test("requireTests allows promote when every follower case passes", async () => {
    await using ctx = await setup([{ text: "Order 42 is refunded." }])
    const skill = await createdItem(ctx.builder, {
      kind: "skill",
      name: "ok-skill",
      description: "Guide.",
      spec: { body: "Body one." },
    })
    const v1 = (await ctx.builder.registry.versions(skill.id))![0]!.version
    await ctx.builder.registry.promote(skill.id, "production", { version: v1 }, adminActor)
    await ctx.builder.registry.update(
      skill.id,
      Registry.Input.parse({
        kind: "skill",
        name: "ok-skill",
        description: "Guide.",
        spec: { body: "Body two." },
      }),
    )
    const v2 = (await ctx.builder.registry.versions(skill.id))!.at(-1)!.version
    const agent = await ctx.builder.agents.create(
      AgentSpec.Input.parse({ name: "ok-agent", prompt: "Help.", skills: [skill.id] }),
      adminActor,
    )
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
    const testCase = await ctx.builder.agentTests.create(agent.spec.id, {
      name: "ok",
      task: "Refund",
      assertions: [{ type: "finished_ok" }, { type: "answer_contains", text: "refunded" }],
    })
    if (!testCase || "errors" in testCase) throw new Error(JSON.stringify(testCase))

    await ctx.builder.registry.labelGate(skill.id, "production", { requireTests: true }, adminActor)
    const result = await ctx.builder.registry.promote(skill.id, "production", { version: v2 }, adminActor)
    expect(result).toMatchObject({ item: { labels: { production: v2 } } })
    const audit = await ctx.builder.registry.releases(skill.id)
    const promoted = audit?.find(
      (entry) => entry.action === "promoted" && entry.label === "production" && entry.to === v2,
    )
    expect(promoted).toBeDefined()
    expect(promoted).not.toHaveProperty("override")
  })

  test("without requireTests, promote moves the label even when cases would fail", async () => {
    await using ctx = await setup([{ text: "nope" }])
    const skill = await createdItem(ctx.builder, {
      kind: "skill",
      name: "ungated",
      description: "Guide.",
      spec: { body: "Body." },
    })
    const v1 = (await ctx.builder.registry.versions(skill.id))![0]!.version
    await ctx.builder.registry.promote(skill.id, "production", { version: v1 }, adminActor)
    await ctx.builder.registry.update(
      skill.id,
      Registry.Input.parse({
        kind: "skill",
        name: "ungated",
        description: "Guide.",
        spec: { body: "Body two." },
      }),
    )
    const v2 = (await ctx.builder.registry.versions(skill.id))!.at(-1)!.version
    const agent = await ctx.builder.agents.create(
      AgentSpec.Input.parse({ name: "ungated-agent", prompt: "Help.", skills: [skill.id] }),
      adminActor,
    )
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
    await ctx.builder.agentTests.create(agent.spec.id, {
      name: "would-fail",
      task: "Go",
      assertions: [{ type: "answer_contains", text: "refunded" }],
    })

    expect(await ctx.builder.registry.getLabelGate(skill.id, "production")).toEqual({ requireTests: false })
    const result = await ctx.builder.registry.promote(skill.id, "production", { version: v2 }, adminActor)
    expect(result).toMatchObject({ item: { labels: { production: v2 } } })
  })
})
