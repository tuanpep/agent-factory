import { describe, expect, test } from "bun:test"

import { Id } from "@xone/contracts/id"

import { AutonomyStore } from "../src/autonomy-store"
import { PostgresAutonomyStore } from "../src/autonomy-store/postgres"
import { TestSpendStore } from "../src/test-spend-store"
import { PostgresTestSpendStore } from "../src/test-spend-store/postgres"

const url = process.env.XONE_TEST_DATABASE_URL
const at = "2027-01-01T00:00:00.000Z"

const adapters = [
  { name: "memory", autonomy: async () => AutonomyStore.memory(), spend: async () => TestSpendStore.memory() },
  ...(url
    ? [
        {
          name: "postgres",
          autonomy: () => PostgresAutonomyStore.open(url),
          spend: () => PostgresTestSpendStore.open(url),
        },
      ]
    : []),
]

describe.each(adapters)("$name autonomy and test spend", (adapter) => {
  test("keeps probations, grants and one report per run and tool", async () => {
    const store = await adapter.autonomy()
    const agentID = Id.create("agent")
    await store.startProbation({ agentID, startedAt: at, passedAt: null, passedBy: null })
    await store.startProbation({ agentID, startedAt: "later", passedAt: null, passedBy: null })
    await store.passProbation(agentID, "usr", at)
    const grant = {
      id: Id.create("autonomyGrant"),
      agentID,
      tool: "a_write",
      toolboxID: null,
      grantedBy: "usr",
      grantedAt: at,
      evidence: 2,
      revokedAt: null,
      revokedBy: null,
      revokedFor: null,
    }
    await store.saveGrant(grant)
    await store.saveGrant({ ...grant, revokedAt: at, revokedBy: "usr", revokedFor: "reversals" as const })
    const reversal = () => ({
      id: Id.create("reversal"),
      agentID,
      tool: "a_write",
      runID: "run",
      reason: "r",
      by: "u",
      at,
    })
    expect(await store.addReversal(reversal())).toBe(true)
    expect(await store.addReversal(reversal())).toBe(false)
    const mine = async () => {
      const state = await store.load()
      return [state.probations, state.grants, state.reversals].map((rows) =>
        rows.filter((row) => row.agentID === agentID),
      )
    }
    const [probations, grants, reversals] = await mine()
    expect(probations).toEqual([{ agentID, startedAt: at, passedAt: at, passedBy: "usr" }])
    expect(grants).toEqual([expect.objectContaining({ revokedFor: "reversals" })])
    expect(reversals).toHaveLength(1)
    await store.removeAgent(agentID)
    expect(await mine()).toEqual([[], [], []])
    await store.close()
  })

  test("sums test spend by agent and time", async () => {
    const store = await adapter.spend()
    const agentID = Id.create("agent")
    await store.add({ agentID, testRunID: "one", digest: "d", cost: 0.25, at })
    await store.add({ agentID, testRunID: "two", digest: null, cost: 0.5, at: "2027-02-01T00:00:00.000Z" })
    expect((await store.list({ agentID })).map((entry) => entry.cost)).toEqual([0.25, 0.5])
    expect((await store.list({ agentID, since: "2027-01-15" })).map((entry) => entry.testRunID)).toEqual(["two"])
    await store.close()
  })
})
