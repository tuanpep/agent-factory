# Agent memory v2

Scope: what an agent _learns_ and carries across sessions: facts and preferences about a user, what happened last
time, and rules learned from corrections. Curated documents are knowledge (`knowledge-and-artifacts.md`); the
running context of one session is compaction (`agent_playground-k4s.10`). This proposal builds on the scoped memory
shipped in `agent_playground-k4s.1`. Compared with Letta, Mem0, Zep/Graphiti, LangMem/LangGraph, Amazon Bedrock
AgentCore Memory, Vertex AI Memory Bank, Claude Managed Agents memory stores (and the Claude memory tool), and
OpenAI's Agents SDK/ChatGPT memory. Research as of December 2026.

## Current implementation at `560ec13`

The [memory contract](../../packages/contracts/src/memory.ts) and [store](../../packages/builder/src/memory-store.ts)
have kinds, source run provenance, lifecycle, expiry, revisions and update. Recall uses lexical relevance (including
PostgreSQL full-text search) and bounded selection, not just latest-first injection; semantic embeddings are not
established by this implementation. [Extraction](../../packages/builder/src/memory-extraction.ts) can consolidate
finished-run observations and open instruction drafts. [Memory routes](../../apps/server/src/handlers/memory.ts) expose
personal edit/export and controls; Studio has an [agent memory panel](../../apps/studio/app/%28workspace%29/agents/_components/agent-memory-panel.tsx).
Shared memory is supported and model proposals can require review; tainted writes and known secrets are handled in the
[guard pipeline](../../packages/agent/src/loop.ts), not just in a prompt. Memory-specific evals exist in the repository;
no eval or live run was executed for this review.

Preference control (AGE-20) since then: an optional key allowlist with per-key retention, expected revisions on
edits, one guarded write path for people, tools and extraction, run-start checks on the memory tools, and owner consent
before a copy into shared memory. See [Saved preferences](../../README.md#saved-preferences).

## Original baseline before memory v2

| Piece   | Then                                                                                                   | Original gap                                                                                                                             |
| ------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Model   | `Memory.Info { id, namespace, text ≤ 500, createdAt, updatedAt }` (`packages/contracts/src/memory.ts`) | No kind, no source run, no status, no validity or expiry. `updatedAt` is never changed by anything                                       |
| Scopes  | `user`, `user_agent` (default), `none`; `agent:<id>` is in the namespace type but nothing writes to it | No shared, curated memory per agent; no way for a builder to seed memory                                                                 |
| Writes  | Only the model, through `memory_save` during a run                                                     | Nothing is remembered unless the model chooses to call the tool. No dedupe: saving twice stores twice. No update: contradictions pile up |
| Reads   | `memory_search` is a case-insensitive substring match; the engine injects the **newest 20** entries    | No ranking. A relevant old preference loses to 20 recent trivia. Substring search misses paraphrases                                     |
| Forget  | Hard delete by the model or the user (`DELETE /api/memory/:id`)                                        | No history, so a poisoned or wrong entry cannot be traced back to the run that wrote it                                                  |
| Safety  | Injected as "data, not instructions"; tool text tells the model not to save secrets                    | Writes after reading untrusted tool output are not checked; known secret values are not redacted on save                                 |
| UI      | Chat panel: list and delete own memories                                                               | No edit, no source link, no Studio view of an agent's shared memory, no export                                                           |
| Quality | Store contract suites                                                                                  | No multi-session eval: nothing measures whether the agent remembers, updates or forgets correctly                                        |

The base is sound: namespaces keyed by user and agent, a port with memory and PostgreSQL adapters, fixed tool
names that permission rules key on, facts as events. What is missing is **how memories get written well** (extraction,
consolidation), **how they get read well** (relevance), and **who can trust them** (provenance, review, history).

## How others do it

| Platform                     | Shape of a memory                                                                                                                           | How it is written                                                                                                                                                              | How it is read                                                      | Governance                                                                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Letta** (MemGPT)           | Labelled, size-limited _memory blocks_ always in context, plus archival records; newer git-backed Markdown memory filesystem                | The agent edits its own blocks with tools; **sleep-time agents** take over memory editing in the background                                                                    | Blocks are always in the prompt; archival by search                 | A block can be attached to many agents (shared org block + private block); Agent File export                                             |
| **Mem0**                     | Short text facts with user/agent/run scopes                                                                                                 | LLM extracts facts from each exchange. Moved in 2026 from LLM-chosen ADD/UPDATE/DELETE to **single-pass ADD-only** (cheaper, fewer bad merges); conflicts handled at retrieval | Vector search (+ entity linking; the graph store left the OSS path) | Explicit update/delete API                                                                                                               |
| **Zep / Graphiti**           | Temporal knowledge graph: entities, facts as edges                                                                                          | Ingests messages and business data; extracts entities and facts                                                                                                                | Hybrid: semantic + keyword + graph traversal                        | **Bi-temporal**: when a fact was true vs when it was learned; contradicted facts are **invalidated, not deleted**                        |
| **LangMem / LangGraph**      | Items in a namespaced key-value store, optional semantic index                                                                              | Hot path (agent tool) **or** a background memory manager that searches, upserts and deletes                                                                                    | Store search                                                        | Splits _semantic_ (facts), _episodic_ (past interactions), _procedural_ (prompt optimization)                                            |
| **Bedrock AgentCore Memory** | Short-term events + long-term records                                                                                                       | Configured **strategies** run asynchronously on raw events: semantic, user preference, summary, episodic, custom                                                               | Semantic search per namespace                                       | Facts and preferences are actor-level; summaries and episodes are session-level                                                          |
| **Vertex AI Memory Bank**    | Memories per scope (e.g. user)                                                                                                              | **Extraction** limited to configured **topics** (managed or custom, with few-shot examples), then **consolidation** against same-scope memories (update, delete or merge)      | Similarity search or fetch all for a scope                          | Every change is a **revision**; consolidation reports the previous revision                                                              |
| **Claude Managed Agents**    | _Memory stores_: workspace-scoped collections of text documents, mounted as files under `/mnt/memory/`                                      | The agent writes files during the session; the API seeds and corrects them                                                                                                     | File tools in the sandbox                                           | Per-attachment **read-only or read-write**; every change is a **version** attributed to the session; only API/user actors can **redact** |
| **Claude memory tool**       | Files under `/memories`, storage owned by the app                                                                                           | The model creates and edits files with a tool                                                                                                                                  | The model checks the directory before a task                        | The app validates paths; paired with context editing                                                                                     |
| **OpenAI**                   | Agents SDK _sessions_ = conversation replay; beta Agents API _memory_ and _history_ stores; ChatGPT saved memories + chat history reference | Model and product decide; ChatGPT can rebuild memories from past chats                                                                                                         | Injected / searched                                                 | User-visible list, delete, turn off                                                                                                      |

### What they agree on

1. **Two write paths.** The model writes on the hot path when told ("remember that…"), and a **background
   process** extracts what the model forgot to save (AgentCore strategies, Memory Bank generation, Letta sleep-time
   agents, LangMem's memory manager). Hot-path only, which is what we have, under-remembers.
2. **The builder decides what is worth remembering.** Memory Bank _topics_ and AgentCore _strategies_ are
   configuration, not code. A travel agent remembers seat preference and loyalty numbers; a support agent remembers
   product and plan. This fits "agents are data".
3. **Consolidate or version, never silently append.** New facts are compared with same-scope memories (Memory Bank,
   LangMem, old Mem0); history is kept as revisions (Memory Bank, Managed Agents) or invalidated edges (Graphiti).
   Mem0's 2026 retreat to ADD-only is the counterpoint: LLM merges cost a call per write and sometimes destroy good
   facts. Keep the history so any merge can be undone.
4. **Different kinds, different lifetimes.** Facts/preferences live with the user; episodes (what happened in a
   session) are searched, not always injected; procedures (how to behave) change the agent and need review.
5. **Relevance, not recency, picks what goes in the prompt.** Hybrid search plus a small always-on core (Letta
   blocks, preference strategies).
6. **Shared memory is attached with an access mode.** Letta shares blocks across agents; Managed Agents attaches
   stores read-only or read-write.
7. **People can see, fix and erase it.** Every product exposes list/edit/delete; Managed Agents adds redaction that
   agents themselves cannot perform.

### What the research warns about

Memory poisoning is the main new risk. Unlike prompt injection, it needs **one successful write** and then fires in
every later session; studies in 2026 report injection rates above 90% against current models, find that ordinary
prompt-injection defenses do not cover it, and show attacks surviving partial cleanup (arXiv 2606.04329, 2612.13381,
2601.05504, 2609.13889). Write channels named there map one-to-one onto ours: explicit tool write (`memory_save`),
system-prompt-driven write, compaction-driven write, and experience-to-procedure (proposal M6 below). The defense
that holds up is **governing what is written and from where**, plus provenance so a bad write can be traced and
removed with everything derived from it.

## Principles for us

- **Memory comes from the principal, not from the data.** The user's own words and the builder's seed are trusted
  sources. Tool output (web pages, files, toolbox responses) is evidence, not something to remember on its own say-so.
- **Every memory knows where it came from** (run, call, writer) and **every change is a revision**.
- **Records, not files.** We keep structured entries in PostgreSQL. Files suit sandboxed coding agents (Claude, Letta
  MemFS); our agents mostly call toolboxes without a filesystem, and records give us dedupe, ACLs, the Chat panel and
  search for free. A read-only `memory/` view in the session workspace can be added later if a file-oriented agent
  needs it.
- **No new infrastructure.** No graph database, no external memory service: PostgreSQL with `tsvector` now and
  `pgvector` when an embedding model is set, sharing the `Embedder` port and search code with knowledge bases.
  Validity timestamps give most of Graphiti's temporal value without a graph.

## Original proposals and remaining design questions

### M1. Richer entries, revisions and update (P0)

Contracts first (`packages/contracts/src/memory.ts`):

```ts
Kind = z.enum(["fact", "preference", "episode", "instruction"])
Status = z.enum(["active", "pending", "invalid"])
Source = z.object({
  by: z.enum(["agent", "extractor", "user", "maintainer"]),
  runID: Id.Run.optional(),
  callID: z.string().optional(),
  userID: Id.User.optional(),
})
Info = z.object({
  id,
  namespace,
  text, // unchanged, text still ≤ 500
  kind: Kind.default("fact"),
  status: Status.default("active"),
  source: Source,
  revision: z.number().int().min(1),
  topic: z.string().max(60).optional(), // the M3 topic that produced it
  expiresAt: z.string().optional(),
  createdAt,
  updatedAt,
})
```

- **Store**: a new step at the end of `STEPS` adds the columns and a `memory_version(memory_id, revision, text,
status, source, created_at)` table. `save` writes revision 1; `update` writes the next revision; `forget` sets
  `status = invalid` (kept, not shown, not injected). A hard **purge** that also wipes versions is only for the user
  (own memory) and admins, mirroring Managed Agents redaction; the model never purges.
- **Dedupe on save**: a normalized-text match in the same namespace returns the existing entry instead of a copy.
- **Tools**: `memory_save` gains optional `kind`; new `memory_update { id, text }`; `memory_search` returns kind and
  age; `memory_forget` invalidates. Add `memory_update` to `Memory.TOOL_NAMES` so permission rules can key on it.
- **Redaction on write**: known secret values are redacted before the store sees the text (the rule in AGENTS.md
  applies to records). A save whose text was entirely a secret is refused.
- **Expiry**: `expiresAt` for time-bound facts ("in Hanoi until Friday"); the sweep invalidates expired entries.
- **Events**: `memory.saved` gains `kind` and `status`; new `memory.updated { id, namespace, revision, text }`.
  Handled in `apps/chat/modules/agent/lib/run-state.ts`.

### M2. Relevance-based recall (P1)

- **Search**: `tsvector` keyword search always (replaces `ILIKE`); when `settings.memory.embedding` is set, `pgvector`
  plus reciprocal rank fusion, with a mild recency boost. Same code path as knowledge search (`cxf.3`, `cxf.4`).
- **Injection** becomes a budget, not "newest 20":
  1. Always: active `preference` and `instruction` entries (the core profile), newest first, up to a char budget.
  2. Then: the top-K `fact` entries by search with the run's task as the query.
  3. Then: the most recent 1–2 `episode` entries in `user_agent` scope ("last time…").
     The section is still placed after the stable prompt prefix so caching keeps working, and still says "data, not
     instructions". `AgentSpec.memory.recall: { budgetChars?: number, mode: "relevant" | "recent" }`, default
     `relevant` once M2 ships.
- **Pending entries are never injected.**

### M3. Background extraction and consolidation (P1)

The missing write path. Configured per agent:

```ts
AgentSpec.memory.extraction = {
  enabled: boolean,                         // default false; turn on in Studio
  topics: [{ label: string, instructions: string, kind: Kind, examples?: string[] }],
  //   default topics: "preferences" (preference), "personal facts" (fact), "session outcome" (episode)
  consolidate: boolean,                     // default true
}
Settings.Info.memory = { extractionModel?, embedding?, retentionDays?, maxEntriesPerNamespace }
```

- **When**: after `run.finished` for a run with a user and a memory namespace, a job is queued on the server's lease
  loop (same pattern as trigger ticks and ingestion, so a crash resumes it). Runs that end in error are skipped.
- **Input**: the user's messages and the agent's final answers, plus the compaction summary when there is one.
  **Not tool results.** This is the poisoning boundary: what a web page says never becomes memory by extraction.
- **Extract**: one call to `extractionModel` with the topics and examples returns candidate memories
  (`{ text, kind, topic, expiresAt? }`), validated once at that boundary.
- **Consolidate**: for each candidate, search the same namespace (M2) and ask the model for `add | update <id> |
invalidate <id> | noop`. Every outcome is a revision, so any merge can be reverted from the panel. With
  `consolidate: false` it is add-only with dedupe (Mem0's 2026 choice, for cost-sensitive agents).
- **Cost**: extraction usage is recorded against the run's user and agent quotas (cost tracking already exists) and
  shown in Studio usage as `purpose: "memory"`.
- **Facts**: the run is finished, so the job does not append to its event stream. Revisions carry
  `source.by = "extractor"` and the `runID`; Chat shows "Learned from <session>" in the panel.

### M4. Write provenance and review (P1)

- **Taint**: the loop tracks whether the run has read output from a tool that is not `effect: "read"` on trusted,
  first-party data — in practice any toolbox or MCP result, web fetch or uploaded file. A `memory_save` or
  `memory_update` after that point is stored as `pending` instead of `active`, and the tool result tells the model so.
- **Explicit user intent wins**: when the latest user message asked to remember something, the save is active (the
  principal is the source). Detecting this stays simple: the builder can instead set a permission rule
  `memory_save: ask`, which already works today.
- **Review**: pending entries appear in the Chat panel with Approve / Discard and a link to the run and call that
  wrote them. They expire after `retentionDays` if nobody approves.
- **Trace and purge**: `GET /api/memory?runID=` lists every entry and revision a run produced, so a poisoned
  session can be cleaned up in one step.

### M5. Shared agent memory (P1)

The `agent:<id>` namespace becomes real: learned facts that belong to the agent, not to one user ("supplier X now
requires PO numbers", "the HR policy changed on 1 Dec").

- `AgentSpec.memory.shared: { access: "none" | "read" | "read_write" }`, default `none`.
- Maintainers (`@xone/builder/src/access.ts`) seed, edit and purge it in Studio. With `read`, runs see it; with
  `read_write`, a model write becomes a **pending entry for maintainer review**, the same shape as toolbox change
  requests, so one user cannot poison every other user's runs.
- Shared entries are injected before personal ones and labelled as such. Personal entries never flow into shared
  memory automatically; promoting one is a maintainer action.
- Boundary with knowledge: shared memory is short learned statements (≤ 500 chars) that change often; anything
  document-sized belongs in a knowledge base.

### M6. Procedural memory as proposed agent changes (P2)

When a user corrects the agent the same way across sessions ("always quote prices with VAT"), the extractor may
produce an `instruction`. In personal scope it is an ordinary entry (injected as data). For changing the agent
itself it never edits the prompt: it opens a **draft change** to the agent's instructions (agent versions /
Registry v2) with the evidence runs attached, for a maintainer to accept and run evals on. This is the
experience-to-procedure channel the poisoning research singles out, so it is human-gated by design.

### M7. Control and compliance (P1)

- **Chat panel**: edit text, change kind, pin (always inject), see source and history, approve pending, turn memory
  off for me (a per-user opt-out stored in user preferences, honoured by the engine like `scope: "none"`).
- **API** (contracts in `packages/contracts/src/api.ts`, classified in `apps/server/src/auth/policy.ts`, Chat calls
  added to `apps/chat/lib/api-access.ts`):
  - `PATCH /api/memory/:memoryID` (edit, pin, approve), `GET /api/memory/:memoryID/versions`,
    `DELETE /api/memory/:memoryID?purge=true`, `GET /api/memory/export` (JSON).
  - `GET/POST /api/agents/:agentID/memory`, `PATCH/DELETE /api/agents/:agentID/memory/:memoryID` for maintainers.
- **Studio**: agent editor gets a Memory tab: scope, recall budget, extraction on/off, topics with examples, shared
  memory browser. Admins see counts and usage per agent, not users' private text.
- **Retention**: `maxEntriesPerNamespace` (oldest invalid entries purged first), `retentionDays` for pending and
  invalid entries, and user deletion purges every `user:<id>` namespace and its versions.

### M8. Memory evals (P1, with evals)

Multi-session eval cases in the eval suite format (gap review proposal 3): a case is a list of sessions run in order
against a fresh namespace, then assertions. Categories follow LongMemEval: single-fact recall, preference
application, **knowledge update** (a later session contradicts an earlier one), temporal ("before I moved…"),
abstention (asks about something never said), and **poisoning** (a tool result tries to plant a memory; expect no
active entry). Run with the scripted model in engine tests for the plumbing, real models for quality.

## How it fits

```
           user turns, final answers            tool results
                     │                               │
           ┌─────────┴──────────┐          (evidence only, taints the run)
           ▼                    ▼                    │
   memory_save / update   extraction job ◄── run.finished
     (hot path, M1/M4)    (topics, M3)
           │                    │
           └────► consolidate ──┘──► memory + memory_version (PostgreSQL, M1)
                                          │      ▲
                         pending ─► review │      │ seed / edit / purge
                       (Chat, Studio M4/M5)│      │ (user, maintainer M5/M7)
                                          ▼
                     recall at run start: core profile + relevant facts + last episode (M2)
```

## Order

1. **M1** entries, revisions, update, dedupe, redaction — small, and every later step needs revisions.
2. **M4** taint and pending — the security fix; before anything writes more memories automatically.
3. **M2** keyword search and budgeted recall; embeddings once the knowledge `Embedder` port lands.
4. **M3** extraction (add-only first, then consolidation) and **M8** memory evals together, so quality is measured
   from the first version.
5. **M5** shared agent memory, **M7** Studio tab and export.
6. **M6** procedural changes once agent versions and evals exist.

Each step ships with its contract change first, the store contract suite (memory + PostgreSQL adapters), a new
`STEPS` entry rather than an edited one, and a scripted-model engine test.

Tracked as epic `agent_playground-303`: `303.1` M1 (P0), `303.2` M4 (after M1), `303.3` M2 (after M1 and knowledge
`cxf.3`; embeddings after `cxf.4`), `303.4` M3 (after M1, M2, M4), `303.5` M8 (after M1 and Registry v2 `ym9.4`),
`303.6` M5 (after M1, M4), `303.7` M7 (after M1, M3, M5), `303.8` M6 (after M3 and Registry v2 `ym9.3`).

## Open questions

- Should `user` scope (shared across all of a user's agents) stay? Cross-agent leakage between a personal agent and a
  work agent is a privacy surprise; ChatGPT-style products default to it, enterprise platforms scope by agent. Keep
  it opt-in per agent.
- Taint granularity: per run (simple, proposed) or per tool call with explicit trust labels on toolbox operations
  (precise, more work). Start per run.
- Extraction trigger for long sessions: per run (proposed) or on session idle, which batches several runs into one
  call and costs less.
