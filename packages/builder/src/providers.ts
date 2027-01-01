export * as Providers from "./providers"

import { Model } from "@xone/agent/model"
import { AnthropicModel } from "@xone/agent/model/anthropic"
import { ModelCapabilities } from "@xone/agent/model/capabilities"
import { OpenAIModel } from "@xone/agent/model/openai"
import { RetryModel } from "@xone/agent/model/retry"
import type { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import type { AgentTest } from "@xone/contracts/agent-test"
import type { Audit } from "@xone/contracts/audit"
import { Id } from "@xone/contracts/id"
import { Provider } from "@xone/contracts/provider"
import type { Registry } from "@xone/contracts/registry"
import type { Settings } from "@xone/contracts/settings"

import type { Builder } from "./builder"
import { conflictFields, inUse, message, zodErrors } from "./domains/shared"
import { Hash } from "./hash"
import { Latest } from "./latest"
import type { ProviderStore } from "./provider-store"
import { Revision } from "./revision"
import type { SecretBox } from "./secret-box"

/** Everything model providers need from the Builder. Functions are read at call time, so settings stay live. */
export interface Input {
  store: ProviderStore.Store
  /** Unset without a secret keyring: no key can then be stored or read. */
  secretBox: Awaited<ReturnType<typeof SecretBox.create>> | undefined
  maxTokens: () => number
  retry: () => Settings.Info["retry"]
  profiles: () => Settings.Info["modelProfiles"]
  compactionModel: () => Settings.Info["compaction"]["model"]
  /** Refuses a call to a service that is not approved for processing, once enforced. */
  processing: (kind: "model" | "judge", url: string) => void
  specs: () => AgentSpecContract.Info[]
  releaseUsersOf: (id: string) => { name: string }[]
  guardrails: () => Registry.Of<"guardrail">[]
  listCases: (agentID: string) => Promise<AgentTest.Case[]>
  /** The Builder's write queue. */
  serialize: <T>(task: () => Promise<T>) => Promise<T>
  /** Recompiles every agent. */
  refresh: () => void
  /** Restarts background work that waits for a usable provider. */
  resume: () => void
  recordConfig: (
    type: Audit.ConfigType,
    actor: string | null,
    target: string,
    version: number | null,
    hash: string | null,
  ) => Promise<unknown>
}

export async function create(deps: Input) {
  const { store, secretBox } = deps
  const providerRecords = new Map<string, ProviderStore.Record>()
  const providerRevisions = new Map<string, number>()
  const providerKeys = new Map<string, string>()
  const providerKeyErrors = new Map<string, string>()
  const classifierModels = new Map<string, Model.Info>()
  /** The provider's key, or why it has none. Nothing is stored, so callers can apply it together with its record. */
  const openProvider = async (record: ProviderStore.Record): Promise<{ key: string } | { error: string }> => {
    const { name, id } = record.info
    if (!secretBox)
      return { error: `The API key for model provider '${name}' cannot be decrypted: no secret keyring is configured` }
    return secretBox.open(id, "API_KEY", record.sealed, "provider-key").then(
      (key) => ({ key }),
      (cause: unknown) => ({
        error: `The API key for model provider '${name}' could not be decrypted: ${message(cause)}`,
      }),
    )
  }
  /** Moves on every provider write this process applies to the maps below. */
  let providerWrites = 0
  const setProvider = (entry: Revision.Entry<ProviderStore.Record>, opened: { key: string } | { error: string }) => {
    const { id } = entry.value.info
    providerRecords.set(id, entry.value)
    providerRevisions.set(id, entry.revision)
    providerKeys.delete(id)
    providerKeyErrors.delete(id)
    if ("key" in opened) providerKeys.set(id, opened.key)
    else providerKeyErrors.set(id, opened.error)
  }
  const forgetProvider = (id: string) => {
    providerRecords.delete(id)
    providerRevisions.delete(id)
    providerKeys.delete(id)
    providerKeyErrors.delete(id)
  }
  /** Loads what other processes changed; true when something did. */
  const refreshProviders = Latest.loader({
    writes: () => providerWrites,
    load: async () => {
      const entries = await store.entries()
      const changed = entries.filter((entry) => providerRevisions.get(entry.value.info.id) !== entry.revision)
      return {
        entries,
        opened: await Promise.all(changed.map(async (entry) => ({ entry, key: await openProvider(entry.value) }))),
      }
    },
    apply: ({ entries, opened }) => {
      const stored = new Set(entries.map((entry) => entry.value.info.id))
      const removed = [...providerRecords.keys()].filter((id) => !stored.has(id))
      removed.forEach(forgetProvider)
      opened.forEach((item) => setProvider(item.entry, item.key))
      return removed.length > 0 || opened.length > 0
    },
  })
  await refreshProviders()
  /** The provider as stored now. Every model call asks, so a key replaced or removed anywhere is not used again. */
  const currentProvider = async (id: string) => {
    const name = providerRecords.get(id)?.info.name ?? id
    if (await refreshProviders()) deps.refresh()
    const record = providerRecords.get(id)
    if (!record) throw new Model.Error("auth", `Model provider '${name}' was removed.`)
    const apiKey = providerKeys.get(id)
    if (apiKey === undefined)
      throw new Model.Error(
        "auth",
        providerKeyErrors.get(id) ?? `The API key for model provider '${name}' is unavailable.`,
      )
    const { kind, baseUrl } = record.info
    return { kind, apiKey, ...(baseUrl === undefined ? {} : { baseURL: baseUrl }) }
  }

  function capabilities(info: Provider.Info) {
    return Object.fromEntries(info.models.map((model) => [model, ModelCapabilities.of(info, model)]))
  }

  /** Resolves a Studio provider and model choice through the Model port. */
  function model(providerID: string, requestedModel?: string, purpose: "model" | "judge" = "model"): Model.Info {
    const record = providerRecords.get(providerID)
    if (!record) throw new Error(`Unknown model provider '${providerID}'.`)
    const apiKey = providerKeys.get(providerID)
    if (apiKey === undefined)
      throw new Error(
        providerKeyErrors.get(providerID) ?? `The API key for model provider '${record.info.name}' is unavailable.`,
      )
    const modelName = requestedModel ?? record.info.models[0]
    if (modelName === undefined) throw new Error(`Model provider '${record.info.name}' has no models.`)
    if (!record.info.models.includes(modelName))
      throw new Error(`Model '${modelName}' is not available in provider '${record.info.name}'.`)
    const key = JSON.stringify([
      providerID,
      purpose,
      apiKey,
      modelName,
      record.info.baseUrl,
      record.info.api,
      deps.maxTokens(),
      deps.retry(),
      record.info.capabilities?.[modelName],
    ])
    const cached = classifierModels.get(key)
    if (cached) return cached
    const shared = {
      apiKey,
      model: modelName,
      maxTokens: deps.maxTokens(),
      capabilities: ModelCapabilities.of(record.info, modelName),
      ...(record.info.baseUrl ? { baseURL: record.info.baseUrl } : {}),
    }
    const base =
      record.info.kind === "anthropic"
        ? AnthropicModel.create(shared)
        : OpenAIModel.create({ ...shared, api: record.info.api })
    const checked: Model.Info = {
      id: base.id,
      async generate(request) {
        const current = await currentProvider(providerID)
        if (current.apiKey !== apiKey || current.baseURL !== record.info.baseUrl)
          return model(providerID, requestedModel, purpose).generate(request)
        try {
          deps.processing(purpose, Provider.endpoint(record.info))
        } catch (cause) {
          // A refusal is a decision, not an outage: nothing retries it or switches providers over it.
          throw new Model.Error("bad_request", message(cause))
        }
        return base.generate(request)
      },
    }
    const built = RetryModel.wrap(checked, deps.retry())
    classifierModels.set(key, built)
    return built
  }

  const api: Builder.Info["providers"] = {
    list: () =>
      [...providerRecords.values()]
        .map((record) => ({
          ...structuredClone(record.info),
          revision: providerRevisions.get(record.info.id) ?? 1,
          resolved: capabilities(record.info),
        }))
        .toSorted((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id)),
    get: (id) => {
      const record = providerRecords.get(id)
      return record
        ? {
            ...structuredClone(record.info),
            revision: providerRevisions.get(id) ?? 1,
            resolved: capabilities(record.info),
          }
        : undefined
    },
    create: (input, actor) =>
      deps.serialize(async () => {
        const parsed = Provider.CreateInput.safeParse(input)
        if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
        const data = parsed.data
        if ([...providerRecords.values()].some((record) => record.info.name.toLowerCase() === data.name.toLowerCase()))
          return { errors: [{ path: ["name"], message: `A model provider named '${data.name}' already exists` }] }
        if (!secretBox)
          return {
            errors: [
              {
                path: ["apiKey"],
                message:
                  "Model provider API keys need a secret keyring; set XONE_SECRET_KEYS and XONE_SECRET_KEY_ACTIVE",
              },
            ],
          }
        const now = new Date().toISOString()
        const id = Id.create("provider")
        const info: Provider.Info = {
          id,
          name: data.name,
          kind: data.kind ?? "openai-compatible",
          ...(data.api === undefined || data.kind === "anthropic" ? {} : { api: data.api }),
          models: data.models,
          ...(data.baseUrl === undefined ? {} : { baseUrl: data.baseUrl }),
          ...(data.pricing === undefined ? {} : { pricing: data.pricing }),
          ...(data.capabilities === undefined ? {} : { capabilities: data.capabilities }),
          createdAt: now,
          updatedAt: now,
        }
        const sealed = await secretBox.seal(id, "API_KEY", data.apiKey, "provider-key")
        const record: ProviderStore.Record = { info, sealed }
        const entry = await store.create(record)
        setProvider(entry, { key: data.apiKey })
        providerWrites++
        deps.refresh()
        await deps.recordConfig(
          "config.provider.created",
          actor?.id ?? null,
          id,
          entry.revision,
          Hash.sha256({ info, apiKey: true }),
        )
        return {
          provider: {
            ...structuredClone(info),
            revision: entry.revision,
            resolved: capabilities(info),
          },
        }
      }),
    update: (id, input, actor) =>
      deps.serialize(async () => {
        // Without a revision the write is based on what this server had shown, not on what it reads now.
        const known = providerRevisions.get(id)
        await refreshProviders()
        const previous = providerRecords.get(id)
        if (!previous) return undefined
        const { revision: requestedRevision, ...body } = input
        const parsed = Provider.UpdateInput.omit({ revision: true }).safeParse(body)
        if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
        const data = parsed.data
        const expectedRevision = requestedRevision ?? known ?? 0
        if (
          [...providerRecords.values()].some(
            (record) => record.info.id !== id && record.info.name.toLowerCase() === data.name.toLowerCase(),
          )
        )
          return { errors: [{ path: ["name"], message: `A model provider named '${data.name}' already exists` }] }
        const kind = data.kind ?? previous.info.kind
        if (data.apiKey === undefined && (data.baseUrl !== previous.info.baseUrl || kind !== previous.info.kind))
          return {
            errors: [
              {
                path: ["apiKey"],
                message: "Enter the API key again: the stored key is only for the previous base URL and kind",
              },
            ],
          }
        let sealed = previous.sealed
        if (data.apiKey !== undefined) {
          if (!secretBox)
            return {
              errors: [
                {
                  path: ["apiKey"],
                  message:
                    "Model provider API keys need a secret keyring; set XONE_SECRET_KEYS and XONE_SECRET_KEY_ACTIVE",
                },
              ],
            }
          sealed = await secretBox.seal(id, "API_KEY", data.apiKey, "provider-key")
        }
        const api = kind === "anthropic" ? undefined : (data.api ?? previous.info.api)
        const info: Provider.Info = {
          id: previous.info.id,
          name: data.name,
          kind,
          ...(api === undefined ? {} : { api }),
          models: data.models,
          ...(data.baseUrl === undefined ? {} : { baseUrl: data.baseUrl }),
          ...(data.pricing === undefined ? {} : { pricing: data.pricing }),
          capabilities: data.capabilities ?? previous.info.capabilities,
          createdAt: previous.info.createdAt,
          updatedAt: new Date().toISOString(),
        }
        const record: ProviderStore.Record = { info, sealed }
        let entry: Revision.Entry<ProviderStore.Record>
        try {
          entry = await store.update(record, expectedRevision)
        } catch (cause) {
          if (!(cause instanceof Revision.ConflictError)) throw cause
          const current = cause.current as Revision.Entry<ProviderStore.Record> | undefined
          if (current) setProvider(current, await openProvider(current.value))
          else forgetProvider(id)
          providerWrites++
          deps.refresh()
          return {
            conflict: {
              fields: conflictFields("The model provider changed in storage; reload and retry."),
              current: current ? { ...current.value.info, revision: current.revision } : undefined,
            },
          }
        }
        setProvider(entry, data.apiKey !== undefined ? { key: data.apiKey } : await openProvider(entry.value))
        providerWrites++
        deps.refresh()
        deps.resume()
        await deps.recordConfig(
          "config.provider.updated",
          actor?.id ?? null,
          id,
          entry.revision,
          Hash.sha256({ info, apiKeyUpdated: data.apiKey !== undefined }),
        )
        return {
          provider: {
            ...structuredClone(info),
            revision: entry.revision,
            resolved: capabilities(info),
          },
        }
      }),
    remove: (id, actor) =>
      deps.serialize(async () => {
        const previous = providerRecords.get(id)
        if (!previous) return false
        const users = [
          ...new Set([
            ...deps
              .specs()
              .filter(
                (spec) =>
                  spec.provider === id ||
                  spec.completion?.judge?.provider === id ||
                  spec.fallbacks.some((fallback) => fallback.provider === id),
              ),
            ...deps.releaseUsersOf(id),
          ]),
        ]
        if (users.length) return inUse(["id"], "Used by agents", users)
        const profile = deps
          .profiles()
          .find((entry) => entry.provider === id || entry.fallbacks.some((fallback) => fallback.provider === id))
        if (profile) return { errors: [{ path: ["id"], message: `Used by model profile '${profile.id}'` }] }
        if (deps.compactionModel()?.provider === id)
          return { errors: [{ path: ["id"], message: "Used by the compaction model" }] }
        const guardrails = deps
          .guardrails()
          .filter((item) => item.spec.type === "classifier" && item.spec.provider === id)
        if (guardrails.length) return inUse(["id"], "Used by guardrails", guardrails)
        const testCases = (
          await Promise.all(
            deps
              .specs()
              .map(async ({ id: agentID }) =>
                (await deps.listCases(agentID)).filter(
                  (testCase) =>
                    testCase.assertions.some((assertion) => assertion.type === "judge" && assertion.provider === id) ||
                    (testCase.conversation?.type === "simulated" && testCase.conversation.provider === id),
                ),
              ),
          )
        ).flat()
        if (testCases.length) return inUse(["id"], "Used by agent tests", testCases)
        const revision = providerRevisions.get(id) ?? null
        await store.remove(id)
        forgetProvider(id)
        providerWrites++
        deps.refresh()
        await deps.recordConfig(
          "config.provider.removed",
          actor?.id ?? null,
          id,
          revision,
          Hash.sha256({ info: previous.info, apiKey: true }),
        )
        return true
      }),
  }

  /** Reads the stored providers again; the returned function swaps them in. */
  async function prepareReload() {
    const entries = await store.entries()
    const opened = await Promise.all(entries.map((entry) => openProvider(entry.value)))
    return () => {
      for (const map of [providerRecords, providerRevisions, providerKeys, providerKeyErrors]) map.clear()
      entries.forEach((entry, index) => setProvider(entry, opened[index]!))
      providerWrites++
    }
  }

  return {
    api,
    records: providerRecords as ReadonlyMap<string, ProviderStore.Record>,
    keys: providerKeys as ReadonlyMap<string, string>,
    keyErrors: providerKeyErrors as ReadonlyMap<string, string>,
    current: currentProvider,
    refresh: refreshProviders,
    model,
    capabilities,
    prepareReload,
  }
}
