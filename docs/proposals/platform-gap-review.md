# Platform gap review: engine, runs, agents, memory and apps

Scope: everything except toolboxes and the registry. Compared with LangGraph Agent Server (LangSmith), Dify, OpenAI
Agents SDK / AgentKit, Claude Managed Agents, Copilot Studio, n8n, Letta and Mastra. Dated 2026-12-19.

Status: historical comparative review. The original gaps, rankings and designs below are preserved, not a current
backlog. Source reconciliation at `560ec13`:

| Original areas | Current home and remaining question |
| --- | --- |
| 1, 4 — memory, workspaces, attachments | [Memory v2](agent-memory.md), [workspace behavior](../../README.md#workspace-and-generated-files) and [knowledge/I/O](knowledge-and-artifacts.md) cover scoped memory, session workspace, attachments and declared I/O. Keep the original isolation and provider-content requirements as context. |
| 2, 3 — releases, evaluation | [Versions and history](../../README.md#versions-and-history) covers drafts, pins, cases and registry gates; agent rollback is a label move, not the new-version sketch below. Dataset/experiment comparison and pre-release judging remain distinct from [live scoring](mastra-gaps.md#c-live-scoring-on-real-runs-p2). |
| 5, 6 — triggers and human input | [Run and trigger contracts](../../packages/contracts/src/api.ts) and [hardening findings](studio-hardening.md#revalidation-at-560ec13) cover cron/webhook/key runs, input requests, edited approvals and follow-ups. [MCP serving](mastra-gaps.md#a-serve-published-agents-over-mcp-p1) owns the later agent-channel proposal. |
| 7, 8 — recovery and spend | [Loop](../../packages/agent/src/loop.ts) has stable idempotency keys and reconfirms interrupted unsafe calls; upstream exactly-once is not guaranteed. [Settings](../../packages/contracts/src/settings.ts) has cost quotas; [provider/fallback research](mastra-gaps.md#b-native-providers-fallback-models-and-prompt-caching-p1) owns cache-aware provider follow-ups. |
| 9–11 — delegation, telemetry, context | [Engine](../../packages/agent/src/engine.ts), [telemetry](../../apps/server/src/telemetry.ts) and [compaction](../../packages/agent/src/compaction.ts) cover handoff/parallel reads, GenAI spans and clearing tool results before summarizing. Child recovery and stable-prefix caching should be assessed separately; do not infer them from these features. |

## What is already strong

Keep these; most comparable platforms do worse.

- **Event log as the source of truth** (`seq`, replay with `after`, fold into views). Same model as LangGraph threads and
  Managed Agents session events, but simpler.
- **Durable runs** with leases, checkpoints after each reply and tool result, and `run.resumed`. LangGraph needs a
  checkpointer and a queue for this; Dify and n8n lose in-flight agent runs on crash.
- **Permission gate with `once/always/reject`, rejection feedback to the model, ceiling policy.** Richer than Dify
  and n8n; close to LangGraph `interrupt` plus OpenAI `needs_approval`.
- **Loop guard, retries, token budget, tool output cap, parallel read-only calls.** Most visual builders lack a loop
  guard entirely.
- **Agents as data, provider-neutral `Model` port.**

## Original gaps, ranked

| #   | Area                         | Baseline then                                                               | How others handle it                                                                                                                                                          | Severity |
| --- | ---------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| 1   | Memory and workspace scoping | `notes.md` and `workspace/` are one folder shared by every user and agent   | LangGraph Store is namespaced (`(user_id, "memories")`); Managed Agents attaches memory stores per session; Letta keeps memory blocks per agent; ChatGPT memory is per user | P0       |
| 2   | Agent versioning             | `PUT /api/agents/:id` replaces in place; resume reads the current spec      | LangGraph assistants have versions; Dify has draft → publish → rollback; AgentKit and Copilot Studio publish versions                                                        | P0       |
| 3   | Evaluation                   | None; only manual runs in Chat                                              | LangSmith datasets + evaluators + experiments per version; Dify/Vertex test sets. (OpenAI is winding down hosted Evals, which shows evals belong next to your own versions)  | P1       |
| 4   | Inputs beyond text           | `Model.Message.content` is a string; no attachments on runs                 | Dify file upload on chat/agent APIs; Responses API and Anthropic content blocks (image, file, document); Managed Agents mounts files into the sandbox                          | P1       |
| 5   | How runs start               | Only a person in Chat or an API call                                        | LangGraph cron jobs and webhooks; n8n triggers; Dify publishes an app as API, web app and MCP server; Copilot Studio channels                                                  | P1       |
| 6   | Human input mid-run          | Approve/reject only                                                         | LangGraph `interrupt` can ask any question and accepts edited tool args; OpenAI approval can edit; Managed Agents sessions accept user messages while running                  | P1       |
| 7   | Side-effect safety on resume | A tool may run twice if the crash lands between execute and checkpoint      | LangGraph durable `task`s cache results; Temporal/Restate activity IDs; Stripe-style idempotency keys                                                                         | P1       |
| 8   | Cost and quotas              | `limits.budget.maxTokens` per run only                                      | LangSmith/Langfuse cost per trace from a price table; Dify and Copilot Studio quotas per workspace; Bedrock/Vertex per-project limits                                         | P2       |
| 9   | Subagents                    | `task` runs one child at a time, child is not resumed, no handoff           | OpenAI SDK has both agents-as-tools and handoffs; Claude Code runs subagents in parallel; LangGraph subgraphs share the checkpointer                                          | P2       |
| 10  | Observability export         | Own events only                                                             | OpenTelemetry GenAI semantic conventions (Langfuse, LangSmith, Arize, Datadog all ingest them); OpenAI traces dashboard                                                       | P2       |
| 11  | Context management           | Summary replaces old steps, chars/4 estimate                                | Anthropic context editing clears old tool results first, then compacts; OpenAI conversation compaction; prompt caching keeps a stable prefix                                  | P3       |

## Original proposals and follow-ups

### 1. Scoped memory and per-session workspaces (P0)

The current shared folder leaks one user's notes and files into every other user's runs, which also undercuts the
owner scoping added in `ce85540`.

- **Memory store** in `@xone/builder`: table `memory(id, namespace, key, text, created_at, updated_at)`, where
  `namespace` is `user:<id>`, `user:<id>/agent:<id>` or `agent:<id>` (shared, admin-written). `AgentSpec.memory`:
  `{ scope: "user" | "user_agent" | "none", readOnly?: boolean }`, default `user_agent`.
- Replace `save_note`/`read_notes` with `memory_save`, `memory_search`, `memory_forget`; the engine injects the top N
  entries into the system prompt (Letta / ChatGPT style) so the model does not need a read call for small stores.
- Chat gets a "What this agent remembers" panel (list, delete), as ChatGPT and Managed Agents expose.
- **Workspace** becomes per session in object storage (the artifact store already exists): reads see the session's
  uploads and earlier artifacts; `settings.workspace` stays only as an admin-mounted read-only source.
- Events: `memory.saved`, `memory.forgotten` (facts, so Chat can show them).

### 2. Agent drafts, published versions and pins (P0)

Mirror what toolboxes already do, so the platform has one versioning model.

- `agent_version(agent_id, version, spec, hash, note, created_by, created_at)`, immutable. `PUT` edits a draft;
  `POST /api/agents/:id/publish` and `/rollback` create versions (rollback = new version with old content, as for
  toolboxes).
- `Run.Info.agentVersion` is recorded at start; recovery recompiles that version, not the live draft (closes risk #3
  in `docs/profile/11-risks-roadmap.md`).
- Sessions follow the latest published version by default, with an optional pin. Subagent references pin a version or
  `latest`.
- Studio: a "Test draft" pane runs the draft in a throwaway session (Dify preview, AgentKit preview) before publish.

### 3. Evaluation suites as data (P1)

- `EvalSuite { agentID, cases: [{ task, attachments?, expect }] }`, where `expect` is any of: `contains`, `regex`,
  `jsonSchema` (on the answer), `toolCalled { tool, argsMatch? }`, `toolNotCalled`, `status`, `maxSteps`, and
  `judge { rubric, model }`.
- `POST /api/evals/:suiteID/runs { agentVersion | "draft" }` starts ordinary runs tagged `evalRunID`, with approvals
  auto-answered by a per-case policy (`allow`/`reject`), so the engine needs no special path.
- Results per case and a version-to-version diff in Studio (LangSmith experiments). Optional gate: publish refused when
  the suite pass rate drops below a threshold.
- The scripted model keeps engine tests deterministic; evals are for real models.

### 4. Content parts and run attachments (P1)

- `Model.UserMessage.content: string | Part[]`, `Part = text | image { artifactID } | file { artifactID }`. The
  OpenAI adapter maps to its wire format; a model without vision gets the extracted text (the skill extractor already
  does this).
- `Run.CreateInput.attachments: artifactID[]`, uploaded through `POST /api/sessions/:id/files` into the session
  workspace from proposal 1. Chat composer gets drag-and-drop.
- Keep `AssistantMessage` open for provider reasoning items (`extraContent` already carries Gemini signatures), so
  reasoning survives across steps for models that need it.

### 5. Triggers and agent endpoints (P1)

- `Trigger { agentID, agentVersion?, kind: "cron" | "webhook", schedule?, secret?, taskTemplate, runAs: userID }`.
  The server's lease loop already ticks; cron runs reuse it (one owner per due trigger via compare-and-swap, the same
  pattern as orphan takeover). Webhooks render `taskTemplate` with the validated body.
- Agent API keys scoped to one agent (`POST /api/agents/:id/keys`), so an integration can call
  `POST /api/runs` without a user password (Dify app keys).
- Later: expose a published agent as an MCP server tool (Dify, n8n do this), reusing `@modelcontextprotocol/sdk` in the
  one adapter file.

### 6. Ask the user, and edit before approving (P1)

- Built-in `ask_user { question, choices? }` tool: publishes `input.requested`, waits like a permission request with
  the same timeout, and resumes on `POST /api/runs/:id/input`. Folds into `run-state.ts` as a pending card.
- `Permission.Reply` gains `edit { arguments }`: the call runs with the edited arguments and `permission.replied`
  records both (LangGraph `interrupt` with `edit`).
- Queued follow-ups: a message sent while a run is running is appended before the next step instead of being refused
  (Managed Agents and Claude Code "steer").

### 7. Idempotency for consequential tools (P1)

- `Tool.Info.effect: "read" | "idempotent" | "unsafe"` (`readOnly` becomes `effect: "read"`).
- The engine passes `idempotencyKey = runID:callID` in the tool context; HTTP operations send it as
  `Idempotency-Key`.
- Write a `tool.started` checkpoint before executing an `unsafe` call. On resume, an `unsafe` call that started but has
  no result is not re-run blindly: it becomes a permission ask ("this may have run already") instead of
  `INTERRUPTED`.

### 8. Cost, quotas and usage reports (P2)

- Provider models get optional prices (`input`, `output`, `cachedInput` per million tokens). `TokenUsage` gains
  `cached` and `cost`.
- `limits.budget.maxCost` per run, plus quotas per user and per agent per day/month in settings, checked at run start
  and between steps (`budget.exceeded` with `limit: "cost" | "quota"`).
- `GET /api/usage?groupBy=user|agent|model&from&to` for Studio.

### 9. Subagents (P2)

- Run several `task` calls of one step in parallel when the child agent's tools are all `read` effect.
- Resume a child from its own checkpoint instead of returning `INTERRUPTED` to the parent.
- Add `handoff` mode: the child takes over the session for the rest of the conversation (OpenAI handoffs), useful for
  triage agents.

### 10. OpenTelemetry export (P2)

- An optional exporter in `apps/server` that maps events to OTel GenAI spans (`gen_ai.*` attributes): run = trace,
  step = `chat` span, tool = `execute_tool` span. Endpoint from bootstrap env. Redaction rules for secrets apply first.

### 11. Context management (P3)

- Before summarizing, clear the bodies of old tool results (keep the call and a "cleared" marker); summarize only if
  that is not enough.
- Keep the system prompt and tool list byte-stable across steps so provider prompt caching hits; report cached tokens
  (proposal 8).

## Tracking

Beads epic `agent_playground-k4s`. Proposal 2 is already covered by Registry v2 (`agent_playground-ym9.1`,
`ym9.3`) and proposal 3 by `ym9.4` (test cases, promotion gate) and `ym9.6.2` (LLM judge), so they have no issues
under this epic.

## Suggested order

1. Proposal 1 (memory/workspace scoping): security fix, small surface.
2. Proposal 2 (agent versions): unblocks evals, triggers and safe recovery.
3. Proposals 7 and 6: make consequential tools (the flight-booking use case) safe.
4. Proposals 3, 4, 5.
5. Proposals 8–11 as usage grows.

## Not recommended

- A visual workflow canvas (Dify, n8n, AgentKit). OpenAI is winding down Agent Builder; the model-driven loop plus
  subagents covers the use cases in `docs/usecases/` with less to maintain.
- An external workflow engine (Temporal, Restate) now. The event log plus checkpoints already gives durability;
  revisit only if proposal 7 is not enough.
- A vector database for memory before there is evidence it is needed. PostgreSQL full-text search over the memory
  table is enough at this scale; `pgvector` is the next step if it is not.
