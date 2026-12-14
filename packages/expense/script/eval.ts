#!/usr/bin/env bun
// Runs the eval set: `bun run eval` from the root (live), `-- --record` to save cassettes, `-- --replay` to run offline.
import path from "node:path"
import { parseArgs } from "node:util"

import { Evaluation } from "@xone/evals/evaluation"
import { Config } from "@xone/expense/config"
import { CASSETTE_DIR, EvalSetup } from "@xone/expense/eval/setup"
import { tasks } from "@xone/expense/eval/tasks"

const args = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    runs: { type: "string", default: "3" },
    task: { type: "string" },
    record: { type: "boolean" },
    replay: { type: "boolean" },
  },
})
const mode: Evaluation.Mode = args.values.replay ? "replay" : args.values.record ? "record" : "live"
const runs = Number(args.values.runs)

const fail = (cause: unknown) => {
  console.error(`error: ${cause instanceof Error ? cause.message : String(cause)}`)
  process.exit(1)
}

// Arguments are checked here so a typo cannot pass as "0/0, all passed".
if (args.values.record && args.values.replay) fail("Pass --record or --replay, not both")
if (!Number.isInteger(runs) || runs < 1) fail(`--runs must be a positive integer, got '${args.values.runs}'`)

// Replay needs no key: give the config a placeholder so loading does not fail.
const env =
  mode === "replay" ? { ...process.env, OPENAI_API_KEY: process.env.OPENAI_API_KEY?.trim() || "replay" } : process.env
const config = await Config.load({ env }).catch(fail)
const rows = await Evaluation.run({
  mode,
  tasks,
  setup: EvalSetup.create(config),
  runs,
  task: args.values.task,
  cassetteDir: CASSETTE_DIR,
}).catch(fail)

Evaluation.print(mode, rows)
console.log(`Saved ${await Evaluation.save(path.join(config.dataDir, "evals"), mode, rows, { model: config.model })}`)
if (mode === "record") console.log(`Cassettes written to ${CASSETTE_DIR}`)
process.exit(rows.every((row) => row.pass) ? 0 : 1)
