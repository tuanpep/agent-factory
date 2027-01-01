export * as Host from "./host"

import type { Event } from "@xone/contracts/event"
import type { Permission } from "@xone/contracts/permission"
import { Provider } from "@xone/contracts/provider"
import type { Settings as SettingsContract } from "@xone/contracts/settings"
import { Model } from "./model"
import type { Agent } from "./agent"
import type { Config } from "./config"
import { Engine } from "./engine"
import type { Guard } from "./guard"
import type { Store } from "./store"
import { AnthropicModel } from "./model/anthropic"
import { ModelCapabilities } from "./model/capabilities"
import { OpenAIModel } from "./model/openai"
import { RetryModel } from "./model/retry"
import { FallbackModel } from "./model/fallback"

type Price = {
  inputPerMTok: number
  outputPerMTok: number
  cachedPerMTok?: number
  cacheWritePerMTok?: number
  /** The model's context window, when the provider records one. */
  contextTokens?: number
}

/** One model endpoint a run can call: what Studio stores for a provider, with its write-only key. */
export interface ModelSettings {
  /** Wire protocol; OpenAI-compatible when unset. */
  kind?: Provider.Kind
  /** The wire API of an OpenAI-compatible endpoint; unset is Chat Completions. */
  api?: Provider.Api
  model: string
  apiKey: string
  baseURL?: string
  /** The Studio provider's ID, recorded with what the model answers. */
  providerID?: string
  /** Optional price for this model, in US dollars per million tokens. */
  price?: Price
  /** The model's capability record. Unset means what is built in for its ID, else safe defaults. */
  capabilities?: Provider.Capabilities
}

/** Platform behavior needed by the engine; the builder supplies a live persisted view. */
export interface Settings {
  maxTokens: number
  /** Reasoning effort of the agent, sent to each model that lists it. */
  effort?: Provider.Effort
  /** Thinking token budget of the agent, for models that take one. */
  thinkingBudget?: number
  retry: { attempts: number; baseMs: number; maxMs: number }
  permission: Permission.Ruleset
  permissionTimeoutSeconds: number
  /** Unattended ask policy; omitted defaults to reject with feedback. */
  unattended?: SettingsContract.Info["unattended"]
  compaction: { triggerTokens?: number; keepRecent: number; model?: ModelSettings }
  toolOutputMaxChars: number
  repeatLimit: number
  recovery: { leaseSeconds: number; maxResumes: number }
  /** The Studio-managed provider selected by the agent, with its endpoint and write-only key. */
  provider?: ModelSettings
  /** Backup models tried in order when the selected one cannot answer, each with its own key and price. */
  fallbacks?: ModelSettings[]
  /** `fallbacks` are the allowed alternatives of an approved provider switch. */
  approvedSwitch?: boolean
  /** Optional spending limits, in US dollars. */
  quotas?: SettingsContract.Info["quotas"]
  /** How many runs may go on at once. */
  runLimits?: SettingsContract.Info["runLimits"]
}

/** The model-selection fields a settings callback reads. An `Agent.Info` satisfies it. */
export interface Choice {
  provider?: string
  model?: string
  effort?: Provider.Effort
  thinkingBudget?: number
  maxOutputTokens?: number
  fallbacks?: { provider: string; model: string }[]
  approvedSwitch?: { alternatives: { provider: string; model: string }[] }
}

export interface Options {
  /** Where runs are kept. The caller opens it and closes it. */
  store: Store.Store
  /** Live persisted settings for an agent (unset for the default); new runs snapshot current values. */
  settings: (agent?: Choice) => Settings
  /**
   * The provider's endpoint and key as stored now, asked before every call so a replaced key is used at once and a
   * removed one never. Rejects with an `auth` model error when the provider cannot be used any more.
   */
  currentProvider?: (providerID: string) => Promise<Pick<ModelSettings, "kind" | "apiKey" | "baseURL">>
  /** Asked with the endpoint before every call to a configured provider. It throws to refuse the call. */
  gate?: (endpoint: string) => void
  /** In place of the configured model, for tests. */
  model?: Model.Info
  /** See `Engine.Options.readableKnowledge`. */
  readableKnowledge?: Engine.Options["readableKnowledge"]
  /** Long-term memory entries to inject into a run's system prompt. */
  memory?: Engine.MemorySource
  /** Why a run may no longer make tool calls. See `Engine.Options.authorize`. */
  authorize?: Engine.Options["authorize"]
  mayAnswer?: Engine.Options["mayAnswer"]
  ownedWait?: Engine.Options["ownedWait"]
  agentRefusal?: Engine.Options["agentRefusal"]
  delegates?: Engine.Options["delegates"]
  /** See `Engine.Options.spendTeams`. */
  spendTeams?: Engine.Options["spendTeams"]
  /** Rules that hold now. See `Engine.Options.floor`. */
  floor?: Engine.Options["floor"]
  /** See `Engine.Options.approveSwitch`. */
  approveSwitch?: Engine.Options["approveSwitch"]
  /** Content guards applied by the engine at each stage. */
  guards?: readonly Guard.Guard[]
  /** Known secret values redacted by the default memory-write guard when a memory is saved. */
  knownSecrets?: (runID: string) => readonly string[]
  /** Secret values removed from what these people write outside a run (`Engine.Options.secretsOf`). */
  secretsOf?: Engine.Options["secretsOf"]
  /** Reads workspace attachments referenced by run input and later messages. */
  attachments?: Model.AttachmentSource
  /** Files currently in a run's session workspace, for declared output file checks. */
  workspaceFiles?: (runID: string) => Promise<readonly { filename: string; mediaType?: string }[]>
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
  /** The model for a selection, optionally overriding the model name within its selected provider. */
  modelFor(selection?: Choice, model?: string): Model.Info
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
  // The agent's own model settings go over the platform's, for every model that may answer it.
  const settingsFor = (agent?: Choice): Settings => {
    const settings = options.settings(agent)
    return {
      ...settings,
      maxTokens: agent?.maxOutputTokens ?? settings.maxTokens,
      ...(agent?.effort ? { effort: agent.effort } : {}),
      ...(agent?.thinkingBudget ? { thinkingBudget: agent.thinkingBudget } : {}),
    }
  }
  const build = (settings: Settings, entry: ModelSettings) => {
    const shared = {
      apiKey: entry.apiKey,
      baseURL: entry.baseURL,
      model: entry.model,
      maxTokens: settings.maxTokens,
      capabilities: capabilitiesOf(entry),
      effort: settings.effort,
    }
    const adapter = (target: Pick<ModelSettings, "kind" | "apiKey" | "baseURL">) => {
      const input = { ...shared, apiKey: target.apiKey, baseURL: target.baseURL }
      return gated(
        target.kind === "anthropic"
          ? AnthropicModel.create({ ...input, thinking: settings.thinkingBudget })
          : OpenAIModel.create({ ...input, api: entry.api }),
        Provider.endpoint({ kind: target.kind, baseUrl: target.baseURL }),
      )
    }
    const base = live(adapter(entry), entry, adapter)
    const priced = entry.price ? withPrice(base, entry.price) : base
    return RetryModel.wrap(entry.providerID ? { ...priced, provider: entry.providerID } : priced, settings.retry)
  }
  const gated = (model: Model.Info, endpoint: string): Model.Info => {
    const { gate } = options
    if (!gate) return model
    const ask = () => {
      try {
        gate(endpoint)
      } catch (cause) {
        // A refusal is a decision, not an outage: nothing retries it or switches providers over it.
        throw new Model.Error("bad_request", cause instanceof Error ? cause.message : String(cause))
      }
    }
    const { stream } = model
    return {
      ...model,
      generate: async (request) => {
        ask()
        return model.generate(request)
      },
      ...(stream
        ? {
            stream: async (request, onDelta) => {
              ask()
              return stream(request, onDelta)
            },
          }
        : {}),
    }
  }
  /** `model` while the stored provider is what it was built from, otherwise one built from what is stored now. */
  const live = (
    model: Model.Info,
    entry: ModelSettings,
    adapter: (target: Pick<ModelSettings, "kind" | "apiKey" | "baseURL">) => Model.Info,
  ): Model.Info => {
    const { currentProvider } = options
    const { providerID } = entry
    if (!currentProvider || providerID === undefined) return model
    const current = async () => {
      const stored = await currentProvider(providerID).catch((cause: unknown) => {
        // Storage failed, which may pass and whose details are not for the run's reader.
        throw cause instanceof Model.Error
          ? cause
          : new Model.Error("provider", "The model provider could not be read.")
      })
      const same =
        stored.apiKey === entry.apiKey && stored.baseURL === entry.baseURL && (stored.kind ?? "") === (entry.kind ?? "")
      return same ? model : adapter(stored)
    }
    return {
      ...model,
      generate: async (request) => (await current()).generate(request),
      ...(model.stream
        ? {
            stream: async (request, onDelta) => {
              const target = await current()
              return target.stream ? target.stream(request, onDelta) : target.generate(request)
            },
          }
        : {}),
    }
  }
  const currentModel = (settings: Settings) => {
    if (options.model) return options.model
    const provider = settings.provider
    if (!provider) return unconfigured
    const key = JSON.stringify([
      provider,
      settings.fallbacks,
      settings.maxTokens,
      settings.effort,
      settings.thinkingBudget,
      settings.retry,
      settings.approvedSwitch,
    ])
    const cached = models.get(key)
    if (cached) return cached
    const primary = build(settings, provider)
    const built = FallbackModel.wrap(
      primary,
      (settings.fallbacks ?? []).map((entry) => build(settings, entry)),
      { approved: settings.approvedSwitch },
    )
    models.set(key, built)
    return built
  }
  const modelFor = (selection?: Choice, override?: string) => {
    if (options.model) return options.model
    const settings = settingsFor(selection && override !== undefined ? { ...selection, model: override } : selection)
    const provider = settings.provider
    if (!provider) return unconfigured
    const model = override ?? provider.model
    if (model === provider.model) return currentModel(settings)
    return currentModel({ ...settings, provider: { ...provider, model } })
  }
  const compactionOf = (settings: Settings) => {
    const { triggerTokens, keepRecent, model } = settings.compaction
    return {
      ...(triggerTokens === undefined ? {} : { triggerTokens }),
      keepRecent,
      // A model passed in is a test's script: every call, summaries included, goes to it.
      ...(model && options.model === undefined ? { model: build(settings, model) } : {}),
    }
  }
  const engine = Engine.create({
    settings: (agent?: Agent.Info) => {
      const settings = settingsFor(agent)
      return {
        model: currentModel(settings),
        ruleset: settings.permission,
        permissionTimeoutMs: settings.permissionTimeoutSeconds * 1000,
        unattendedOnAsk: settings.unattended?.onAsk ?? "reject",
        unattendedWaitMs: (settings.unattended?.waitSeconds ?? 86_400) * 1000,
        compaction: compactionOf(settings),
        context: windowOf(settings),
        toolOutputMaxChars: settings.toolOutputMaxChars,
        repeatLimit: settings.repeatLimit,
        quotas: settings.quotas,
        runLimits: settings.runLimits,
        leaseMs: settings.recovery.leaseSeconds * 1000,
        maxResumes: settings.recovery.maxResumes,
        // A model passed in is a test's script, and a title call would take a reply meant for a run.
        titles: options.model === undefined,
      }
    },
    agents,
    store: options.store,
    ...(options.memory ? { memory: options.memory } : {}),
    ...(options.authorize ? { authorize: options.authorize } : {}),
    ...(options.mayAnswer ? { mayAnswer: options.mayAnswer } : {}),
    ...(options.ownedWait ? { ownedWait: options.ownedWait } : {}),
    ...(options.readableKnowledge ? { readableKnowledge: options.readableKnowledge } : {}),
    ...(options.spendTeams ? { spendTeams: options.spendTeams } : {}),
    ...(options.agentRefusal ? { agentRefusal: options.agentRefusal } : {}),
    ...(options.delegates ? { delegates: options.delegates } : {}),
    ...(options.floor ? { floor: options.floor } : {}),
    ...(options.approveSwitch ? { approveSwitch: options.approveSwitch } : {}),
    ...(options.guards ? { guards: options.guards } : {}),
    ...(options.knownSecrets ? { knownSecrets: options.knownSecrets } : {}),
    ...(options.secretsOf ? { secretsOf: options.secretsOf } : {}),
    ...(options.attachments ? { attachments: options.attachments } : {}),
    ...(options.workspaceFiles ? { workspaceFiles: options.workspaceFiles } : {}),
    redactEphemeral: options.redactEphemeral,
    flushEphemeral: options.flushEphemeral,
  })
  return { config, engine, modelFor }
}

/**
 * The window every model that may get the request can hold: the smallest one recorded for the selected model and its
 * fallbacks. Undefined when none is recorded.
 */
function windowOf(settings: Settings) {
  const records = [settings.provider, ...(settings.fallbacks ?? [])].flatMap((entry) =>
    entry ? [capabilitiesOf(entry)] : [],
  )
  const sizes = records.flatMap((record) => (record.contextTokens === undefined ? [] : [record.contextTokens]))
  if (!sizes.length) return undefined
  // No reply can be longer than the largest output limit among the models that may answer.
  const output = Math.max(...records.map((record) => record.maxOutputTokens ?? settings.maxTokens))
  return { windowTokens: Math.min(...sizes), responseTokens: Math.min(settings.maxTokens, output) }
}

function capabilitiesOf(entry: ModelSettings) {
  return entry.capabilities ?? ModelCapabilities.resolve(entry.kind, entry.model, undefined, entry.price?.contextTokens)
}

/** Adds the model's configured price as `usage.cost` when the adapter did not report one. */
function withPrice(model: Model.Info, price: Price): Model.Info {
  const apply = (response: Model.Response): Model.Response =>
    response.usage && response.usage.cost === undefined
      ? { ...response, usage: { ...response.usage, cost: costOf(response.usage, price) } }
      : response
  return {
    id: model.id,
    generate: (request) => model.generate(request).then(apply),
    ...(model.stream ? { stream: (request, onDelta) => model.stream!(request, onDelta).then(apply) } : {}),
  }
}

export function costOf(
  usage: { input: number; output: number; cached?: number; cacheWrite?: number },
  price: Price,
): number {
  const cached = Math.min(Math.max(usage.cached ?? 0, 0), usage.input)
  const cacheWrite = Math.min(Math.max(usage.cacheWrite ?? 0, 0), usage.input - cached)
  const uncached = usage.input - cached - cacheWrite
  const inputCost =
    uncached * price.inputPerMTok +
    cached * (price.cachedPerMTok ?? price.inputPerMTok) +
    cacheWrite * (price.cacheWritePerMTok ?? price.inputPerMTok)
  return (inputCost + usage.output * price.outputPerMTok) / 1_000_000
}
