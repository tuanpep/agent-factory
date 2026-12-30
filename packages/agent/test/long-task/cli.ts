/**
 * The long task against a real model, by hand. Never part of `bun run test`. It spends money on the key in
 * `XONE_EVAL_API_KEY` and stops at `--max-cost` US dollars over all trials.
 *
 * bun run eval:long-task -- --provider anthropic|openai --model <id> --max-cost <usd> --input-price <usd/MTok>
 *   --output-price <usd/MTok> [--cached-price <usd/MTok>] [--cache-write-price <usd/MTok>] [--trials 3]
 *   [--base-url <url>] [--trigger-tokens 24000] [--keep-recent 8] [--json]
 */
import { parseArgs } from "node:util"
import { z } from "zod"

import { AnthropicModel } from "../../src/model/anthropic"
import { OpenAIModel } from "../../src/model/openai"
import { RetryModel } from "../../src/model/retry"
import { facts, truth } from "./data"
import { Limit } from "./limit"
import { KEEP_RECENT, reconcile, TRIGGER_TOKENS, type Result } from "./task"

const MAX_TOKENS = 8192

const flags = [
  "provider",
  "model",
  "base-url",
  "trials",
  "max-cost",
  "input-price",
  "output-price",
  "cached-price",
  "cache-write-price",
  "trigger-tokens",
  "keep-recent",
]
const { values } = parseArgs({
  options: {
    ...Object.fromEntries(flags.map((name) => [name, { type: "string" as const }])),
    json: { type: "boolean" },
  },
})

const price = z.coerce.number().nonnegative()
const parsed = z
  .object({
    provider: z.enum(["anthropic", "openai"]),
    model: z.string().min(1),
    "base-url": z.url().optional(),
    trials: z.coerce.number().int().positive().default(3),
    "max-cost": z.coerce.number().positive(),
    "input-price": price,
    "output-price": price,
    "cached-price": price.optional(),
    "cache-write-price": price.optional(),
    "trigger-tokens": z.coerce.number().int().positive().default(TRIGGER_TOKENS),
    "keep-recent": z.coerce.number().int().positive().default(KEEP_RECENT),
    XONE_EVAL_API_KEY: z.string({ error: "Set XONE_EVAL_API_KEY to a provider key" }).min(1),
  })
  .safeParse({ ...values, XONE_EVAL_API_KEY: process.env.XONE_EVAL_API_KEY })
if (!parsed.success) {
  console.error(parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("\n"))
  process.exit(2)
}
const input = parsed.data

const limit = Limit.create({
  maxCost: input["max-cost"],
  maxTokens: MAX_TOKENS,
  price: {
    inputPerMTok: input["input-price"],
    outputPerMTok: input["output-price"],
    cachedPerMTok: input["cached-price"],
    cacheWritePerMTok: input["cache-write-price"],
  },
})
const adapter = (input.provider === "anthropic" ? AnthropicModel : OpenAIModel).create({
  apiKey: input.XONE_EVAL_API_KEY,
  baseURL: input["base-url"],
  model: input.model,
  maxTokens: MAX_TOKENS,
})
// Retries go outside the limit, so each attempt is checked and charged.
const model = RetryModel.wrap(limit.wrap(adapter), { attempts: 4, baseMs: 1000, maxMs: 30_000 })

const trials: Result[] = []
while (trials.length < input.trials && !limit.state.reached) {
  trials.push(await reconcile({ model, triggerTokens: input["trigger-tokens"], keepRecent: input["keep-recent"] }))
}

const report = {
  provider: input.provider,
  model: input.model,
  triggerTokens: input["trigger-tokens"],
  keepRecent: input["keep-recent"],
  invoices: truth.length,
  plantedMismatches: truth.filter((entry) => entry.status !== "match").length,
  facts: facts.length,
  maxCostUsd: input["max-cost"],
  spentUsd: limit.state.spent,
  stoppedAtCostLimit: limit.state.reached,
  trialsAsked: input.trials,
  trials,
}
if (values.json) console.log(JSON.stringify(report, null, 2))
else {
  console.log(
    `${report.provider} ${report.model}: ${report.invoices} invoices, ${report.plantedMismatches} planted mismatches, trigger ${report.triggerTokens} tokens, keepRecent ${report.keepRecent}`,
  )
  console.table(report.trials)
  console.log(`Spent $${report.spentUsd.toFixed(4)} of $${report.maxCostUsd}.`)
  if (report.stoppedAtCostLimit)
    console.log(
      `Stopped at the cost limit in trial ${trials.length} of ${input.trials}: that trial is incomplete, so leave it out of a baseline.`,
    )
}
