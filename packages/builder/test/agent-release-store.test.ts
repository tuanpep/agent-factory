import { SQL } from "bun"
import { describe, expect, test } from "bun:test"

import { Migrations } from "@xone/agent/store/migrations"
import { AgentRelease } from "@xone/contracts/agent-release"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { AgentTemplate } from "@xone/contracts/agent-template"
import { Id } from "@xone/contracts/id"
import { Release } from "@xone/contracts/release"
import { Settings } from "@xone/contracts/settings"

import { tmpDatabase, url } from "../../agent/test/lib/postgres"
import { AgentStore } from "../src/agent-store"
import { PostgresAgentStore } from "../src/agent-store/postgres"
import { Hash } from "../src/hash"

if (!url) console.log("Skipping the PostgreSQL agent release store tests: XONE_TEST_DATABASE_URL is not set")

const adapters: [string, boolean, () => Promise<AgentStore.Store & AsyncDisposable>][] = [
  [
    "memory",
    false,
    async () => {
      const store = AgentStore.memory()
      return { ...store, [Symbol.asyncDispose]: () => store.close() }
    },
  ],
  [
    "postgres",
    !url,
    async () => {
      const database = await tmpDatabase()
      const store = await PostgresAgentStore.open(database.url)
      return {
        ...store,
        [Symbol.asyncDispose]: async () => {
          await store.close()
          await database[Symbol.asyncDispose]()
        },
      }
    },
  ],
]

/** A minimal release for a spec: what the store holds is opaque to it, apart from the root hash. */
const releaseFor = (spec: AgentSpec.Info) => {
  const settings = Settings.Info.parse({ webhooks: [] })
  const manifest = Release.Manifest.parse({
    compiler: Release.COMPILER,
    agent: {
      agentID: spec.id,
      hash: Hash.agent(spec),
      model: { provider: null, model: null, fallbacks: [] },
      parts: [],
      guardrails: [],
      tools: [],
      knowledgeBases: [],
      platform: {
        ceiling: null,
        permission: {},
        maxSteps: settings.maxSteps,
        maxStepsCeiling: settings.maxStepsCeiling,
        maxTokens: settings.maxTokens,
        maxTokensCeiling: settings.maxTokensCeiling,
        compaction: settings.compaction,
        toolOutputMaxChars: settings.toolOutputMaxChars,
        repeatLimit: settings.repeatLimit,
      },
      subagents: [],
    },
  })
  return { digest: Hash.sha256(manifest), manifest }
}

adapters.forEach(([name, skip, open]) => {
  describe.skipIf(skip)(`agent release store: ${name}`, () => {
    test("keeps agent templates apart from agents, with permission order intact", async () => {
      await using store = await open()
      const template = AgentTemplate.Record.parse({
        id: Id.create("agentTemplate"),
        department: "Sales",
        name: "Helper",
        description: "",
        manifest: {
          apiVersion: "xone.dev/agent/v1",
          name: "helper",
          category: "general",
          permission: { "z*": "allow", "*": "deny" },
        },
        author: "system",
        createdAt: new Date().toISOString(),
      })
      await store.createTemplate(template)
      const [stored] = await store.templates()
      expect(JSON.stringify(stored)).toBe(JSON.stringify(template))
      expect(await store.removeTemplate(template.id)).toBe(true)
      expect(await store.removeTemplate(template.id)).toBe(false)
      expect(await store.templates()).toEqual([])
    })

    test("saves the draft separately from versions and moves latest on publish", async () => {
      await using store = await open()
      const id = Id.create("agent")
      const first = AgentSpec.Info.parse({ id, name: id, prompt: "first" })
      const created = await store.create(first)
      expect(created.revision).toBe(1)
      expect(await store.versions(id)).toEqual([])
      expect(await store.draft(id)).toMatchObject({
        agentID: id,
        revision: 1,
        hash: Hash.agent(first),
        spec: first,
        labels: {},
      })

      const saved = await store.saveDraft(id, { ...first, prompt: "second" }, created.revision)
      expect(saved).toMatchObject({ value: { id, prompt: "second" }, revision: 2 })
      expect(await store.versions(id)).toEqual([])
      expect((await store.draft(id))?.spec.prompt).toBe("second")

      const published = await store.publish(id, { author: "usr_author", expectedRevision: 2 })
      expect(published).toMatchObject({ agentID: id, version: 1, author: "usr_author" })
      expect(published.spec.prompt).toBe("second")
      expect((await store.draft(id))?.spec.prompt).toBe("second")
      expect(await store.labels(id)).toEqual({ latest: 1 })
      await expect(store.saveDraft(id, { ...first, prompt: "stale" }, 1)).rejects.toMatchObject({
        name: "ConfigConflict",
      })
      expect((await store.draft(id))?.spec.prompt).toBe("second")
    })

    test("stores a release with its version and never invents one", async () => {
      await using store = await open()
      const id = Id.create("agent")
      const spec = AgentSpec.Info.parse({ id, name: id, prompt: "first" })
      await store.create(spec)
      const before = await store.publish(id, { author: "usr_author" })
      expect(before).not.toHaveProperty("release")

      await expect(
        store.publish(id, { author: "usr_author", release: releaseFor({ ...spec, prompt: "other" }) }),
      ).rejects.toMatchObject({ name: "ConfigConflict" })
      expect(await store.versions(id)).toHaveLength(1)

      const release = releaseFor(spec)
      await store.publish(id, { author: "usr_author", release })
      expect((await store.version(id, 2))?.release).toEqual({ ...release, revision: 1 })
      expect(await store.version(id, 1)).not.toHaveProperty("release")
    })

    test("promotes labels with compare-and-swap and resolves them", async () => {
      await using store = await open()
      const id = Id.create("agent")
      const spec = AgentSpec.Info.parse({ id, name: id, prompt: "first" })
      const created = await store.create(spec)
      expect(await store.label(id, "production")).toBeUndefined()
      await expect(store.promote(id, "production", 1)).rejects.toThrow("no published version 1")
      await store.publish(id, { author: "usr_author" })
      const second = await store.update({ ...spec, prompt: "second" }, created.revision)
      await store.publish(id, { author: "usr_author", expectedRevision: second.revision })
      expect(await store.labels(id)).toEqual({ latest: 2 })

      expect(await store.promote(id, "production", 2, { expectedVersion: null })).toEqual({
        label: "production",
        version: 2,
      })
      expect(await store.label(id, "production")).toBe(2)
      await expect(store.promote(id, "production", 1, { expectedVersion: null })).rejects.toMatchObject({
        name: "ConfigConflict",
      })
      await expect(store.promote(id, "production", 1, { expectedVersion: 1 })).rejects.toMatchObject({
        name: "ConfigConflict",
      })
      expect(await store.promote(id, "production", 1, { expectedVersion: 2 })).toEqual({
        label: "production",
        version: 1,
      })
      expect(await store.labels(id)).toEqual({ latest: 2, production: 1 })
      expect((await store.draft(id))?.labels).toEqual({ latest: 2, production: 1 })
      await store.remove(id)
      expect((await store.list()).some((agent) => agent.id === id)).toBe(false)
      expect(await store.labels(id)).toEqual({ latest: 2, production: 1 })
    })

    test("records movements with their revision and lets one of two writers move a binding", async () => {
      await using store = await open()
      const id = Id.create("agent")
      const spec = AgentSpec.Info.parse({ id, name: id, prompt: "first" })
      await store.create(spec)
      for (let version = 0; version < 3; version++) await store.publish(id, { author: "usr_author" })
      await store.promote(id, "production", 1, { actor: "usr_owner" })

      const move = (version: number) => store.promote(id, "production", version, { expectedRevision: 1 })
      const outcomes = await Promise.allSettled([move(2), move(3)])
      expect(outcomes.map((outcome) => outcome.status).toSorted()).toEqual(["fulfilled", "rejected"])
      const history = await store.releaseHistory(id)
      expect(history).toMatchObject([
        { revision: 1, version: 1, previousVersion: null, actor: "usr_owner" },
        { revision: 2, previousVersion: 1, actor: "system" },
      ])
      expect(history[1]!.version).toBe((await store.label(id, "production"))!)
      // Writing the same target again is not a movement.
      await store.promote(id, "production", history[1]!.version)
      expect(await store.releaseHistory(id)).toHaveLength(2)

      await store.saveReleasePolicy(id, AgentRelease.Policy.parse({ labels: ["production"] }))
      expect((await store.releasePolicy(id))?.labels).toEqual(["production"])
      await store.saveReleasePolicy(id, undefined)
      expect(await store.releasePolicy(id)).toBeUndefined()
      await store.remove(id)
      expect((await store.releaseHistory(id)).length).toBeGreaterThan(0)
    })

    test("stores label routing weights and session splits", async () => {
      await using store = await open()
      const id = Id.create("agent")
      const spec = AgentSpec.Info.parse({ id, name: id, prompt: "first" })
      await store.create(spec)
      await store.publish(id, { author: "usr_author" })
      await store.promote(id, "production", 1, { weight: 90 })
      await store.promote(id, "canary", 1, { weight: 10 })
      expect(await store.routing(id)).toEqual({ canary: 10, production: 90 })
      // A later move without a weight keeps the label in routing.
      await store.promote(id, "production", 1)
      expect(await store.routing(id)).toEqual({ canary: 10, production: 90 })
      // Weight 0 removes the label from routing without deleting the pointer.
      await store.promote(id, "canary", 1, { weight: 0 })
      expect(await store.routing(id)).toEqual({ production: 90 })
      expect(await store.label(id, "canary")).toBe(1)

      await store.recordSessionLabel("session_one", "canary")
      await store.recordSessionLabel("session_two", "production")
      expect(await store.sessionLabel("session_one")).toBe("canary")
      expect(await store.sessionLabels(["session_one", "session_two", "session_missing"])).toEqual({
        session_one: "canary",
        session_two: "production",
      })
      await store.deleteSessionLabel("session_one")
      expect(await store.sessionLabel("session_one")).toBeUndefined()
      expect(await store.sessionLabel("session_two")).toBe("production")

      await store.remove(id)
      expect(await store.routing(id)).toEqual({ production: 90 })
    })
  })
})

test.skipIf(!url)("PostgreSQL backfills production labels to each agent's latest version", async () => {
  await using database = await tmpDatabase()
  const sql = new SQL(database.url)
  const spec = AgentSpec.Info.parse({
    id: "agt_00000000-0000-7000-8000-000000000001",
    name: "legacy",
    prompt: "draft",
  })
  const latest = { ...spec, prompt: "version three" }
  try {
    await Migrations.applyAll(sql, [
      {
        scope: PostgresAgentStore.migration.scope,
        // Labels, instruction drafts, maintainers, label routing and the MCP version rewrite ship after the
        // version table, so stop before them.
        steps: PostgresAgentStore.migration.steps.slice(0, -11),
      },
    ])
    await sql`INSERT INTO agent (id, name, spec, revision)
      VALUES (${spec.id}, ${spec.name}, ${JSON.stringify(spec)}::text::json, 7)`
    await sql`INSERT INTO agent_version (agent_id, version, spec, hash, changelog, author) VALUES
      (${spec.id}, 1, ${JSON.stringify(spec)}::text::json, ${Hash.sha256(spec)}, NULL, 'system'),
      (${spec.id}, 3, ${JSON.stringify(latest)}::text::json, ${Hash.sha256(latest)}, NULL, 'system')`

    await Migrations.applyAll(sql, [PostgresAgentStore.migration])
    const store = PostgresAgentStore.connect(sql)
    expect(await store.labels(spec.id)).toEqual({ production: 3 })
    expect(await store.draft(spec.id)).toMatchObject({ agentID: spec.id, revision: 7, spec, labels: { production: 3 } })
    expect((await store.versions(spec.id)).map((version) => version.version)).toEqual([1, 3])
  } finally {
    await sql.close()
  }
})
