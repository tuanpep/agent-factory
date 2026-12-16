export * as Host from "./host"

import type { Agent } from "./agent"
import type { Config } from "./config"
import { Engine } from "./engine"
import type { Model } from "./model"
import { OpenAIModel } from "./model/openai"
import { RetryModel } from "./model/retry"
import type { Store } from "./store"

export interface Options {
  /** Where runs are kept. The caller opens it and closes it. */
  store: Store.Store
  /** In place of the model the config names, for tests. */
  model?: Model.Info
}

/** The engine wired to the config's model, store and policy: what apps serve. */
export interface Info {
  config: Config.Resolved
  engine: Engine.Engine
}

export function create(config: Config.Resolved, agents: Agent.Registry, options: Options): Info {
  const engine = Engine.create({
    model: options.model ?? model(config),
    agents,
    store: options.store,
    ruleset: config.info.permission,
    permissionTimeoutMs: config.info.permissionTimeoutSeconds * 1000,
    compaction: config.info.compaction,
    toolOutputMaxChars: config.info.toolOutputMaxChars,
    repeatLimit: config.info.repeatLimit,
    leaseMs: config.info.recovery.leaseSeconds * 1000,
    maxResumes: config.info.recovery.maxResumes,
    // A model passed in is a test's script, and a title call would take a reply meant for a run.
    titles: options.model === undefined,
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
