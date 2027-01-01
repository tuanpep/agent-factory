import { describe, expect, test } from "bun:test"

import { AgentSpec } from "@xone/contracts/agent-spec"
import { Id } from "@xone/contracts/id"
import { Toolbox } from "@xone/contracts/toolbox"

import { tmpDatabase, url } from "../../agent/test/lib/postgres"
import { AgentStore } from "../src/agent-store"
import { PostgresAgentStore } from "../src/agent-store/postgres"
import type { ReleaseApproval } from "../src/release-approval"
import { ToolboxStore } from "../src/toolbox-store"
import { PostgresToolboxStore } from "../src/toolbox-store/postgres"

if (!url) console.log("Skipping the PostgreSQL release approval store tests: XONE_TEST_DATABASE_URL is not set")

const adapters = [
  {
    name: "memory",
    skip: false,
    open: async () => ({
      agents: AgentStore.memory(),
      toolboxes: ToolboxStore.memory(),
      [Symbol.asyncDispose]: async () => {},
    }),
  },
  {
    name: "postgres",
    skip: !url,
    open: async () => {
      const database = await tmpDatabase()
      const agents = await PostgresAgentStore.open(database.url)
      const toolboxes = await PostgresToolboxStore.open(database.url)
      return {
        agents,
        toolboxes,
        [Symbol.asyncDispose]: async () => {
          await Promise.all([agents.close(), toolboxes.close()])
          await database[Symbol.asyncDispose]()
        },
      }
    },
  },
]

const author = Id.create("user")
const second = Id.create("user")
const decided = (by: string): ReleaseApproval.Governance => ({
  contributors: [author],
  approval: { by, byName: "Someone", at: new Date().toISOString(), note: null, source: "queue" },
})

adapters.forEach((adapter) => {
  describe.skipIf(adapter.skip)(`release approval store: ${adapter.name}`, () => {
    test("keeps who saved each draft and one decision per version", async () => {
      await using store = await adapter.open()
      const id = Id.create("agent")
      await store.agents.create(AgentSpec.Info.parse({ id, name: id, prompt: "first" }))
      await store.agents.recordEditor(id, { userID: author, revision: 1 })
      await store.agents.recordEditor(id, { userID: second, revision: 2 })
      expect(await store.agents.editors(id)).toEqual([
        { userID: author, revision: 1 },
        { userID: second, revision: 2 },
      ])

      const published = await store.agents.publish(id, { author, governance: { contributors: [author] } })
      expect(published.governance).toEqual({ contributors: [author] })
      // A contributor's own approval does not count, so a second person can still decide.
      expect(await store.agents.decideVersion(id, 1, decided(author))).toBe(true)
      expect(await store.agents.decideVersion(id, 1, decided(second))).toBe(true)
      expect(await store.agents.decideVersion(id, 1, decided(author))).toBe(false)
      expect(await store.agents.decideVersion(id, 9, decided(second))).toBe(false)
      expect((await store.agents.version(id, 1))?.governance?.approval?.by).toBe(second)
    })

    test("keeps who saved a toolbox draft and who approved a version", async () => {
      await using store = await adapter.open()
      const id = Id.create("toolbox")
      const now = new Date().toISOString()
      const head = {
        id,
        name: id,
        enabled: true,
        draftVersion: 1,
        publishedVersion: null,
        ownerID: author,
        envFallback: false,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      }
      const version = {
        id,
        version: 1,
        spec: Toolbox.Spec.parse({
          name: "clock",
          description: "Clock.",
          prefix: "clock",
          sources: [{ type: "native", tools: ["get_current_time"] }],
        }),
        hash: "hash",
        status: "draft" as const,
        note: null,
        revertedFrom: null,
        ownerID: author,
        envFallback: false,
        createdAt: now,
        publishedAt: null,
        savedBy: second,
      }
      await store.toolboxes.create(head, version)
      await store.toolboxes.updateVersion({ ...version, governance: decided(second) })
      const saved = (await store.toolboxes.load()).versions.find((entry) => entry.id === id)
      expect(saved).toMatchObject({ savedBy: second, governance: { approval: { by: second } } })
    })
  })
})
