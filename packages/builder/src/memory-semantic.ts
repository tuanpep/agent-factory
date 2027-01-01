export * as MemorySemantic from "./memory-semantic"

import type { Model } from "@xone/agent/model"
import { OpenAIModel } from "@xone/agent/model/openai"
import { Memory } from "@xone/contracts/memory"
import { Provider } from "@xone/contracts/provider"
import type { Settings } from "@xone/contracts/settings"

import { MemoryStore } from "./memory-store"
import type { Processing } from "./processing"

export interface Input {
  store: MemoryStore.Store
  /** In place of the configured embedding model, for tests. */
  embedder?: Model.Embedder
  embedding: () => Settings.Info["memory"]["embedding"]
  /** A model provider with a usable API key. */
  provider: (id: string) => { baseUrl?: string; apiKey: string } | undefined
  processing?: Processing.Service
}

/**
 * Semantic recall over a memory store: entries are embedded after a write returns, and a search carries its query's
 * vector. With no embedding model, or when the model fails, the store answers lexically.
 */
export function create(deps: Input) {
  const { store } = deps
  const embedders = new Map<string, Model.Embedder>()
  const configured = (): Model.Embedder | undefined => {
    if (deps.embedder) return deps.embedder
    const setting = deps.embedding()
    const provider = setting && deps.provider(setting.provider)
    if (!setting || !provider) return undefined
    const { apiKey, baseUrl } = provider
    const key = JSON.stringify([setting.provider, setting.model, baseUrl ?? null, apiKey])
    const cached = embedders.get(key)
    if (cached) return cached
    const adapter = OpenAIModel.createEmbedder({
      apiKey,
      ...(baseUrl === undefined ? {} : { baseURL: baseUrl }),
      model: setting.model,
    })
    const plain: Model.Embedder = { id: `${setting.provider}/${setting.model}`, embed: (texts) => adapter.embed(texts) }
    const built = deps.processing?.embedder(plain, Provider.endpoint({ baseUrl })) ?? plain
    embedders.set(key, built)
    return built
  }

  /** Namespaces waiting for vectors, or `EVERY` of them, embedded one at a time. */
  const queued = new Set<string>()
  let worker = Promise.resolve()
  let stopped = false
  const enqueue = (namespace: string) => {
    if (stopped || queued.has(namespace) || !configured()) return
    queued.add(namespace)
    worker = worker.then(async () => {
      queued.delete(namespace)
      // What fails stays without a vector and lexically searchable; the next write or process takes it up.
      await embed(namespace === EVERY ? undefined : namespace).catch((cause: unknown) =>
        console.error(`Could not index memory: ${failure(cause as Error)}`),
      )
    })
  }
  const embed = async (namespace: string | undefined) => {
    const embedder = configured()
    if (!embedder || stopped) return
    const pending = await store.pendingEmbeddings(embedder.id, namespace)
    // Providers limit how much one request may hold.
    for (let start = 0; start < pending.length && !stopped; start += EMBED_BATCH) {
      const batch = pending.slice(start, start + EMBED_BATCH)
      const vectors = await embedder.embed(batch.map((entry) => entry.text))
      if (vectors.length !== batch.length)
        throw new Error(`The embedding model returned ${vectors.length} vectors for ${batch.length} memories`)
      for (const [index, entry] of batch.entries()) {
        if (stopped) return
        // The store refuses a vector for an entry that was changed, deleted or withdrawn meanwhile.
        await store.setEmbedding(entry.id, entry.revision, { model: embedder.id, vector: vectors[index]! })
      }
    }
  }
  const failure = (cause: Error) => {
    const setting = deps.embedding()
    const key = setting && deps.provider(setting.provider)?.apiKey
    return (key ? cause.message.replaceAll(key, "[redacted]") : cause.message).slice(0, 500)
  }
  const queryVector = async (query: string): Promise<MemoryStore.Embedding | undefined> => {
    const embedder = configured()
    if (!embedder) return undefined
    const vector = await embedder
      .embed([Memory.redact(query)])
      .then((vectors) => vectors[0])
      .catch(() => undefined)
    return vector && { model: embedder.id, vector }
  }

  const semantic: MemoryStore.Store = {
    ...store,
    async save(namespace, text, options) {
      const saved = await store.save(namespace, text, options)
      enqueue(saved.namespace)
      return saved
    },
    async update(namespace, id, input) {
      const updated = await store.update(namespace, id, input)
      if (updated) enqueue(namespace)
      return updated
    },
    async setPreferences(userID, input) {
      const saved = await store.setPreferences(userID, input)
      // Opting back in: the vectors dropped on opt-out are made again.
      if (!saved.optedOut) enqueue(EVERY)
      return saved
    },
    async list(namespace, options = {}) {
      const query = options.query?.trim()
      const userID = MemoryStore.userOf(namespace)
      // Nothing of a user who opted out goes to the embedding provider.
      const withheld = userID !== undefined && (await store.preferences(userID)).optedOut
      const vector = query && !withheld ? await queryVector(query) : undefined
      return store.list(namespace, vector ? { ...options, vector } : options)
    },
  }

  return {
    store: semantic,
    /** Embeds whatever has no vector for the configured model. Call once providers and settings are loaded. */
    resume: () => enqueue(EVERY),
    /** Starts no more indexing and writes no more vectors. */
    stop: () => {
      stopped = true
    },
    settled: async () => {
      // Jobs queued while waiting extend the chain.
      let seen: Promise<void> | undefined
      while (seen !== worker) await (seen = worker)
    },
  }
}

const EVERY = ""
/** Entries sent in one embedding request. */
const EMBED_BATCH = 96
