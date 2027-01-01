# Mastra gaps: serving agents over MCP, native providers with fallbacks, live scoring

Status: research and proposals, not a delivery decision. Original comparison: 2026-12-20, `origin/dev` at `111c95b`.
The [platform gap review](platform-gap-review.md) retains the broader comparison and cross-cutting requirements;
this document owns the deeper designs for published agents served over MCP, native providers/fallbacks and prompt
caching, and live scoring. Pre-release evaluation remains separate from scoring production traffic.

Source update at `560ec13`: the [agent contract](../../packages/contracts/src/agent-spec.ts) includes I/O;
[memory v2](agent-memory.md), [guardrails](guardrails.md), [hybrid knowledge search](knowledge-and-artifacts.md) and
[agent test cases](../../README.md#agent-test-cases) have implementations. The [route inventory](../../packages/contracts/src/api.ts),
[model adapter](../../packages/agent/src/model/openai.ts) and [telemetry](../../apps/server/src/telemetry.ts) do not establish
an MCP agent-serving endpoint, a native-provider fallback chain or live scorers. A–C remain proposals; no runtime checks
or tracking decisions were made in this pass.

## Original comparison against Mastra (`111c95b`)

| Mastra feature                                                           | Here                                                                                               | Status            |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- | ----------------- |
| `structuredOutput` with a schema, `object` on the result                 | `AgentSpec.io.output.schema`, `Run.Info.output` (`cxf.1`)                                          | Shipped           |
| Input, output and error processors; guardrails; `tripwire`               | Guard port and stage pipeline, trust labels, guardrails as registry data (`bsx`)                   | Shipped           |
| `RequestContext`, functions for instructions and tools                   | Declared run inputs `io.input` (`cxf.2`); agents stay data on purpose                              | Covered           |
| RAG, vector stores, Knowledge (alpha)                                    | Knowledge bases with keyword search (`cxf.3`); embeddings and hybrid search planned (`cxf.4`)      | Shipped / planned |
| Working memory, semantic recall, observational memory                    | Memory v2: kinds, hybrid recall, extraction, review (`303`, on its branch)                         | In progress       |
| Human-in-the-loop: approvals, `suspend`, `ask_user`                      | Permission gate with edit, `ask_user`, queued follow-ups, safe resume (`k4s.5`, `k4s.6`)           | Shipped           |
| Subagents, delegation, approvals that travel up                          | Subagents with handoff and parallel read-only calls, capped by the parent (`k4s`), pinned by label | Shipped           |
| Studio editor with versioned agents                                      | Agent drafts, versions, labels, promote and rollback (`ym9.3`)                                     | Shipped           |
| Datasets, experiments, scorers before release                            | Agent test cases and promotion gate (`ym9.4`); LLM judge deferred (`ym9.6.2`)                      | In progress       |
| Observability with OTel exporters                                        | OTLP exporter with `gen_ai.*` spans (`apps/server/src/telemetry.ts`)                               | Shipped           |
| `MCPServer`: agents as `ask_<key>` tools, workflows as `run_<key>`       | MCP client only. Serving _toolboxes_ is deferred (`j9g.7.2`); serving _agents_ is not tracked      | **Gap: A**        |
| `provider/model` strings for many providers, Gateway failover, fallbacks | One OpenAI-compatible adapter; no fallback model; no native Anthropic or Gemini features           | **Gap: B**        |
| Live scorers sampled on production traffic, trace scoring                | Test cases run only on candidates before publish; no score on real runs                            | **Gap: C**        |
| Workflows (`createWorkflow().then/.branch/.parallel`)                    | None                                                                                               | Not recommended   |
| Voice (TTS, STT, realtime)                                               | None                                                                                               | Not recommended   |

## A. Serve published agents over MCP (P1)

Mastra's `MCPServer` turns each registered agent into an `ask_<key>` tool, so Claude Desktop, Claude Code, Cursor or
another agent product can call it. Here, a published agent with an `io` contract is already a function: a typed input,
a run, a validated output. Exposing it over MCP is mostly wiring, and it uses the permission, guardrail, audit and
cost rules a direct `POST /api/runs` call already gets.

### Endpoint

- One Streamable HTTP endpoint, `POST /api/mcp` (plus `GET` for the server-to-client stream and `DELETE` to end an
  MCP session), served by a new adapter `apps/server/src/mcp/server.ts`.
- `tools/list` returns one tool per agent the caller may run. A personal access token sees every agent visible to
  its user. An agent key (`Trigger.Key`) sees only its own agent. Agents with `mode: "subagent"` are left out.
- Tool name `ask_<agent name>`. Agent names already match `^[a-z0-9][a-z0-9_-]*$`, which fits MCP tool names.
- `?label=` picks the label to run (default `production`, which falls back to the latest version when the agent has
  no labels). The resolved version is recorded on the run's part pins, like any run started by label.

### Tool shape

| MCP field                  | From                                                                                                              |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `description`              | `AgentSpec.description` (agents without one are left out of the list, as Mastra requires)                         |
| `inputSchema`              | `io.input.schema` when set, else `{ task: string }`. Declared input files are left out in phase 1                 |
| `outputSchema`             | `io.output.schema` when set                                                                                       |
| `annotations`              | `title` from the agent name; `readOnlyHint: false`, `openWorldHint: true` (an agent can do anything its tools do) |
| result `structuredContent` | `Run.Info.output` (only when it validated)                                                                        |
| result `content`           | `Run.Info.answer` as text, plus `resource_link` items for the run's output artifacts (download URLs)              |
| result `isError`           | `true` when the run ends `failed`, `cancelled` or blocked by a guardrail, with the reason as text                 |

### Runs started over MCP

- `Run.OriginKind` gains `"mcp"` (`{ kind: "mcp", tokenID? , keyID? }`). Every MCP call is unattended from the
  platform's view, so `unattended.onAsk` applies to permission asks, exactly as for webhooks and agent keys.
- Each `tools/call` starts a new session in phase 1. Mapping an MCP session to one Yellow Duck session (so a follow-up call
  continues the conversation) is phase 2. It needs an opt-in `sessionID` output field, because MCP clients do not
  expect tools to carry state.
- **Long runs.** If the client sends a `progressToken`, the adapter forwards `step.finished` and `tool.called` as
  `notifications/progress` messages. `notifications/cancelled` cancels the run. Phase 2 adds the MCP _tasks_ utility,
  so a client can poll a run that outlives its request timeout.
- **Asking the person (phase 2).** When the client declares the `elicitation` capability, `input.requested` (from
  `ask_user`) and `permission.asked` become `elicitation/create` requests instead of falling back to
  `unattended.onAsk`. The reply goes through the same `POST /api/runs/:runID/input` path internally, so the event
  log stays the same.

### Security

- The route is `authenticated` in `apps/server/src/auth/policy.ts`, with bearer tokens only (PATs with `write` scope,
  or agent keys). Cookies are refused, so a browser page cannot drive it with a signed-in session.
- The MCP spec requires servers to check `Origin` to stop DNS-rebinding attacks. A request that has an `Origin`
  header must have an allowed one (`Hosts`), and the existing `Host` check applies as for every route.
- Who may run an agent is decided by `@xone/builder/src/access.ts`, the same check `POST /api/runs` uses. The input
  is validated once against `io.input.schema` at this boundary and is treated as untrusted (trust labels from `bsx`).
- Existing rate limits and run concurrency limits for agent keys apply per token and per key.
- `tools/list` never shows prompts, tools or policies, only the description and the schemas.

### SDK and dependency rule

AGENTS.md lets only `packages/agent/src/tool/mcp.ts` import `@modelcontextprotocol/sdk`. Serving needs the SDK's
server side, which belongs in an app, not in `@xone/agent`. Proposed: allow exactly one more importer,
`apps/server/src/mcp/server.ts`, and say so in the rule. Writing JSON-RPC, session handling and protocol version
negotiation by hand would duplicate what the SDK maintains as the spec moves.

### Contracts and tests

- `packages/contracts/src/mcp-endpoint.ts`: how an agent maps to an MCP tool (pure functions shared with Studio,
  so it can preview "what MCP clients see"). `Api.routes` gets the three methods on `/api/mcp`.
- Tests drive a real server on port 0 with the real MCP client from `tool/mcp.ts` (`McpTools`) and the scripted
  model: list tools, call one with valid and invalid input, structured output, a failed run as `isError`, cancellation,
  a token without access, and an agent key that sees one agent.
- Studio: an "Use from MCP clients" panel on the agent page, with the endpoint URL, a ready-to-paste client config,
  and a link to create an agent key.
- Toolbox serving (`j9g.7.2`) later reuses the same adapter and endpoint family (`/api/mcp/toolboxes/:id`).

## B. Native providers, fallback models and prompt caching (P1)

Every provider goes through `model/openai.ts` today, as an OpenAI-compatible endpoint with a `baseUrl`. That reaches
most vendors, but it loses what their compatibility layers leave out: explicit prompt caching (Anthropic needs
`cache_control` breakpoints), thinking blocks that must be sent back unchanged, native file and PDF inputs, and exact
usage figures for cached tokens. There is also no second model to try when the provider is down or rate-limited past
retries. Mastra has both: native providers through `provider/model` strings, plus fallback models and Gateway failover.

### Provider kinds

- `Provider.Info.kind: "openai-compatible" | "anthropic"`, default `"openai-compatible"`, so stored providers keep
  working unchanged.
- New adapter `packages/agent/src/model/anthropic.ts`, the only file that imports `@anthropic-ai/sdk` (add it to the
  AGENTS.md rule). It implements `Model.Info` with `generate` and `stream`:
  - **Prompt caching:** a breakpoint on the system prompt with the tool list, and one on the newest message, so a
    run's stable prefix is cached across steps. `Usage.cached` comes from `cache_read_input_tokens`, and cache writes
    are priced through `Provider.Price` (add `cacheWritePerMTok`).
  - **Thinking:** thinking blocks with their signatures go into `AssistantMessage.extraContent` and are sent back
    unchanged, the way Gemini signatures already are.
  - **Attachments:** images and PDFs as native content blocks through the existing `AttachmentReader`.
  - **Errors** map onto `Model.ErrorReason`, so `RetryModel` behaves the same with every adapter.
- Gemini stays on its OpenAI-compatible endpoint until something it alone supports is needed. Every adapter is one
  file, so adding `model/gemini.ts` later changes nothing else.
- A context-management follow-up from the gap review (proposal 11) becomes measurable here: keep the system prompt
  and tools byte-stable across steps, and watch `cached` in usage.

### Fallback models

```ts
AgentSpec.fallbacks?: Array<{ provider: Id.Provider; model: string }>   // at most 3, tried in order
```

- `packages/agent/src/model/fallback.ts`: `FallbackModel.wrap(primary, fallbacks)` returns a `Model.Info`. Each model
  in the chain is already wrapped in `RetryModel`, and the next one is tried only after retries run out, and only for
  `rate_limit`, `network`, `provider` or `auth` errors. `bad_request` is not retried on another model, because the
  request itself is wrong.
- When streaming, the switch happens only before the first delta, for the same reason `RetryModel` stops retrying
  then. A failure after text has streamed fails the step as it does today.
- New event `model.switched { from, to, reason }`, added in `packages/contracts/src/event.ts` and folded in
  `apps/chat/modules/agent/lib/run-state.ts` (a quiet note in the activity list). `step.finished` records which model
  answered, so cost is charged at that model's price and the OTel `chat` span carries the right `gen_ai.request.model`.
- Vision: a fallback model without vision gets extracted text, which the attachment path already handles. Tool-calling
  support is assumed for every listed model, the same assumption made for the primary model.
- Studio: a fallback list in the agent editor, limited to models from configured providers. A static check
  (`ym9.4.2`) warns when a fallback has a much smaller context window or no price set.

### Tests

- Scripted models that fail with each `ErrorReason`: a switch on the right reasons, no switch on `bad_request`, no
  switch after a delta, the event emitted once, cost charged to the model that answered.
- The Anthropic adapter is tested on how it maps messages, tools, cache breakpoints and usage, using recorded reply
  fixtures served by a small local HTTP server on port 0 (no mocks of the SDK).

## C. Live scoring on real runs (P2)

Test cases (`ym9.4`) say whether a candidate is good enough _before_ it is promoted. Nothing says how a version does on
real traffic afterwards. Mastra attaches scorers to agents with a sampling rate, scores live runs in the background, and
stores the results next to traces. LangSmith and Langfuse do the same with online evaluators. This builds on the test
case assertions and the deferred LLM judge (`ym9.6.2`), so one scoring vocabulary serves both.

### Model

```ts
AgentSpec.scoring?: {
  scorers: Array<{
    id: string                                             // stable within the agent, e.g. "answers-in-french"
    check: AgentTest.Assertion | { type: "judge"; rubric: string; model?: { provider; model } } | { type: "output_valid" }
    sample: { rate: number; origins?: Run.OriginKind[] }   // 0 < rate <= 1; all origins when unset
  }>
}

Score = { id, runID, agentID, agentVersion, scorerID, value: number /* 0..1 */, reason?: string,
          source: "scorer" | "user", createdAt }
```

- Sampling is deterministic: a run is scored when `hash(runID, scorerID) < rate`. Re-running the scorer job never
  double-counts, and the same run is always in or out.
- Scorers run after `run.finished`, on the existing queue (`packages/agent/src/queue.ts`), and never delay the run.
  A score is a fact about a finished run made by a different actor, so it lives in its own store (`score-store` in
  `@xone/builder`, memory and PostgreSQL adapters joining a contract suite), not in the run's event log.
- The judge sees the task, the answer, `output` and the tool calls, after the secret redactor and with tool output
  labelled untrusted (from `bsx`). Its own cost is counted against a platform `scoring.budget` setting, not the user's
  run budget.
- **User feedback:** thumbs up or down in Chat on a finished run writes a `Score` with `source: "user"` and an optional
  comment (`POST /api/runs/:runID/feedback`, owner only).
- **Telemetry:** scores are exported as OTel `gen_ai.evaluation.result` events on the run's trace, so Langfuse,
  Arize or Datadog show them next to the spans.

### Using the scores

- Studio agent page: score trend per scorer, split by version and label, so a promotion that made things worse shows
  up within a day.
- "Add as test case" on a low-scoring or thumbs-down run copies its task and inputs into the agent's test cases
  (`ym9.4`) with the failing check as an assertion. This is Mastra's dataset loop, built from production runs.
- Later: an alert setting (score below a threshold over N runs) that writes an audit entry and, with webhooks
  (`ym9.6.1`), notifies a channel.

### Routes

`GET /api/agents/:agentID/scores?version&label&scorer&from&to` (aggregates), `GET /api/runs/:runID/scores`,
`POST /api/runs/:runID/feedback`. All are classified in `policy.ts`; agent aggregates need edit access on the agent,
run scores follow run ownership.

## Suggested order

1. **B, fallbacks first** (`FallbackModel` and `model.switched`): small, engine-only, and it removes a single point of
   failure for every agent. Then the Anthropic adapter with caching, which cuts cost for long runs.
2. **A, phase 1** (list, call, structured output, progress, cancel): small once `io` is in place, and it makes every
   published agent usable from any MCP client. Phase 2 (sessions, elicitation, tasks) follows real usage.
3. **C** once `ym9.4` is merged and `ym9.6.2` (judge) is picked up, because it reuses both.

Each step starts with its contract change, adds its store suite where it adds a store, and ships a scripted-model
engine or server test.

## Tracking

Beads epic `agent_playground-5vh` "Mastra gaps: MCP serving, native providers, live scoring" (label `mastra-gaps`),
`discovered-from` the gap review epic `agent_playground-k4s`:

- `5vh.1` (P1) Serve published agents as MCP tools at `/api/mcp` (list, call, structured output, origin `mcp`)
- `5vh.2` (P2) MCP progress, cancellation and the Studio "Use from MCP clients" panel (after `5vh.1`)
- `5vh.3` (P3) MCP sessions, elicitation for asks, tasks for long runs (after `5vh.1`)
- `5vh.4` (P1) Fallback models: `AgentSpec.fallbacks`, `FallbackModel`, `model.switched`, Studio editor
- `5vh.5` (P2) Native Anthropic adapter: provider kind, prompt caching, thinking, native attachments
- `5vh.6` (P2) Score store, scorers on agents, sampled background scoring (after `ym9.4` and `ym9.6.2`)
- `5vh.7` (P3) Chat feedback, Studio score trends, "Add as test case", OTel evaluation events (after `5vh.6`)

## Not recommended

- **Workflows as a second programming model** (Mastra `createWorkflow`). This was already decided in
  `platform-gap-review.md`. The loop, subagents, `io` contracts and triggers cover the use cases in `docs/usecases/`,
  and a graph editor is a large surface to maintain.
- **Code-defined agents or functions for instructions** (Mastra's dynamic `instructions`/`tools`). That breaks
  "agents are data". `io.input` plus prompt templates cover per-request differences.
- **A hosted model gateway** (Mastra Gateway). Provider keys stay encrypted per provider here. Fallbacks give the
  availability benefit without sending traffic and keys through a third party.
- **Voice.** No use case asks for it. If one does, it is a new provider kind and adapter pair (`Speech` port), not an
  engine change.
- **Exposing every agent over MCP by default.** Agents appear only when the caller may run them and they have a
  description. Admins can turn the endpoint off in settings (`mcpServer.enabled`; off on new installs).

## Open questions

- Should MCP exposure be opt-in per agent (`AgentSpec.expose.mcp`) rather than "everything the caller may run"?
  Proposed: not in phase 1, because access rules already limit the list and an extra flag is one more thing to forget.
  Revisit if admins ask to hide internal helper agents (phase 1 already leaves out `mode: "subagent"` agents).
- Fallbacks across providers send the conversation to a second vendor. Should a policy be able to forbid that for
  agents handling restricted data? Proposed: yes, as a ceiling setting `models.crossProviderFallback`.
- Is the judge model per scorer or one platform default? Proposed: platform default with a per-scorer override,
  the same choice as embeddings in `knowledge-and-artifacts.md`.

## Sources

- Mastra: [agents overview](https://mastra.ai/docs/agents/overview), [MCP](https://mastra.ai/docs/connections/mcp),
  [evals](https://mastra.ai/docs/evals/overview), [structured output](https://mastra.ai/docs/agents/structured-output),
  [processors](https://mastra.ai/docs/agents/processors), [memory](https://mastra.ai/docs/memory/overview),
  [subagents](https://mastra.ai/docs/subagents), [human-in-the-loop](https://mastra.ai/docs/agents/human-in-the-loop),
  [observability](https://mastra.ai/docs/observability/overview)
- MCP specification: Streamable HTTP transport and `Origin` validation, tool `outputSchema` and `structuredContent`,
  progress and cancellation utilities, elicitation, tasks ([modelcontextprotocol.io/specification](https://modelcontextprotocol.io/specification))
- OpenTelemetry GenAI semantic conventions: evaluation events
  ([opentelemetry.io/docs/specs/semconv/gen-ai](https://opentelemetry.io/docs/specs/semconv/gen-ai/))
