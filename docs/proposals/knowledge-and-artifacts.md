# Knowledge, inputs and outputs for agents

Scope: what an agent *knows* (curated knowledge), what a run *takes in* (inputs, files) and what it *gives back*
(answers, structured outputs, files). [Agent memory](agent-memory.md) is only touched here where
it meets knowledge. Compared with Dify, OpenAI (vector stores, file search, code interpreter containers), Claude
Managed Agents, Copilot Studio, Azure AI Search agentic retrieval, Bedrock Knowledge Bases, Vertex AI RAG Engine,
LangGraph Store and Letta. Dated 2026-12-20.

## Current implementation at `560ec13`

- **Knowledge:** the [API](../../apps/server/src/handlers/knowledge.ts) supports owned/shared bases, uploads, extracted
  text, search, reindex and artifact promotion. The [index](../../packages/builder/src/knowledge-index.ts) can combine
  keyword and vector ranking when embeddings are available; knowledge tools return citations. See [Knowledge bases](../../README.md#knowledge-bases)
  for behavior. This does not imply a Studio management page; that surface is conditional in [consolidation](studio-consolidation.md).
- **Inputs and outputs:** the [agent contract](../../packages/contracts/src/agent-spec.ts) declares optional input and
  output schemas and file rules. [Run](../../packages/contracts/src/run.ts) includes typed inputs and structured output;
  free-text runs still work without an I/O contract. Webhook mappings and scheduled values are in the [trigger contract](../../packages/contracts/src/trigger.ts).
- **Artifacts:** the [workspace](../../README.md#workspace-and-generated-files) supports versioned text and binary files,
  conditional writes and signed downloads. Do not infer that every proposed format, retention policy or UI is shipped.

## Original baseline before the I/O and knowledge work

| Concern             | Then                                                                                                                         | Original limit                                                                                          |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Curated knowledge   | Skill files (`Registry.SkillFile`): PDF/Office text extracted on upload, read by the `skill` tool one page at a time           | No search: the model must page through whole files. One skill = one agent concern; no sharing of a corpus across skills; no citations |
| Admin documents     | `settings.workspace` folder mounted read-only                                                                                | One folder for every agent and user; no access control, no index                                       |
| Learned facts       | `memory_*` tools, 500-char entries, namespaced per user / user+agent                                                         | Fine for facts, wrong for documents                                                                     |
| Run inputs          | `Run.CreateInput { task, attachments[≤20] }`; uploads go to the session workspace (25 MiB); triggers render `taskTemplate`   | Inputs are free text. An agent cannot declare "I need a CSV and a date range", so callers and webhooks guess |
| Model input         | `Model.Part` = text / image / file by artifact ID; extracted text for non-vision models                                       | Good. Nothing to change                                                                                 |
| Outputs: answer     | `Run.Info.answer: string`, optional `Presentation` envelope (8 KiB)                                                          | No machine-readable result; integrations parse prose                                                    |
| Outputs: files      | `write_file` saves `text/plain` artifacts into the session workspace; newest per filename wins                               | Text only; no media type, no binary (CSV is fine, XLSX/PNG/PDF are not); no explicit versions; files die with the session |

The pieces are good (object store, digests, sweep, extraction, content parts). What is missing is a **shared,
searchable, access-controlled knowledge resource** and a **declared input/output contract** per agent.

## How others do it

| Platform                        | Knowledge                                                                                                                                                         | Inputs                                                                     | Outputs                                                                                 |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| **Dify**                        | Knowledge bases as top-level objects; General or Parent-child chunking; per-document metadata (built-in filename/uploader/date plus custom fields) used as filters; Top-K | App input variables with types, including file variables                  | Tool outputs carry fixed `text`, `json`, `files`; workflow end node declares outputs   |
| **OpenAI**                      | Vector stores with `file_search`; auto chunking (800 tokens, 400 overlap) or static; string/number/boolean `attributes` filter before semantic search; batches up to 2000 files | Files as input content parts                                              | Structured outputs (JSON schema); code-interpreter files in a container, linked by citations that devs report as unreliable (they list container files instead) |
| **Claude Managed Agents**       | Files mounted into the session sandbox as `resources` with a `mount_path`; can be added mid-session                                                              | Same mount mechanism                                                      | Anything written to `/mnt/session/outputs/` is captured and listed through the Files API, scoped to the session |
| **Copilot Studio**              | Knowledge sources (SharePoint, files, Dataverse, web); SharePoint answers respect the **signed-in user's permissions**; URLs can take runtime variables; capped objects per agent | Topic input variables                                                      | Adaptive cards, variables                                                              |
| **Azure AI Search (agentic)**   | *Knowledge source* (indexed or remote: SharePoint, Bing) defined once and reused by many *knowledge bases*; LLM plans parallel keyword/vector/hybrid subqueries, with a reasoning-effort knob; each knowledge base exposes an **MCP endpoint**; answers with inline citations | –                                                                          | Grounded answer + citations                                                            |
| **Bedrock KB / Vertex RAG**     | Managed ingest → chunk → embed → store → retrieve; choice of vector store                                                                                          | –                                                                          | –                                                                                      |
| **LangGraph Store**             | Namespaced key-value store with optional semantic index (embedding config on Postgres/InMemory store), non-breaking to enable                                     | Typed graph state                                                          | Typed graph state                                                                      |
| **Letta**                       | Had folders of files attached to agents (open/grep/semantic search tools). **Deprecated** in favour of direct filesystem access and a git-backed Markdown memory filesystem (MemFS) | –                                                                          | –                                                                                      |

### What to take from this

1. **Three different things, three resources.** Everyone who gets this right separates *knowledge* (curated,
   shared, slow-changing, retrieved), *memory* (learned per user), and *workspace* (per-session inputs and outputs).
   We already have memory and workspace; knowledge is folded awkwardly into skills and an admin folder.
2. **Knowledge is defined once and attached to many agents** (Azure knowledge sources, Dify knowledge bases, Letta
   folders, OpenAI vector stores). It is not an agent field and not a skill.
3. **Retrieval is moving from "inject top-K chunks" to agentic access.** Azure plans subqueries with an LLM; Letta
   dropped its RAG folders for filesystem tools; coding agents grep. The model does best with *search + read*
   tools over an index, not a pre-stuffed context. Hybrid (keyword + vector) with metadata filters is table stakes.
4. **Permissions follow the user.** Copilot Studio only returns SharePoint content the user may read. Our
   `access.ts` model should apply to knowledge the same way.
5. **Citations are first-class.** Azure, OpenAI and Copilot return them; users trust answers they can check.
6. **Outputs need a contract.** OpenAI structured outputs, Dify's `text/json/files` triple and Managed Agents'
   outputs directory all give callers something to rely on other than prose.
7. **Capture output files by convention**, not by hoping the model cites them (the OpenAI annotations complaints).

## Original design and follow-ups

### A. Knowledge bases (P1)

A new top-level resource in `@xone/builder`, ID kind `knowledge` (prefix `kno`) and `document` (prefix `doc`).

```ts
KnowledgeBase {
  id, name, description,        // description tells the model when to search it
  owner: userID, visibility: "private" | "org" | { users: userID[] },
  chunking: { mode: "auto" } | { mode: "parent_child", parentTokens, childTokens },
  metadata: Record<field, "string" | "number" | "date" | "boolean">,   // declared filterable fields
  embedding?: { provider: Id.Provider, model: string },                 // unset: keyword search only
}
Document {
  id, knowledgeBaseID, filename, mediaType, sizeBytes, digest,
  revision: number,              // bumps on re-upload; old chunks kept until no pinned run needs them
  metadata: Record<string, string | number | boolean>,
  status: "pending" | "indexed" | "failed", error?, chars, chunks,
}
```

- **Ingestion** reuses what exists: bytes in the file store, text from `Extract`, then chunking, then an index in
  PostgreSQL — `tsvector` for keyword search always, `pgvector` when the knowledge base has an embedding model.
  Hybrid score = reciprocal rank fusion of both. No external vector database (same reasoning as the gap review).
  Ingestion runs on the server's existing lease loop so a crash resumes it; `digest` makes re-uploads of the same
  bytes a no-op.
- **Embeddings** go through a new `Embedder` port next to `Model` in `@xone/agent`; the OpenAI adapter implements it
  in `model/openai.ts`, so the one-adapter-per-SDK rule holds.
- **Agent attachment**: `AgentSpec.knowledge: [{ knowledgeBase: Id.Knowledge, filter?: MetadataFilter }]`. The
  filter is fixed by the builder (e.g. `region = "EU"`); the model may add filters but never widen them.
- **Tools** (core, fixed names so permission rules key on them, like memory):
  - `knowledge_search { query, knowledgeBase?, filter?, limit? }` → ranked chunks with `documentID`, `chunkID`,
    title, a short excerpt and a citation handle.
  - `knowledge_read { documentID, offset? }` → a page of the document, same paging as the `skill` tool.
  - `knowledge_list { knowledgeBase? }` → documents and metadata, for "what do you have?" questions.
  The system prompt lists each attached knowledge base's name and description, so the model knows when to search.
  No automatic pre-retrieval by default; add `retrieval: "auto"` later only if evals show the model under-searches.
- **Access**: at run start the attached knowledge bases are filtered by the run user's access (`access.ts`). A
  trigger or agent-key run uses `runAs`. A user who cannot read a base gets an agent without it, recorded as a field
  error on the run, never a silent leak.
- **Pinning**: the run records `{ kind: "knowledge", id, revision }` per base in `Run.Info.parts` (a new
  `PartPin.kind`), where `revision` is the base's change counter. Resume reads chunks at that revision.
- **Citations**: event `knowledge.retrieved { callID, chunks: [{ documentID, revision, chunkID }] }` (a fact).
  The answer may contain citation markers that the server resolves into `Run.Info.citations[]`; Chat renders them as
  footnotes that open the document page. Contract change starts in `packages/contracts` and `run-state.ts`.
- **Skills keep their files** for short procedural references ("the expense policy this skill applies"). Studio
  shows a hint to move a skill file over ~50k characters into a knowledge base. Admin `settings.workspace` becomes
  deprecated in favour of an org knowledge base.
- **API**: `GET/POST /api/knowledge`, `GET/PUT/DELETE /api/knowledge/:id`,
  `POST /api/knowledge/:id/documents` (multipart), `GET/PUT/DELETE .../documents/:docID`,
  `POST /api/knowledge/:id/search` (for Studio's "test retrieval" pane). All added to `policy.ts`.
- **Studio**: a Knowledge section: create base, drag-and-drop documents, ingestion status, metadata editor, a search
  test box showing chunks and scores (Dify's "retrieval testing"), and which agents use the base.
- **Later**: remote sources (a URL crawl, or a toolbox operation as a sync source) and exposing a knowledge base as
  an MCP endpoint (Azure does this; reuses `tool/mcp.ts`).

### B. Declared inputs (P1)

```ts
AgentSpec.io.input?: {
  schema?: JsonSchema,   // object schema: fields the task needs, e.g. { from: date, to: date, region: enum }
  files?: { accept: string[]; min?: number; max?: number; description?: string },
}
Run.CreateInput.inputs?: Record<string, unknown>   // validated against the schema at the HTTP boundary
```

- Validation happens once in the server handler (the style guide's boundary rule). The engine renders the values into
  the first user message as a fenced block, so no prompt templating is needed in the engine.
- `task` becomes optional when `inputs` satisfy the schema (an agent-as-function call).
- **Triggers** map a webhook body onto `inputs` through a JSON pointer map instead of only `taskTemplate`, so the
  body is validated once rather than pasted into prose.
- **Chat** renders a form from the schema in the composer (Copilot Studio topic inputs, Dify start node); file
  `accept` drives the upload picker. Studio's agent editor gets a schema builder with a preview of that form.
- Scheduled triggers get the same `inputs` with a small set of computed values (`now`, `today`, `lastRunAt`).

### C. Outputs: structured results and real files (P1)

```ts
AgentSpec.io.output?: {
  schema?: JsonSchema,                                   // the run's machine result
  files?: [{ name: string; mediaType?: string; required?: boolean }],
}
Run.Info.output?: unknown                                // set only when it validated
```

- **Structured result**: when `output.schema` is set, the engine gives the model a `submit_result` tool whose
  parameters are the schema (works with every provider; no reliance on vendor structured-output modes). A valid call
  ends the run with `Run.Info.output` and a `run.finished` that carries it; an invalid one returns the validation
  error to the model once, then the run fails with a clear status. `answer` stays the human text.
- **Binary files**: `write_file` gains `mediaType` and `encoding: "utf8" | "base64"`, with the existing 25 MiB cap.
  Tools that produce files (HTTP operations returning a file, future code execution) save through the same
  `Artifacts.write`, so every output lands in one place.
- **Versions, not just "newest by name"**: artifacts get `version` per (session, filename), already implied by the
  current "latest by name" rule; list shows the history, download takes `?version=`.
- **Declared output files** are checked at the end of the run: a missing `required` file is reported back to the
  model once (like the loop guard), then recorded on the run as a warning.
- **Retention**: session artifacts live as long as the session; a setting caps age per org. An artifact can be
  **promoted** to a knowledge base ("Save to knowledge" in Chat), which copies its bytes into a document — the
  bridge from outputs back to knowledge.
- **Sharing**: signed, expiring download links for a single artifact (`POST /api/artifacts/:id/links`) so an output
  can be sent outside the platform without sharing the session.

### How the pieces fit

```
             curated, shared, versioned                learned, per user
          ┌──────────────────────────┐            ┌───────────────────┐
          │      Knowledge bases     │            │      Memory       │
          └────────────┬─────────────┘            └─────────┬─────────┘
          knowledge_search / read                memory_search / save
                       │                                    │
 inputs (schema) ──►  ┌▼────────────────────────────────────▼┐ ──► answer + output (schema)
 files (accept)  ──►  │                  Run                  │ ──► output files (artifacts)
                      └───────────────────┬───────────────────┘
                                          │ read / write
                              ┌───────────▼───────────┐   promote
                              │   Session workspace   │ ──────────► Knowledge bases
                              └───────────────────────┘
```

## Suggested order

1. **C (structured output + binary files)**: smallest change, unlocks integrations and triggers right away.
2. **B (declared inputs)**: pairs with C to make an agent callable like a function; improves triggers.
3. **A (knowledge bases)**, keyword-only first (`tsvector`), then embeddings and hybrid search, then citations in
   Chat, then promote-to-knowledge.
4. Remote sources and MCP endpoints for knowledge bases, driven by demand.

Each step ships with its contract change first, its store contract suite (memory + PostgreSQL), and a scripted-model
engine test; retrieval quality gets an eval suite (Registry v2 test cases) with questions per knowledge base.

## Tracking

Beads epic `agent_playground-cxf`: `cxf.1` structured output and binary files (C), `cxf.2` declared inputs (B,
after `cxf.1`), `cxf.3` knowledge bases with keyword search (A), `cxf.4` embeddings and hybrid search (after `cxf.3`),
`cxf.5` citations and promote-to-knowledge (after `cxf.1` and `cxf.3`).

## Not recommended

- **An external vector database** (Pinecone, Weaviate, OpenSearch). PostgreSQL with `tsvector` + `pgvector` covers
  the scale in `docs/usecases/`; revisit past a few million chunks.
- **Delegating knowledge to a provider's hosted store** (OpenAI vector stores, Bedrock KB). It breaks the
  provider-neutral `Model` port and puts customer documents with one vendor.
- **Automatic top-K injection as the default.** It costs tokens on every turn and hides what was retrieved; search
  tools plus citations are cheaper, inspectable and match where the field is going.
- **Live SharePoint/Drive sync now.** Per-user permission mirroring is a large project; start with uploads and
  revisit with a concrete customer need, building it as a toolbox-backed sync source.
- **A visual ingestion pipeline editor** (Dify's knowledge pipeline). Two chunking modes and metadata cover the cases
  we know about.

## Open questions

- Should knowledge bases join the Registry (versions, labels, promotion) like skills, or keep the lighter
  per-document revisions proposed here? Proposed: lighter, because a corpus changes continually and labels on
  thousands of documents are not useful; pin by revision counter instead.
- Embedding model per knowledge base or one platform default? Proposed: per base with a platform default, since
  changing it means re-embedding everything.
- Do contributors create org-visible knowledge bases, or only admins? Proposed: anyone creates private bases; sharing
  to the org needs admin, matching toolbox publication.

## Sources

- Dify: [manage knowledge](https://docs.dify.ai/en/use-dify/knowledge/manage-knowledge),
  [chunking](https://docs.dify.ai/en/use-dify/knowledge/create-knowledge/chunking-and-cleaning-text),
  [metadata](https://docs.dify.ai/en/use-dify/knowledge/metadata),
  [metadata filtering (v1.1.0)](https://www.dify.ai/blog/dify-v1-1-0-filtering-knowledge-retrieval-with-customized-metadata),
  [tool plugin outputs](https://docs.dify.ai/en/develop-plugin/features-and-specs/plugin-types/tool)
- OpenAI: [retrieval guide](https://developers.openai.com/api/docs/guides/retrieval.md),
  [vector stores API](https://developers.openai.com/api/docs/api-reference/vector-stores),
  [file search](https://developers.openai.com/docs/assistants/tools/file-search),
  [container file retrieval discussion](https://community.openai.com/t/reliably-retrieving-code-interpreter-files-from-the-container/1288268)
- Claude Managed Agents: [adding files](https://platform.claude.com/docs/en/managed-agents/files)
- Copilot Studio: [SharePoint knowledge source](https://learn.microsoft.com/en-us/microsoft-copilot-studio/knowledge-add-sharepoint),
  [unstructured data](https://learn.microsoft.com/microsoft-copilot-studio/knowledge-unstructured-data)
- Azure AI Search: [agentic retrieval](https://learn.microsoft.com/azure/search/agentic-retrieval-overview),
  [knowledge sources](https://learn.microsoft.com/azure/search/agentic-knowledge-source-overview)
- Bedrock: [knowledge bases](https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-base.md),
  [managed knowledge base](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-build-managed.html)
- LangGraph: [semantic search for memory](https://docs.langchain.com/langsmith/semantic-search),
  [stores](https://docs.langchain.com/oss/python/langgraph/stores.md)
- Letta: [filesystem (deprecated)](https://docs.letta.com/v1-sdk/concepts/filesystem/index.md),
  [MemFS](https://docs.letta.com/letta-agent/concepts/memfs)
