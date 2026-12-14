export * as Expense from "./expense"

import type { Config } from "@xone/agent/config"
import { Host } from "@xone/agent/host"

import { Agents } from "./agents"
import { Rates } from "./rates"
import { Tools } from "./tools"
import { Weather } from "@xone/tools/weather"

/** The host's overrides plus this product's own adapters: tests and evals pass fixture rates and weather. */
export interface Overrides extends Host.Overrides {
  rates?: Rates.Provider
  weather?: Weather.Provider
  workspaceDir?: string
}

/** The expense product: its agents and tools, for `Host.create` and `Host.load`. */
export function product(config: Config.Resolved, overrides: Overrides = {}): Host.Product {
  return {
    agents: Agents.all({ maxSteps: config.info.maxSteps }),
    tools: Tools.all({
      workspaceDir: overrides.workspaceDir ?? config.workspaceDir,
      rates: overrides.rates ?? Rates.frankfurter(),
      weather: overrides.weather ?? Weather.openMeteo(),
    }),
  }
}

/** The expense assistant with agent files, instructions and skills from disk. Apps call this. */
export function load(config: Config.Resolved, overrides: Overrides = {}) {
  return Host.load(config, product(config, overrides), overrides)
}

/** The expense assistant from code only. Evals call this, so their requests never change because of files on disk. */
export function create(config: Config.Resolved, overrides: Overrides = {}) {
  return Host.create(config, product(config, overrides), overrides)
}
