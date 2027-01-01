export * as KnowledgeBases from "./knowledge-bases"

import type { Model } from "@xone/agent/model"
import { OpenAIModel } from "@xone/agent/model/openai"
import type { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import type { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"
import { Knowledge } from "@xone/contracts/knowledge"
import { Provider } from "@xone/contracts/provider"
import type { Settings } from "@xone/contracts/settings"
import type { Native } from "@xone/tools/native"

import { Access } from "./access"
import type { Artifacts } from "./artifacts"
import type { Builder } from "./builder"
import { Extract } from "./extract"
import type { FileStore } from "./file-store"
import { KnowledgeFiles } from "./knowledge-files"
import { KnowledgeIndex } from "./knowledge-index"
import type { KnowledgeStore } from "./knowledge-store"
import type { Ocr } from "./ocr"
import type { Processing } from "./processing"
import { DoclingOcr } from "./ocr/docling"
import { Reranker } from "./reranker"
import { HttpReranker } from "./reranker/http"
import type { SensitiveData } from "./sensitive-data"

/** Everything knowledge needs from the Builder. Functions are read at call time, so settings and providers stay live. */
export interface Input {
  store: KnowledgeStore.Store
  files: FileStore.Store
  runs: Builder.Options["runs"]
  artifacts?: Artifacts.Service
  /** In place of the configured embedding model, for tests. */
  embedder?: Model.Embedder
  embedding: () => Settings.Info["knowledge"]["embedding"]
  /** Whether passages are indexed with their document name and headings. */
  context: () => boolean
  reranker: () => Settings.Info["knowledge"]["reranker"]
  ocr: () => Settings.Info["knowledge"]["ocr"]
  approvedInternalHosts: () => readonly string[]
  processing: Processing.Service
  sensitiveData: Pick<SensitiveData.Service, "screen" | "stored">
  resolveSecret: (name: string) => Promise<string | undefined>
  /** A model provider with a usable API key. */
  provider: (id: string) => { baseUrl?: string; apiKey: string } | undefined
  /** The provider as stored now; throws when it was removed or its key is unusable. */
  currentProvider: (id: string) => Promise<{ apiKey: string; baseURL?: string }>
  /** Why this base cannot be removed, when agents or releases still use it. */
  removalBlocked: (id: string) => { errors: AgentSpecContract.FieldError[] } | undefined
  /** The Builder's write queue, shared so knowledge writes never interleave with other writes. */
  serialize: <T>(task: () => Promise<T>) => Promise<T>
  /** Recompiles agents after a base is saved or removed. */
  refresh: () => void
  zodErrors: (issues: readonly { path: PropertyKey[]; message: string }[]) => AgentSpecContract.FieldError[]
  hidden?: (baseID: string, actor: Auth.Actor) => boolean
  /** Which bases a search covers; a named base outside the requested workspace is still searched when reachable. */
  reach?: (actor: Auth.Actor, workspaceID?: string) => (baseID: string) => boolean
  /** Whether a run's output may be copied into this base by this caller. */
  mayPromote?: (run: { id: string; userID?: string }, baseID: string, actor: Auth.Actor) => boolean
  placed?: (baseID: string, actor: Auth.Actor) => Promise<void>
  authorizeCreate?: (actor: Auth.Actor) => void
  authorizeWrite?: (baseID: string, actor: Auth.Actor) => void
  /** Extra readers granted by an approved access request. */
  grantedRead?: (baseID: string, userID: string) => boolean
}

export async function create(deps: Input) {
  const { store } = deps
  /** Compile cache of the stored bases: agents compile and the knowledge tool resolves access from it. */
  const records = new Map<string, Knowledge.Info>()
  for (const base of await store.listBases()) records.set(base.id, base)
  const canRead = (base: Knowledge.Info, actor?: Auth.Actor) =>
    (!actor || Access.canReadKnowledge(base, actor) || deps.grantedRead?.(base.id, actor.id) === true) &&
    !(actor && deps.hidden?.(base.id, actor))
  const canRetrieve = (base: Knowledge.Info, userID: string | undefined) =>
    Access.canRetrieveKnowledge(base, userID) || (userID !== undefined && deps.grantedRead?.(base.id, userID) === true)
  const requireManage = (base: Knowledge.Info, actor: Auth.Actor) => {
    if (!Access.canManage(base.ownerID, actor))
      throw new Access.ForbiddenError("Only the knowledge base owner or an admin may change it")
    deps.authorizeWrite?.(base.id, actor)
  }
  async function ingest(
    base: Knowledge.Info,
    upload: Builder.Upload & { extractAs?: string },
  ): Promise<Builder.SavedKnowledgeDocument> {
    if (upload.bytes.byteLength > Knowledge.MAX_DOCUMENT_BYTES)
      return {
        errors: [{ path: ["file"], message: `The document is larger than ${Knowledge.MAX_DOCUMENT_BYTES} bytes` }],
      }
    const documents = await store.listDocuments(base.id)
    if (documents.some((document) => document.name.toLowerCase() === upload.name.toLowerCase()))
      return {
        errors: [{ path: ["name"], message: `The knowledge base already has a document named '${upload.name}'` }],
      }
    // With an OCR service a PDF is read again in the background, and a scan no longer needs a text layer.
    const ocr = deps.ocr() !== undefined && (upload.extractAs ?? upload.name).toLowerCase().endsWith(".pdf")
    const extracted = await Extract.document(upload.bytes, upload.extractAs ?? upload.name).catch((cause: unknown) =>
      ocr && cause instanceof Extract.NoText ? { text: "", pages: [] } : (cause as Error),
    )
    if (extracted instanceof Error) return { errors: [{ path: ["file"], message: extracted.message }] }
    const screened = await screenUpload(extracted.pages ?? [extracted.text])
    if ("refused" in screened) return { errors: [{ path: ["file"], message: screened.refused }] }
    const text = screened.changed ? screened.pages.join("\n\n") : extracted.text
    // A text file is kept redacted too; another format keeps its original, which search and reads never show.
    const bytes =
      screened.changed && /\.(txt|md|markdown|csv|json)$/i.test(upload.name)
        ? new TextEncoder().encode(text)
        : upload.bytes
    const context = deps.context()
    const chunks = passages(
      screened.changed ? (extracted.pages ? screened.pages : text) : (extracted.pages ?? extracted.text),
      upload.name,
      context,
    )
    const background = ocr || configuredEmbedder() !== undefined
    const document: Knowledge.Document = {
      id: Id.create("knowledgeDocument"),
      knowledgeBaseID: base.id,
      name: upload.name,
      contentType: upload.contentType,
      sizeBytes: upload.bytes.byteLength,
      chars: text.length,
      chunks: chunks.length,
      uploadedAt: new Date().toISOString(),
      revision: KnowledgeIndex.revision(upload.bytes),
      indexVersion: KnowledgeIndex.version(context),
      ...(background ? { indexing: "running" as const } : {}),
    }
    await KnowledgeFiles.put(deps.files, document, bytes, text)
    try {
      await store.addDocument(document, chunks)
    } catch (cause) {
      await deps.files.remove(KnowledgeFiles.keys(document))
      throw cause
    }
    const updated = await store.getBase(base.id)
    if (updated) records.set(base.id, updated)
    if (background) enqueue(document.id)
    return { document }
  }
  /** The pages of a new document under the sensitive data policy. */
  const screenUpload = async (
    pages: string[],
  ): Promise<{ refused: string } | { pages: string[]; changed: boolean }> => {
    const screened = await Promise.all(pages.map((page) => deps.sensitiveData.screen("upload", page)))
    const refused = screened.find((entry) => "refused" in entry)
    if (refused && "refused" in refused) return { refused: refused.refused }
    const next = screened.map((entry) => ("content" in entry ? entry.content : ""))
    return { pages: next, changed: next.some((page, index) => page !== pages[index]) }
  }
  /** Documents waiting for OCR or vectors, one at a time so uploads do not crowd the services. */
  const queued = new Set<string>()
  let worker = Promise.resolve()
  let stopped = false
  const shutdown = new AbortController()
  const enqueue = (documentID: string) => {
    if (stopped || queued.has(documentID)) return
    queued.add(documentID)
    worker = worker.then(async () => {
      queued.delete(documentID)
      // A store that fails leaves the document `running`, for the next process to take up.
      await indexDocument(documentID).catch((cause: unknown) =>
        console.error(`Could not index knowledge document ${documentID}:`, cause),
      )
    })
  }
  /**
   * Calls the services outside the write queue, which other writes must not wait on; only results are written inside
   * it. A document the OCR service could not read is still embedded from its text layer, then marked failed.
   */
  const indexDocument = async (documentID: string) => {
    if (stopped) return
    const ocrFailure = await readWithOcr(documentID).catch((cause: unknown) => failure(cause as Error))
    const document = await store.getDocument(documentID)
    if (document?.indexing !== "running") return
    const embedder = document.chunks ? configuredEmbedder() : undefined
    const outcome = embedder
      ? await embedPassages(embedder, await store.documentPassages(documentID)).catch((cause: unknown) =>
          failure(cause as Error),
        )
      : document.chunks
        ? deps.embedding()
          ? failure(new Error(NO_KEY))
          : undefined
        : failure(new Error("The document has no text layer and no OCR service has read it"))
    await deps.serialize(async () => {
      // A reindex or removal meanwhile has already settled this document.
      if (stopped || (await store.getDocument(documentID))?.indexing !== "running") return
      if (outcome && "vectors" in outcome) {
        await store.setEmbedding(documentID, outcome)
        if (ocrFailure) await store.setIndexing(documentID, ocrFailure)
      } else await store.setIndexing(documentID, ocrFailure ?? outcome)
    })
  }
  /** Replaces the passages of a PDF with what the OCR service reads, once per document. */
  const readWithOcr = async (documentID: string): Promise<undefined> => {
    const found = await store.getDocument(documentID)
    const setting = deps.ocr()
    if (found?.indexing !== "running" || !setting) return
    const original = await unread(found)
    if (!original) return
    const read = await ocrPort(setting).convert(
      { name: "original.pdf", bytes: new Uint8Array(await original.arrayBuffer()) },
      shutdown.signal,
    )
    if (!read.join("").trim()) throw new Error("The OCR service found no text in the document")
    const screened = await screenUpload(read)
    if ("refused" in screened) throw new Error(screened.refused)
    const text = screened.pages.join("\n\n").trim()
    await deps.serialize(async () => {
      const document = await store.getDocument(documentID)
      if (stopped || document?.indexing !== "running") return
      const context = deps.context()
      const chunks = passages(screened.pages, document.name, context)
      await deps.files.put(KnowledgeFiles.keys(document)[1], text, KnowledgeFiles.TEXT_TYPE)
      await store.replaceChunks(
        { ...document, chars: text.length, chunks: chunks.length, indexVersion: KnowledgeIndex.version(context) },
        chunks,
      )
      // Last, so a process that dies before this reads the document again.
      await KnowledgeFiles.putPages(deps.files, document, screened.pages)
    })
  }
  /** The stored original of a PDF, the only kind with pages; nothing for other documents. */
  const pdfOriginal = async (document: Knowledge.Document): Promise<Blob | undefined> => {
    if (document.contentType !== "application/pdf" && !document.name.toLowerCase().endsWith(".pdf")) return
    const original = await deps.files.get(KnowledgeFiles.keys(document)[0])
    return original && (await original.slice(0, 4).text()) === "%PDF" ? original : undefined
  }
  /** The original of a PDF the OCR service has yet to read. */
  const unread = async (document: Knowledge.Document): Promise<Blob | undefined> =>
    (await KnowledgeFiles.pages(deps.files, document)) ? undefined : pdfOriginal(document)
  const ocrPort = ({ url, apiKeyRef, timeoutMs }: NonNullable<Settings.Info["knowledge"]["ocr"]>): Ocr.Port =>
    DoclingOcr.create({
      url,
      ...(apiKeyRef === undefined ? {} : { apiKey: () => secretValue(apiKeyRef) }),
      approvedInternalHosts: deps.approvedInternalHosts(),
      gate: deps.processing.gate("ocr"),
      timeoutMs,
    })
  const secretValue = async (name: string) => {
    const value = await deps.resolveSecret(name)
    if (!value) throw new Error(`The secret '${name}' has no value`)
    return value
  }
  const failure = (cause: Error): KnowledgeStore.Indexing => {
    const setting = deps.embedding()
    const key = setting && deps.provider(setting.provider)?.apiKey
    const message = key ? cause.message.replaceAll(key, "[redacted]") : cause.message
    return { state: "failed", error: message.slice(0, 500) }
  }
  const toolStore: NonNullable<Native.Options["knowledge"]> = {
    async list({ baseIDs, userID }) {
      return baseIDs.flatMap((id) => {
        const base = records.get(id)
        return base && canRetrieve(base, userID)
          ? [{ id: base.id, name: base.name, description: base.description }]
          : []
      })
    },
    async search({ baseIDs, userID, query, limit }) {
      const allowed = baseIDs.filter((id) => {
        const base = records.get(id)
        return base !== undefined && canRetrieve(base, userID)
      })
      if (!allowed.length) return []
      return search(allowed, query, limit)
    },
    async read({ baseIDs, userID, documentID }) {
      const document = await store.getDocument(documentID)
      if (!document || !baseIDs.includes(document.knowledgeBaseID)) return undefined
      const base = records.get(document.knowledgeBaseID)
      if (!base || !canRetrieve(base, userID)) return undefined
      const found = await store.documentPassages(documentID)
      return {
        document,
        knowledgeBaseName: base.name,
        chunks: found.map((passage) => passage.text),
        locations: found.map(({ heading, page }) => ({ heading, page })),
      }
    },
  }
  const embedders = new Map<string, Model.Embedder>()
  const configuredEmbedder = (): Model.Embedder | undefined => {
    if (deps.embedder) return deps.embedder
    const setting = deps.embedding()
    if (!setting) return undefined
    const provider = deps.provider(setting.provider)
    if (!provider) return undefined
    const { apiKey, baseUrl } = provider
    const key = JSON.stringify([setting.provider, setting.model, baseUrl ?? null, apiKey])
    const cached = embedders.get(key)
    if (cached) return cached
    const adapter = OpenAIModel.createEmbedder({
      apiKey,
      ...(baseUrl === undefined ? {} : { baseURL: baseUrl }),
      model: setting.model,
    })
    const built: Model.Embedder = {
      id: `${setting.provider}/${setting.model}`,
      embed: async (texts) => {
        const current = await deps.currentProvider(setting.provider)
        if (current.apiKey !== apiKey || current.baseURL !== baseUrl)
          throw new Error("The embedding provider changed; try again")
        deps.processing.check("embedding", Provider.endpoint({ baseUrl }))
        return adapter.embed(texts)
      },
    }
    embedders.set(key, built)
    return built
  }
  const passages = (source: string | string[], name: string, context: boolean) =>
    KnowledgeIndex.chunk(source, context ? { name } : {})
  /**
   * What the OCR service read, else the stored original for a PDF, which alone has pages; other documents keep the text
   * already extracted. Undefined keeps the passages a document has, as for a scan nothing has read yet.
   */
  const source = async (document: Knowledge.Document): Promise<string | string[] | undefined> => {
    const raw = await unscreened(document)
    // Documents taken in before the policy was enforced are redacted when they are read again.
    if (Array.isArray(raw)) return Promise.all(raw.map(deps.sensitiveData.stored))
    return raw === undefined ? undefined : deps.sensitiveData.stored(raw)
  }
  const unscreened = async (document: Knowledge.Document): Promise<string | string[] | undefined> => {
    const read = await KnowledgeFiles.pages(deps.files, document)
    if (read) return read
    const original = document.chunks ? await pdfOriginal(document) : undefined
    if (original) return (await Extract.document(new Uint8Array(await original.arrayBuffer()), "original.pdf")).pages
    return KnowledgeFiles.text(deps.files, document)
  }
  const embedPassages = async (
    embedder: Model.Embedder,
    chunks: readonly KnowledgeIndex.Passage[],
  ): Promise<KnowledgeStore.ChunkEmbedding> => {
    const texts = chunks.map(KnowledgeIndex.indexed)
    const vectors: number[][] = []
    // Providers limit how much one request may hold.
    for (let start = 0; start < texts.length && !stopped; start += EMBED_BATCH)
      vectors.push(...(await embedder.embed(texts.slice(start, start + EMBED_BATCH))))
    if (vectors.length !== texts.length || vectors.some((vector) => !vector.length))
      throw new Error(`The embedding model returned ${vectors.length} vectors for ${texts.length} passages`)
    return { model: embedder.id, vectors }
  }
  const embedQuery = async (embedder: Model.Embedder, query: string): Promise<number[] | undefined> => {
    const vector = await embedder
      .embed([query])
      .then((vectors) => vectors[0])
      .catch(() => undefined)
    return vector?.length ? vector : undefined
  }
  const search = async (
    baseIDs: readonly string[],
    query: string,
    limit: number,
    mode: Knowledge.SearchMode = "hybrid",
  ): Promise<Knowledge.Hit[]> => {
    if (!baseIDs.length) return []
    // `keyword` shows the store's own ranking, without any model.
    const reranker = mode === "hybrid" ? deps.reranker() : undefined
    const hits = await ranked(baseIDs, query, reranker ? Math.max(limit, reranker.candidates) : limit, mode)
    return reranker && hits.length > 1 ? (await rerank(reranker, query, hits)).slice(0, limit) : hits.slice(0, limit)
  }
  const ranked = async (baseIDs: readonly string[], query: string, limit: number, mode: Knowledge.SearchMode) => {
    const embedder = mode === "hybrid" ? configuredEmbedder() : undefined
    const vector = embedder && (await embedQuery(embedder, query))
    return store.search({
      baseIDs,
      query,
      limit,
      ...(embedder && vector ? { queryVector: vector, embeddingModel: embedder.id } : {}),
    })
  }
  /** The hits in the reranker's order, or as they came when it cannot give one in time. */
  const rerank = (
    setting: NonNullable<Settings.Info["knowledge"]["reranker"]>,
    query: string,
    hits: Knowledge.Hit[],
  ): Promise<Knowledge.Hit[]> => {
    const { url, model, apiKeyRef, timeoutMs } = setting
    const port = HttpReranker.create({
      url,
      model,
      ...(apiKeyRef === undefined ? {} : { apiKey: () => secretValue(apiKeyRef) }),
      approvedInternalHosts: deps.approvedInternalHosts(),
      gate: deps.processing.gate("reranking"),
      timeoutMs,
    })
    const text = (hit: Knowledge.Hit) =>
      [...(deps.context() ? [hit.documentName, hit.heading] : []), hit.text].filter(Boolean).join("\n")
    return Reranker.reorder(port, { query, items: hits, text, timeoutMs }).catch((cause: unknown) => {
      console.warn(`Knowledge search kept its own order, the reranker failed: ${(cause as Error).message}`)
      return hits
    })
  }
  const api: Builder.Info["knowledge"] = {
    list: async (actor) => (await store.listBases()).filter((base) => canRead(base, actor)),
    get: async (id, actor) => {
      const base = await store.getBase(id)
      return base && canRead(base, actor) ? base : undefined
    },
    create: (input, actor) =>
      deps.serialize(async () => {
        deps.authorizeCreate?.(actor)
        const parsed = Knowledge.Input.safeParse(input)
        if (!parsed.success) return { errors: deps.zodErrors(parsed.error.issues) }
        const data = parsed.data
        if ([...records.values()].some((base) => base.name.toLowerCase() === data.name.toLowerCase()))
          return { errors: [{ path: ["name"], message: `A knowledge base named '${data.name}' already exists` }] }
        const now = new Date().toISOString()
        const base: Knowledge.Info = {
          id: Id.create("knowledgeBase"),
          name: data.name,
          description: data.description,
          visibility: data.visibility,
          ownerID: actor.id,
          documentCount: 0,
          createdAt: now,
          updatedAt: now,
        }
        const saved = await store.createBase(base)
        records.set(saved.id, saved)
        await deps.placed?.(saved.id, actor)
        deps.refresh()
        return { base: structuredClone(saved) }
      }),
    update: (id, input, actor) =>
      deps.serialize(async () => {
        const current = await store.getBase(id)
        if (!current) return undefined
        requireManage(current, actor)
        const parsed = Knowledge.Input.safeParse(input)
        if (!parsed.success) return { errors: deps.zodErrors(parsed.error.issues) }
        const data = parsed.data
        if ([...records.values()].some((base) => base.id !== id && base.name.toLowerCase() === data.name.toLowerCase()))
          return { errors: [{ path: ["name"], message: `A knowledge base named '${data.name}' already exists` }] }
        const saved = await store.updateBase({
          ...current,
          name: data.name,
          description: data.description,
          visibility: data.visibility,
          updatedAt: new Date().toISOString(),
        })
        records.set(saved.id, saved)
        deps.refresh()
        return { base: structuredClone(saved) }
      }),
    remove: (id, actor) =>
      deps.serialize(async () => {
        const base = await store.getBase(id)
        if (!base) return false
        requireManage(base, actor)
        const blocked = deps.removalBlocked(id)
        if (blocked) return blocked
        const documents = await store.listDocuments(id)
        await store.removeBase(id)
        await deps.files.remove(documents.flatMap((document) => KnowledgeFiles.keys(document)))
        records.delete(id)
        deps.refresh()
        return true
      }),
    documents: async (id, actor) => {
      const base = await store.getBase(id)
      if (!base || !canRead(base, actor)) return undefined
      return store.listDocuments(id)
    },
    upload: (id, upload, actor) =>
      deps.serialize(async () => {
        const base = await store.getBase(id)
        if (!base) return undefined
        requireManage(base, actor)
        return ingest(base, upload)
      }),
    promote: (id, input, actor) =>
      deps.serialize(async () => {
        const base = await store.getBase(id)
        if (!base) return undefined
        requireManage(base, actor)
        const parsed = Knowledge.PromoteInput.safeParse(input)
        if (!parsed.success) return { errors: deps.zodErrors(parsed.error.issues) }
        if (!deps.artifacts)
          return { errors: [{ path: ["artifactID"], message: "Artifact promotion is not configured" }] }
        const found = await deps.artifacts.lookup(parsed.data.artifactID)
        if (!found) return undefined
        const run = await deps.runs.get(found.runID)
        if (!run || !Access.canManage(run.userID ?? null, actor)) return undefined
        if (deps.mayPromote && !deps.mayPromote(run, id, actor)) return undefined
        const downloaded = await deps.artifacts.downloadByID(parsed.data.artifactID)
        if (!downloaded) return undefined
        const bytes = new Uint8Array(await downloaded.blob.arrayBuffer())
        return ingest(base, {
          name: parsed.data.name ?? downloaded.info.filename,
          contentType: downloaded.info.mediaType,
          bytes,
          extractAs: downloaded.info.filename,
        })
      }),
    download: async (id, documentID, actor) => {
      const base = await store.getBase(id)
      if (!base || !canRead(base, actor)) return undefined
      const document = await store.getDocument(documentID)
      if (!document || document.knowledgeBaseID !== id) return undefined
      const blob = await deps.files.get(KnowledgeFiles.keys(document)[0])
      return blob ? { document, blob } : undefined
    },
    documentText: async (id, documentID, actor) => {
      const base = await store.getBase(id)
      if (!base || !canRead(base, actor)) return undefined
      const document = await store.getDocument(documentID)
      if (!document || document.knowledgeBaseID !== id) return undefined
      return KnowledgeFiles.text(deps.files, document)
    },
    removeDocument: (id, documentID, actor) =>
      deps.serialize(async () => {
        const base = await store.getBase(id)
        if (!base) return false
        requireManage(base, actor)
        const document = await store.getDocument(documentID)
        if (!document || document.knowledgeBaseID !== id) return false
        const removed = await store.removeDocument(id, documentID)
        if (!removed) return false
        await deps.files.remove(KnowledgeFiles.keys(document))
        const updated = await store.getBase(id)
        if (updated) records.set(id, updated)
        return true
      }),
    search: async (query, actor) => {
      const scoped = query.knowledgeBaseID ? [await store.getBase(query.knowledgeBaseID)] : await store.listBases()
      const reachable = query.knowledgeBaseID || !actor ? undefined : deps.reach?.(actor, query.workspaceID)
      const allowed = scoped
        .filter(
          (base): base is Knowledge.Info =>
            base !== undefined && canRead(base, actor) && (reachable?.(base.id) ?? true),
        )
        .map((base) => base.id)
      if (!allowed.length) return []
      return search(allowed, query.q, query.limit ?? 5, query.mode)
    },
    preview: async (query, actor) => {
      const reachable = deps.reach?.(actor, query.workspaceID)
      const requested =
        query.knowledgeBaseIDs ??
        (await store.listBases())
          .filter((base) => canRead(base, actor) && (reachable?.(base.id) ?? true))
          .map((base) => base.id)
      // The same two calls the knowledge tool makes for a run of this user, so preview and execution cannot differ.
      const available = await toolStore.list({
        baseIDs: requested.filter((id) => !deps.hidden?.(id, actor)),
        userID: actor.id,
      })
      const searched = new Set(available.map((base) => base.id))
      const hits = searched.size
        ? await toolStore.search({
            baseIDs: [...searched],
            userID: actor.id,
            query: query.q,
            limit: query.limit ?? 5,
          })
        : []
      return {
        hits,
        sources: requested.map((id) => {
          const base = records.get(id)
          return {
            knowledgeBaseID: id as Knowledge.Info["id"],
            ...(base && canRead(base, actor) ? { name: base.name } : {}),
            status: searched.has(id) ? ("searched" as const) : ("unavailable" as const),
          }
        }),
      }
    },
    index: async (id, actor) => {
      const base = await store.getBase(id)
      if (!base || !canRead(base, actor)) return undefined
      const embedder = configuredEmbedder()
      const pending = embedder ? await store.pendingEmbeddings(embedder.id, id) : []
      return KnowledgeIndex.status(
        base.id,
        await store.listDocuments(id),
        embedder && { model: embedder.id, pending: new Set(pending.map((document) => document.id)) },
        deps.ocr() !== undefined,
      )
    },
    resolveCitations: async (citations, actor) => {
      // Read from the store, not the compile cache, and once per ID: a run often cites one document many times.
      const bases = once((id) => store.getBase(id))
      const documents = once((id) => store.getDocument(id))
      return Promise.all(
        citations.map(async (citation) => {
          const { knowledgeBaseID, documentID } = citation
          const base = await bases(knowledgeBaseID)
          if (!base || !canRead(base, actor)) return KnowledgeIndex.unavailable(citation)
          return KnowledgeIndex.holds(citation, await documents(documentID))
            ? citation
            : KnowledgeIndex.unavailable(citation)
        }),
      )
    },
    reindex: (id, actor) =>
      deps.serialize(async () => {
        const base = await store.getBase(id)
        if (!base) return undefined
        requireManage(base, actor)
        const embedder = configuredEmbedder()
        // Rebuilding without vectors while a model is configured would drop the ones a document has.
        if (!embedder && deps.embedding()) return { errors: [{ path: ["embedding"], message: NO_KEY }] }
        const context = deps.context()
        const version = KnowledgeIndex.version(context)
        const pending = new Set(
          embedder ? (await store.pendingEmbeddings(embedder.id, id)).map((document) => document.id) : [],
        )
        let documents = 0
        let chunks = 0
        for (const document of await store.listDocuments(id)) {
          // Reading with OCR takes long, so it is queued rather than awaited.
          if (deps.ocr() && (await unread(document))) {
            await store.setIndexing(document.id, { state: "running" })
            enqueue(document.id)
            documents++
            chunks += document.chunks
            continue
          }
          const outdated = document.indexVersion !== version
          if (!outdated && !pending.has(document.id)) continue
          const text = outdated ? await source(document).catch((cause: unknown) => cause as Error) : undefined
          if (text instanceof Error)
            return { errors: [{ path: ["file"], message: `Could not read '${document.name}': ${text.message}` }] }
          // A document whose stored files are gone keeps its passages.
          const rebuilt = text === undefined ? undefined : passages(text, document.name, context)
          const next = rebuilt ?? (await store.documentPassages(document.id))
          if (!next.length || (!rebuilt && !pending.has(document.id))) continue
          const embedding = embedder
            ? await embedPassages(embedder, next).catch((cause: unknown) => cause as Error)
            : undefined
          if (embedding instanceof Error)
            return {
              errors: [
                { path: ["embedding"], message: `Could not embed document '${document.name}': ${embedding.message}` },
              ],
            }
          const { indexing: _, indexingError: __, ...settled } = document
          if (rebuilt)
            await store.replaceChunks({ ...settled, chunks: next.length, indexVersion: version }, next, embedding)
          else await store.setEmbedding(document.id, embedding)
          documents++
          chunks += next.length
        }
        return { result: { ...(embedder ? { model: embedder.id } : {}), documents, chunks } }
      }),
    retryIndexing: (id, documentID, actor) =>
      deps.serialize(async () => {
        const base = await store.getBase(id)
        if (!base) return undefined
        requireManage(base, actor)
        const document = await store.getDocument(documentID)
        if (!document || document.knowledgeBaseID !== id) return undefined
        const embedder = configuredEmbedder()
        const ocr = deps.ocr() !== undefined && (await unread(document)) !== undefined
        if (!embedder && !ocr)
          return {
            errors: [{ path: ["embedding"], message: deps.embedding() ? NO_KEY : "No embedding model is configured" }],
          }
        const pending = embedder ? await store.pendingEmbeddings(embedder.id, id) : []
        if (!ocr && !document.indexing && !pending.some((entry) => entry.id === document.id)) return { document }
        await store.setIndexing(document.id, { state: "running" })
        enqueue(document.id)
        const { indexingError: _, ...rest } = document
        return { document: { ...rest, indexing: "running" as const } }
      }),
    settled: async () => {
      // Jobs queued while waiting extend the chain.
      let seen: Promise<void> | undefined
      while (seen !== worker) await (seen = worker)
    },
  }

  return {
    /** Reads the stored bases; the returned function swaps them in. */
    async prepareReload() {
      const bases = await store.listBases()
      return () => {
        records.clear()
        for (const base of bases) records.set(base.id, base)
      }
    },
    records,
    canRead,
    toolStore,
    api,
    /**
     * Passages of the bases a run of this user could retrieve from, up to `maxChars`, taken in turns from each
     * document so that one long document does not fill them all.
     */
    async excerpts(ids: readonly string[], userID: string | undefined, maxChars: number) {
      const readable = ids.flatMap((id) => {
        const base = records.get(id)
        return base && canRetrieve(base, userID) ? [base] : []
      })
      const documents = (await Promise.all(readable.map((base) => store.listDocuments(base.id)))).flat()
      const passages = await Promise.all(
        documents.map(async (document) => ({
          document: document.name,
          passages: await store.documentPassages(document.id),
        })),
      )
      const found: { document: string; text: string }[] = []
      let used = 0
      const longest = Math.max(0, ...passages.map((entry) => entry.passages.length))
      for (let index = 0; index < longest; index++) {
        for (const entry of passages) {
          const text = entry.passages[index]?.text
          if (text === undefined || used + text.length > maxChars) continue
          used += text.length
          found.push({ document: entry.document, text })
        }
      }
      return found
    },
    /** Takes up documents a stopped process left unfinished. Call once providers and settings are loaded. */
    resume: async () => {
      for (const document of await store.runningDocuments()) enqueue(document.id)
    },
    /** Starts no more indexing and writes no more results; unfinished documents stay `running`. */
    stop: () => {
      stopped = true
      shutdown.abort()
    },
  }
}

/** Passages sent in one embedding request. */
const EMBED_BATCH = 96
const NO_KEY = "The provider of the configured embedding model has no usable API key"

/** Calls `load` once per key. */
function once<T>(load: (key: string) => Promise<T>): (key: string) => Promise<T> {
  const loaded = new Map<string, Promise<T>>()
  return (key) => {
    const found = loaded.get(key) ?? load(key)
    loaded.set(key, found)
    return found
  }
}
