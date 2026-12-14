# Proposal: reusing opencode and grok-build ideas in `@xone/agent`

Status: items 1–8 implemented (2026-12-14). P3 items 9–11 are not.

## 1. Can we import either core directly?

No. We should port patterns, not code.

| Repo                              | License    | Where the core lives                                                                                                                    | Can we import it?                                                                                                                                                                                                         |
| --------------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `~/code/opensource/opencode`      | MIT        | `packages/ai` (LLM client, tool runtime), `packages/core/src/session/runner/*` (loop), `packages/core/src/permission*`, `packages/schema` | No. Everything is built on Effect-TS (`Context.Service`, `Layer`, `Fiber`). `@opencode/core` is tightly coupled to drizzle, plugins, config and codemode. Using it would mean rewriting the repo in Effect.             |
| `~/code/opensource/grok-build`    | Apache-2.0 | `crates/codegen/xai-grok-shell` (turn loop), `xai-grok-sampler`, `xai-tool-runtime`, `xai-grok-compaction`, `xai-grok-permission-rules` | No. It is Rust. Its compaction and permission crates are host-agnostic, which makes them clean designs to port.                                                                                                          |

Our `@xone/agent` is about 1,000 lines and already has the same overall shape as both cores:

- ports and adapters
- event-sourced runs with a per-run `seq`
- last-match-wins permission rules
- a scripted model and cassettes for tests

The gap is in robustness features, not in architecture. Both licenses allow copying ideas, and short adapted snippets are fine with attribution. The proposal is to **keep our core and add the pieces below**, each behind the rules in `AGENTS.md`:

- contracts first
- events folded in `run-state.ts`
- settings in `xone.json`
- cassettes re-recorded

## 2. Where we stand

| Concern       | `@xone/agent` today                                                    | opencode                                                                 | grok-build                                                                                   |
| ------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| Step result   | `"done" \| "continue"` plus thrown errors                              | `Completed \| Retry \| RecoverFull \| Compacted \| OutputLimit …`        | `TurnOutcome`, plus a `ToolLoop` enum for each batch of tool calls                           |
| Tool calls    | Sequential: parse, then permission, then execute                       | Parallel, results in call order                                          | Prepare one by one (parse, hook, permission), then run in parallel, results in index order   |
| Tool output   | No limit                                                               | 2000 lines / 50 KiB, full output saved to a file                         | Head and tail kept, middle cut, full output saved to a log                                   |
| Model errors  | `Model.Error` with a reason, no retry                                  | Retry, plus compact-then-retry when the context overflows               | 15 retries, exponential backoff with jitter, honors `Retry-After`                            |
| Runaway loops | `maxSteps` only                                                        | Step allowance, and a stop after 3× `finish=length`                     | Repeated-call detection (canonical hash, nudge once, then stop)                              |
| Compaction    | Triggered by message count, keeps the tail without splitting tool pairs | Triggered by tokens (measured plus estimated), headroom buffer, structured checkpoint | Host-agnostic engine, tail selection that never splits tool pairs, detects bad summaries |
| Permission    | `once / always / reject`, timeout, policy                              | The same lattice, plus reject-with-feedback and saved rules             | A `FollowupMessage` decision, compound shell commands split before checking                  |
| Tests         | Scripted model, cassettes, memory store                                | —                                                                        | Scripted mock server with injectable failures and strict script checks                        |

## 3. Proposed changes, in priority order

### P1: small and high value (about 1–2 days)

1. **Tool output cap** (opencode `packages/core/src/tool-output.ts`, grok bash tool).
   - In `Tool.registry().execute`, cut any output over `toolOutputMaxChars` (in `xone.json`, default about 16k).
   - Keep the head and the tail, and tell the model what was cut (for example "… 12,340 chars omitted …").
   - No contract change: `tool.finished.output` already carries the text.
   - This directly lowers token cost and the risk of prompt injection from large files.
2. **Model retry decorator** (grok `xai-grok-sampler/src/retry.rs`).
   - Add `packages/agent/src/model/retry.ts` with `Retry.wrap(model, { attempts, baseMs, maxMs })`.
   - It retries only the `rate_limit`, `network` and 5xx `provider` reasons.
   - Backoff doubles, has ±20% jitter and honors `Retry-After`.
   - It never retries `aborted`, `auth` or `cassette`.
   - It sits as an adapter beside `openai.ts`, so the loop does not change.
   - Optional contract event: `model.retried { attempt, delayMs, reason }`.
3. **Typed step outcome** (opencode `runner/step.ts`, grok `TurnOutcome`). This is an internal refactor of `loop.ts`:
   - `step()` returns `{ kind: "done" } | { kind: "continue" } | { kind: "failed", error } | { kind: "aborted" }`.
   - This removes the `catch → unknown` juggling in `execute`.
   - It also prepares for the next item.
4. **Doom-loop guard** (grok `IdenticalToolCallRun` in `acp_session_impl/turn.rs`).
   - Hash each step's tool calls. The key is the sorted list of `name + canonical JSON(args)`.
   - After N identical steps (`repeatLimit`, default 3), add one user nudge ("You repeated the same call; change approach or answer").
   - After 2N, stop with a new status, `Run.Status = "looped"`.
   - Contract change: `run.ts`, `run-state.ts`.
   - This answers Part 5 question 5 (runaway loop) in the assignment.

### P2: medium (about 2–3 days)

5. **Compaction by tokens instead of message count** (opencode `session/compaction.ts`, grok `xai-grok-compaction`).
   - Trigger when the last `usage.input` plus an estimate of the text added since (chars ÷ 4) is more than `contextWindow − buffer`.
   - The `xone.json` fields become `compaction: { contextWindow, bufferTokens, keepRecent }`.
   - Use a structured checkpoint prompt with sections for goal, facts found, files written and open items.
   - Reject a degenerate summary (empty or very short) instead of replacing the history with it.
   - Keep the current `boundary()` tool-pair rule.
6. **Reject with feedback** (opencode `CorrectedError`, grok `Decision::FollowupMessage`).
   - `POST /api/permissions/:id/reply` accepts `{ reply: "reject", message?: string }`.
   - The message is returned to the model as the tool result instead of `REJECTED`, so the user can steer without cancelling.
   - Contract change: `permission.ts` and the `permission.replied` event.
7. **Tool capabilities and controlled parallelism** (grok `ToolCapabilities`, opencode `ai/src/tool-runtime.ts`).
   - Add optional `readOnly?: boolean` and `timeoutMs?: number` to `Tool.Info`.
   - Keep the prepare-and-permission phase sequential, in the order the model asked, so approvals stay ordered.
   - Then run the approved **read-only** calls in parallel, and push results in call order.
   - Enforce timeouts with `AbortSignal.any([run.signal, AbortSignal.timeout(ms)])`.
   - On cancel or reject, every remaining call gets a synthetic "cancelled" result (the grok invariant), so the history always stays valid.
8. **Failure injection in the scripted model** (grok `xai-grok-test-support/src/mock_server.rs`).
   - A scripted entry may be `{ throw: new Model.Error("rate_limit", …) }`.
   - This lets us test items 2, 3 and 4 without mocks, in line with the "avoid mocks" rule.

### P3: optional, later

9. **Streaming deltas as ephemeral events** (opencode `session.text.delta`, grok `SamplingEvent`).
   - Add `Model.Info.stream?()` and push `text.delta` events to live subscribers, without storing them.
   - This weakens the "store first, then push" rule. It needs an explicit "ephemeral" class in contracts.
   - Do it only if the UI needs live typing.
10. **Subagents as child runs** (opencode `tool/plugin/subagent.ts`, grok `task` tool).
    - A `task` tool calls `engine.run` with `parentRunID`, a smaller `maxSteps`, a depth limit and a stricter permission map.
    - Token usage is rolled up into the parent run.
    - This is useful for Part 8 discussions, and not needed for the expense product.
11. **Code mode reference for Part 9**: opencode has a real implementation in `packages/core/src/codemode/` (`api.ts`, `bun.ts`). It is worth reading next to Cloudflare's docs before writing `code-mode.ts`. It is not something to copy.

### Do not adopt

- Effect-TS, or opencode's provider layer with about 30 providers. Our single OpenAI-compatible adapter is enough.
- ACP, the leader/remote mode, the plugin marketplace and the hooks system.
- An OS sandbox (Landlock, Seatbelt, seccomp). The workspace path guard in `@xone/expense` is the right level here.
- Goal mode (planner, strategist, verifier), inbox/steer queues, snapshot/revert, and models.dev pricing.

## 4. Where each change lands

| Change             | contracts                                     | agent                               | expense                    | server / web               |
| ------------------ | --------------------------------------------- | ----------------------------------- | -------------------------- | -------------------------- |
| 1 Output cap       | `config.ts` (+ generate)                      | `tool.ts`                           | pass config                | —                          |
| 2 Retry            | `config.ts`, optional event in `event.ts`     | `model/retry.ts`                    | wrap model in `assistant.ts` | `run-state.ts` if event added |
| 3 Step outcome     | —                                             | `loop.ts`                           | —                          | —                          |
| 4 Doom-loop        | `run.ts` status, `config.ts`                  | `loop.ts`                           | —                          | `run-state.ts`             |
| 5 Token compaction | `config.ts`                                   | `compaction.ts`, `prompts.ts`       | re-record cassettes        | —                          |
| 6 Reject feedback  | `permission.ts`, `event.ts`, `api.ts`         | `permission.ts`, `loop.ts`          | —                          | handler and UI input       |
| 7 Parallel / timeout | —                                           | `tool.ts`, `loop.ts`                | mark `readOnly` tools      | —                          |
| 8 Failure injection | —                                            | `model/scripted.ts`, tests          | —                          | —                          |

Every change keeps the dependency rule `contracts <- agent <- expense <- apps`. Each one finishes with `bun run check`, `bun run test`, and `bun run eval -- --replay`, re-recording when a prompt or tool changes.

## 5. Suggested first slice

Items **1, 2, 3 and 8** together. They need no new event types and no UI work, they can be tested offline with the scripted model, and they cover the most common real failures:

- tool outputs that are too large
- 429 and network errors
- an unclear loop control flow

Item 4 comes next, since the assignment asks about runaway loops.
