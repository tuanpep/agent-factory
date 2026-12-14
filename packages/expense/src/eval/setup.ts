export * as EvalSetup from "./setup"

import { cp, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import type { Model } from "@xone/agent/model"
import { Store } from "@xone/agent/store"
import type { Evaluation } from "@xone/evals/evaluation"

import { Assistant } from "../assistant"
import type { Config } from "../config"
import { Rates } from "../rates"
import { Weather } from "../weather"
import { Expenses } from "./expenses"
import type { Context } from "./tasks"

export const CASSETTE_DIR = path.resolve(import.meta.dir, "../../cassettes")

/** The real services behind `live` and `record`. Defaults: the configured model, Frankfurter and Open-Meteo. */
export interface Live {
  model?: () => Model.Info
  rates?: Rates.Provider
  weather?: Weather.Provider
}

/**
 * Wires the expense assistant for the generic eval runner. Each task gets a copy of `workspace/`, the memory store,
 * allow-all rules, and rates and weather that are real (live), recorded (record) or fixtures (replay).
 */
export function create(config: Config.Resolved, live: Live = {}): Evaluation.Setup<Context> {
  return async (input) => {
    const rates = ratesFor(input, live.rates ?? Rates.frankfurter())
    const weather = weatherFor(input, live.weather ?? Weather.openMeteo())
    const workspaceDir = await mkdtemp(path.join(tmpdir(), `xone-eval-${input.task.id}-`))
    await cp(config.workspaceDir, workspaceDir, { recursive: true })

    const assistant = Assistant.create(config, {
      model: input.model(live.model ?? (() => Assistant.create(config, { store: Store.memory() }).engine.model)),
      rates: rates.provider,
      weather: weather.provider,
      store: Store.memory(),
      workspaceDir,
      // No person in an eval: allow every write so file tasks can be checked.
      ruleset: { "*": "allow" },
    })

    return {
      async run(task) {
        const result = await assistant.engine.run({ task: task.task, agent: task.agent })
        // The truth uses the same provider, so a recording also holds the rates it needs.
        const truth = await Expenses.totals(
          Expenses.parse(await Bun.file(path.join(workspaceDir, "expenses.csv")).text()),
          rates.provider,
        )
        return { result, context: { workspaceDir, truth } }
      },
      fixtures: () => ({ rates: rates.recording?.(), weather: weather.recording?.() }),
      dispose: () => rm(workspaceDir, { recursive: true, force: true }),
    }
  }
}

function ratesFor(input: Evaluation.Input, real: Rates.Provider) {
  if (input.mode === "replay") {
    return { provider: Rates.fixture(input.fixtures.rates as Rates.Recording), recording: undefined }
  }
  if (input.mode === "live") return { provider: real, recording: undefined }
  const recorded = Rates.record(real)
  return { provider: recorded.provider, recording: () => recorded.recording }
}

function weatherFor(input: Evaluation.Input, real: Weather.Provider) {
  if (input.mode === "replay") {
    return { provider: Weather.fixture(input.fixtures.weather as Weather.Recording), recording: undefined }
  }
  if (input.mode === "live") return { provider: real, recording: undefined }
  const recorded = Weather.record(real)
  return { provider: recorded.provider, recording: () => recorded.recording }
}
