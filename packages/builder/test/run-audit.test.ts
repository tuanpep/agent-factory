/** How complete recorded usage is. The projection itself is covered through a real server in `apps/server`. */
import { describe, expect, test } from "bun:test"
import { TokenUsage } from "@xone/contracts/token-usage"

import { RunAudit } from "../src/run-audit"

const used = (total: number, cost = 0): TokenUsage.Info => ({ ...TokenUsage.empty(), input: total, total, cost })
const run = (total: TokenUsage.Info, status: "completed" | "running" | "interrupted" = "completed") => ({
  id: "run_parent",
  parentRunID: null,
  status,
  usage: total,
})

describe("run audit usage", () => {
  test("is estimated only when every part reported tokens and a price applied", () => {
    expect(RunAudit.usage(run(used(10, 0.5)), [], [{ usage: used(10, 0.5) }], [])).toMatchObject({
      tokens: "recorded",
      cost: "estimated",
    })
    expect(RunAudit.usage(run(used(10)), [], [{ usage: used(10) }], [])).toMatchObject({ cost: "unpriced" })
    expect(RunAudit.usage(run(used(20, 0.5)), [], [{ usage: used(10, 0.5) }, { usage: used(10) }], [])).toMatchObject({
      cost: "partial",
    })
  })

  test("tells a call that reported nothing apart from zero", () => {
    expect(RunAudit.usage(run(used(0)), [], [{ usage: null }], [])).toMatchObject({
      tokens: "missing",
      cost: "missing",
    })
    expect(RunAudit.usage(run(used(10, 0.5)), [], [{ usage: used(10, 0.5) }, { usage: null }], [])).toMatchObject({
      tokens: "partial",
      cost: "partial",
    })
    expect(RunAudit.usage(run(used(0)), [], [{ usage: used(0) }], [])).toMatchObject({
      tokens: "recorded",
      cost: "estimated",
    })
    expect(RunAudit.usage(run(used(10, 0.5), "interrupted"), [], [{ usage: used(10, 0.5) }], [])).toMatchObject({
      tokens: "partial",
    })
    expect(RunAudit.usage(run(used(0), "running"), [], [], [])).toMatchObject({ tokens: "pending", cost: "pending" })
  })

  test("takes the delegated runs out of its own share and inherits their gaps", () => {
    const child = { ...run(used(4)), id: "run_child", parentRunID: "run_parent" }
    const gap = { usage: { total: used(4), own: used(4), tokens: "partial" as const, cost: "partial" as const } }
    const found = RunAudit.usage(run(used(10, 0.5)), [child as never], [{ usage: used(6, 0.5) }], [gap])
    expect(found.total.total).toBe(10)
    expect(found.own.total).toBe(6)
    expect(found).toMatchObject({ tokens: "partial", cost: "partial" })
  })
})
