export * as Host from "./host"

import path from "node:path"

import type { Agent } from "./agent"
import type { Config } from "./config"
import { Engine } from "./engine"
import type { Model } from "./model"
import { OpenAIModel } from "./model/openai"
import { RetryModel } from "./model/retry"
import type { Store } from "./store"
import { SqliteStore } from "./store/sqlite"

/** Swap an adapter: tests pass a scripted model and a memory store. */
export interface Overrides {
  model?: Model.Info
  store?: Store.Store
}

/** The engine wired to the config's model, store and policy: what apps serve. */
export interface Info {
  config: Config.Resolved
  engine: Engine.Engine
}

export function create(config: Config.Resolved, agents: Agent.Registry, overrides: Overrides = {}): Info {
  const engine = Engine.create({
    model: overrides.model ?? model(config),
    agents,
    store: overrides.store ?? SqliteStore.open(path.join(config.dataDir, "xone.db")),
    ruleset: config.info.permission,
    permissionTimeoutMs: config.info.permissionTimeoutSeconds * 1000,
    compaction: config.info.compaction,
    toolOutputMaxChars: config.info.toolOutputMaxChars,
    repeatLimit: config.info.repeatLimit,
    leaseMs: config.info.recovery.leaseSeconds * 1000,
    maxResumes: config.info.recovery.maxResumes,
  })
  return { config, engine }
}

/** The real model the config names, with retries. */
function model(config: Config.Resolved): Model.Info {
  return RetryModel.wrap(
    OpenAIModel.create({
      apiKey: config.apiKey,
      baseURL: config.baseURL,
      model: config.model,
      maxTokens: config.info.maxTokens,
    }),
    config.info.retry,
  )
}
