export * as Host from "./host"

import type { Event } from "@xone/contracts/event"
import type { Permission } from "@xone/contracts/permission"
import { Model } from "./model"
import type { Agent } from "./agent"
import type { Config } from "./config"
import { Engine } from "./engine"
import type { Store } from "./store"
import { OpenAIModel } from "./model/openai"
import { RetryModel } from "./model/retry"

/** Platform behavior needed by the engine; the builder supplies a live persisted view. */
export interface Settings {
  maxTokens: number
  retry: { attempts: number; baseMs: number; maxMs: number }
  permission: Permission.Ruleset
  permissionTimeoutSeconds: number
  compaction: { triggerTokens: number; keepRecent: number }
  toolOutputMaxChars: number
  repeatLimit: number
  recovery: { leaseSeconds: number; maxResumes: number }
  /** The Studio-managed provider selected by the agent, with its endpoint and write-only key. */
  provider?: { model: string; apiKey: string; baseURL?: string }
}

export interface Options {
  /** Where runs are kept. The caller opens it and closes it. */
  store: Store.Store
  /** Live persisted settings for an agent (unset for the default); new runs snapshot current values. */
  settings: (agent?: Agent.Info) => Settings
  /** In place of the configured model, for tests. */
  model?: Model.Info
  /** Long-term memory entries to inject into a run's system prompt. */
  memory?: Engine.MemorySource
  /** Reads workspace attachments referenced by run input and later messages. */
  attachments?: Model.AttachmentSource
  /** Redacts live-only events before they reach listeners. */
  redactEphemeral?: (
    runID: string,
    event: Event.EphemeralInput,
  ) => Event.EphemeralInput | Event.EphemeralInput[] | undefined
  /** Flushes any text held back by `redactEphemeral` when a run closes. */
  flushEphemeral?: (runID: string) => Event.EphemeralInput | Event.EphemeralInput[] | undefined
}

/** The engine wired to the configured model, store and policy: what apps serve. */
export interface Info {
  config: Config.Resolved
  engine: Engine.Engine
}

/** A model for an agent with no provider: calls fail clearly instead of using an environment key. */
const unconfigured: Model.Info = {
  id: "no-model-provider",
  async generate() {
    throw new Model.Error(
      "provider",
      "No model provider is selected for this agent. Add one in Studio and select it on the agent.",
    )
  },
}

export function create(config: Config.Resolved, agents: Agent.Registry, options: Options): Info {
  const models = new Map<string, Model.Info>()
  const currentModel = (settings: Settings) => {
    if (options.model) return options.model
    const provider = settings.provider
    if (!provider) return unconfigured
    const key = JSON.stringify([provider.model, provider.apiKey, provider.baseURL, settings.maxTokens, settings.retry])
    const cached = models.get(key)
    if (cached) return cached
    const built = RetryModel.wrap(
      OpenAIModel.create({
        apiKey: provider.apiKey,
        baseURL: provider.baseURL,
        model: provider.model,
        maxTokens: settings.maxTokens,
      }),
      settings.retry,
    )
    models.set(key, built)
    return built
  }
  const engine = Engine.create({
    settings: (agent?: Agent.Info) => {
      const settings = options.settings(agent)
      return {
        model: currentModel(settings),
        ruleset: settings.permission,
        permissionTimeoutMs: settings.permissionTimeoutSeconds * 1000,
        compaction: settings.compaction,
        toolOutputMaxChars: settings.toolOutputMaxChars,
        repeatLimit: settings.repeatLimit,
        leaseMs: settings.recovery.leaseSeconds * 1000,
        maxResumes: settings.recovery.maxResumes,
        // A model passed in is a test's script, and a title call would take a reply meant for a run.
        titles: options.model === undefined,
      }
    },
    agents,
    store: options.store,
    ...(options.memory ? { memory: options.memory } : {}),
    ...(options.attachments ? { attachments: options.attachments } : {}),
    redactEphemeral: options.redactEphemeral,
    flushEphemeral: options.flushEphemeral,
  })
  return { config, engine }
}
