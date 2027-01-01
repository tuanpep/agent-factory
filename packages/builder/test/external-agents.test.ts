/** AGE-134: the inventory of agents that run in other tools, on both stores. */
import { expect, test } from "bun:test"

import { ExternalAgentStore } from "../src/external-agent-store"
import { PostgresExternalAgentStore } from "../src/external-agent-store/postgres"
import { ExternalAgents } from "../src/external-agents"
import { tmpDatabase, url } from "../../agent/test/lib/postgres"

async function contract(store: ExternalAgentStore.Store) {
  const recorded: string[] = []
  const agents = ExternalAgents.create({ store, record: async (type) => recorded.push(type) })

  const first = await agents.create({ name: "Helpdesk", tool: "Other tool", owner: "Ops" }, null)
  if (first === "taken") throw new Error("taken")
  expect(await store.get(first.id)).toEqual(first)
  expect(first).toMatchObject({ purpose: "", url: "", status: "running" })
  expect(await agents.create({ name: "helpdesk", tool: "OTHER TOOL" }, null)).toBe("taken")

  // An import changes only what it gives, and says nothing about what is unchanged.
  const items = [
    { name: "HELPDESK", tool: "Other tool", status: "stopped" as const },
    { name: "Reports", tool: "Other tool" },
  ]
  expect(await agents.import({ items }, null)).toEqual({ added: 1, updated: 1, skipped: 0 })
  expect(await agents.import({ items }, null)).toEqual({ added: 0, updated: 0, skipped: 0 })
  expect((await agents.list()).map((item) => [item.name, item.owner, item.status])).toEqual([
    ["HELPDESK", "Ops", "stopped"],
    ["Reports", "", "running"],
  ])

  expect(await agents.update(first.id, { name: "Reports", tool: "Other tool" }, null)).toBe("taken")
  expect(await agents.update(first.id, { name: "Desk", tool: "Other tool" }, null)).toMatchObject({
    owner: "",
    status: "running",
    createdAt: first.createdAt,
  })
  expect(await agents.remove(first.id, null)).toBe(true)
  expect(await agents.remove(first.id, null)).toBe(false)
  expect(await agents.update(first.id, { name: "Desk", tool: "Other tool" }, null)).toBeUndefined()
  expect(recorded).toEqual(
    ["recorded", "updated", "recorded", "updated", "removed"].map((fact) => `config.external_agent.${fact}`),
  )
}

test("memory store", () => contract(ExternalAgentStore.memory()))

test.skipIf(!url)("PostgreSQL store", async () => {
  await using db = await tmpDatabase()
  const store = await PostgresExternalAgentStore.open(db.url)
  try {
    await contract(store)
  } finally {
    await store.close()
  }
})
