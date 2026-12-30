import { describe, expect, test } from "bun:test"

import baseline from "./long-task/baseline.json"
import { LongTaskData } from "./long-task/data"
import { Limit } from "./long-task/limit"
import { Scripted } from "./long-task/scripted"
import { LongTask } from "./long-task/task"

/**
 * One long task: reconcile 50 invented invoices against a ledger, with the figures only in tool results. Compaction
 * clears old results before it summarizes, so today most figures are lost. `baseline.json` records how many stay
 * reachable. A change that loses more fails here; one that keeps more passes, and should raise the recorded numbers.
 * The real-model version is `bun run eval:long-task` (`long-task/cli.ts`), which needs a provider key.
 */
const scenarios = {
  // The default trigger: clearing alone gets under it, so no summary is ever written.
  cleared: {},
  // A trigger so low that each round also asks for a summary, which is handed the cleared markers.
  summarized: { triggerTokens: 4000 },
}

describe("long task", () => {
  test("has the planted mismatches and no others", () => {
    const planted = LongTaskData.truth.filter((entry) => entry.status !== "match")
    expect(LongTaskData.truth).toHaveLength(50)
    expect(planted.map((entry) => entry.status).toSorted()).toEqual([
      ...Array(5).fill("amount_mismatch"),
      "duplicate_in_ledger",
      ...Array(2).fill("missing_from_ledger"),
    ])
    expect(LongTaskData.facts).toHaveLength(99)
    expect(new Set(LongTaskData.facts).size).toBe(99)
  })

  test("can be answered in full while nothing is compacted", async () => {
    const result = await LongTask.reconcile({ model: Scripted.create(), triggerTokens: 1_000_000 })
    expect(result).toMatchObject({
      status: "completed",
      compactions: 0,
      factsReachable: 99,
      correct: 50,
      mismatchesFound: 8,
      falseMismatches: 0,
      wrongFigures: 0,
      inventedFigures: 0,
    })
  })

  test.each(Object.entries(scenarios))("keeps no fewer facts than the baseline: %s", async (name, options) => {
    const result = await LongTask.reconcile({ model: Scripted.create(), ...options })
    const recorded = baseline[name as keyof typeof scenarios]
    console.log(
      `long task, ${name}: ${result.factsReachable}/99 facts reachable, ${result.correct}/50 invoices right (baseline ${recorded.factsReachable} and ${recorded.correct})`,
    )
    expect(result.status).toBe("completed")
    expect(result.compactions).toBeGreaterThan(0)
    expect(result.summaryCalls > 0).toBe(name === "summarized")
    expect(result.factsReachable).toBeGreaterThanOrEqual(recorded.factsReachable)
    expect(result.correct).toBeGreaterThanOrEqual(recorded.correct)
    expect(result.wrongFigures + result.inventedFigures).toBe(0)
  })

  test("counts wrong and invented figures", () => {
    const rows = LongTaskData.truth.map((entry) => ({
      id: entry.id,
      invoiceAmount: entry.invoice / 100,
      ledgerAmount: entry.ledger === null ? null : entry.ledger / 100,
      status: entry.status,
    }))
    rows[0] = { ...rows[0]!, invoiceAmount: 1 }
    rows[7] = { ...rows[7]!, ledgerAmount: 2 }
    rows.push({ id: "INV-9999", invoiceAmount: 3, ledgerAmount: 3, status: "match" })
    expect(LongTask.grade(`\`\`\`json\n${JSON.stringify({ invoices: rows })}\n\`\`\``)).toEqual({
      answered: true,
      correct: 48,
      mismatchesFound: 7,
      falseMismatches: 0,
      wrongFigures: 1,
      inventedFigures: 3,
    })
    expect(LongTask.grade("I could not finish.")).toMatchObject({ answered: false, correct: 0 })
  })

  test("stops at its cost limit", async () => {
    const limit = Limit.create({ maxCost: 0.05, maxTokens: 100, price: { inputPerMTok: 1, outputPerMTok: 5 } })
    const result = await LongTask.reconcile({ model: limit.wrap(Scripted.create()) })
    expect(result.status).toBe("failed")
    expect(limit.state.reached).toBe(true)
    expect(limit.state.spent).toBeGreaterThan(0)
    expect(limit.state.spent).toBeLessThanOrEqual(0.05)
    expect(result.modelCalls).toBeLessThan(20)
    expect(result.costUsd).toBeCloseTo(limit.state.spent)
    // Nothing more is spent after it, so a later trial makes no call.
    const spent = limit.state.spent
    expect((await LongTask.reconcile({ model: limit.wrap(Scripted.create()) })).modelCalls).toBe(0)
    expect(limit.state.spent).toBe(spent)
  })
})
