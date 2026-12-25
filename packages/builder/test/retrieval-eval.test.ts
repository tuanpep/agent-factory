import { describe, expect, test } from "bun:test"
import path from "node:path"

import { RetrievalEval } from "../src/retrieval-eval"

const set = await RetrievalEval.load(path.join(import.meta.dir, "retrieval/v1"))

describe("retrieval evaluation", () => {
  test("computes recall, MRR and nDCG from the rank of each expected passage", () => {
    const scored = RetrievalEval.metrics([[1], [4], [undefined], [2, undefined]])
    expect(scored.recall).toEqual({ 1: 0.25, 3: 0.375, 5: 0.625, 10: 0.625 })
    expect(scored.mrr).toBeCloseTo((1 + 0.25 + 0 + 0.5) / 4)
    const second = 1 / Math.log2(3)
    expect(scored.ndcg).toBeCloseTo((1 + 1 / Math.log2(5) + 0 + second / (1 + second)) / 4)
  })

  test("asks both languages and keeps every expected passage whole in a chunk", async () => {
    const report = await RetrievalEval.run(set)
    expect(Object.keys(report.byLanguage).toSorted()).toEqual(["en", "vi"])
    expect(report.unreachable).toEqual([])
    expect(report.overall.questions).toBe(set.questions.length)
  })

  test("gives the same report on every run", async () => {
    expect(await RetrievalEval.run(set)).toEqual(await RetrievalEval.run(set))
  })

  test("scores a passage no chunk holds whole as missed and names it", async () => {
    const report = await RetrievalEval.run(set, { chunk: (text) => text.match(/[\s\S]{1,20}/g)! })
    expect(report.unreachable.length).toBeGreaterThan(0)
    expect(report.overall.recall[10]).toBeLessThan(1)
  })
})
