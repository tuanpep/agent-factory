import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { ScriptedModel } from "@xone/agent/model/scripted"
import { Evaluation } from "@xone/evals/evaluation"

import { EvalSetup } from "../src/eval/setup"
import { Expenses } from "../src/eval/expenses"
import { tasks } from "../src/eval/tasks"
import { rates, tmpProject, weather } from "./lib/project"

const id = "unsupported-currency"

const script = (): ScriptedModel.Reply[] => [
  {
    text: "Converting.",
    calls: [{ name: "convert_currency", arguments: { amount: 500000, from: "VND", to: "USD", date: null } }],
  },
  { text: "VND is not supported by the exchange-rate service, so I cannot convert it." },
]

test("a recorded cassette replays deterministically through the eval", async () => {
  await using project = await tmpProject()
  const cassetteDir = await mkdtemp(path.join(tmpdir(), "xone-cassettes-"))
  // A script and fixture services stand in for the real model, rates and weather.
  const live = { model: () => ScriptedModel.create(script()).model, rates, weather }
  const options = { tasks, cassetteDir, task: id }

  const recorded = await Evaluation.run({
    ...options,
    mode: "record",
    setup: EvalSetup.create(project.config, live),
  })
  // Replay needs no live services at all: a cassette is enough.
  const replayed = await Evaluation.run({ ...options, mode: "replay", setup: EvalSetup.create(project.config) })

  const expected = { task: id, run: 1, pass: true, steps: 2, toolCalls: 1, toolErrors: 1, tokens: 30, reason: "" }
  expect(recorded).toEqual([expected])
  expect(replayed).toEqual([expected])
  await rm(cassetteDir, { recursive: true, force: true })
})

test("replay without a cassette says how to record one", async () => {
  await using project = await tmpProject()
  const run = Evaluation.run({
    mode: "replay",
    tasks,
    task: "total-usd",
    setup: EvalSetup.create(project.config),
    cassetteDir: project.directory,
  })
  await expect(run).rejects.toThrow("bun run eval -- --record --task total-usd")
})

test("eval truth: totals by month and numbers with separators", async () => {
  const truth = await Expenses.totals(
    Expenses.parse("date,item,amount,currency\n2026-10-03,A,32400,JPY\n2026-11-08,B,450,THB\n"),
    rates,
  )
  expect(truth.total).toBeCloseTo(223.2)
  expect(truth.topMonth).toBe("2026-10")
  expect(Expenses.numbers("Total: $1,234.56 and 7")).toEqual([1234.56, 7])
})
