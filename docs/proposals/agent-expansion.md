# Agent expansion: one run contract from Studio to production

**Recommendation: extend Yellow Duck's existing engine rather than embedding Mastra or building a second runner.** First
make sure Studio, input validation and execution use the same agent revision. Then let builders author structured
results and exercise files, approvals and warnings in Studio exactly as users experience them in Chat. These changes
unlock existing runtime capabilities without first building a workflow designer, new model adapters or a judge.

This is research, not delivery approval. Parity means a builder can configure, test, release and observe the same
outcome, not that a tenant can upload TypeScript. The checklist comes from the live
[Expand your agent](https://mastra.ai/docs/agents/overview#expand-your-agent) table. Implementation evidence is a
separate static snapshot: [Mastra core](https://github.com/mastra-ai/mastra/tree/47f290f9cacecf5c29977091d0acf4dd1651a5dd/packages/core/src)
at `47f290f` and Yellow Duck at `8b0e9ec`. No runtime reproduction is claimed. Missing means not found in the reviewed
contracts and wiring. This supplements the [platform review](platform-gap-review.md) and [Mastra gaps](mastra-gaps.md),
not their historical status tables or issue tracking.

## Where expansion happens

| Phase | Mastra | Yellow Duck counterpart |
|---|---|---|
| Define and register | [Mastra.addAgent](https://github.com/mastra-ai/mastra/blob/47f290f9cacecf5c29977091d0acf4dd1651a5dd/packages/core/src/mastra/index.ts#L3194) wires shared services; `getAgentById` retrieves the agent. | [Builder](../../packages/builder/src/builder.ts#L4390) resolves catalogs and selectors; [AgentSpec.compile](../../packages/agent/src/agent-spec.ts#L189) turns versioned data into instructions, visible/deferred tools, I/O and policy. [Host.create](../../packages/agent/src/host.ts#L82) supplies model clients and engine. |
| Prepare | [Agent](https://github.com/mastra-ai/mastra/blob/47f290f9cacecf5c29977091d0acf4dd1651a5dd/packages/core/src/agent/agent.ts#L10372) `generate` and `stream` share plain execution. [createPrepareStreamWorkflow](https://github.com/mastra-ai/mastra/blob/47f290f9cacecf5c29977091d0acf4dd1651a5dd/packages/core/src/agent/workflows/prepare-stream/index.ts#L77) prepares tools and memory in parallel, joins results and can stop on an input tripwire. | [Engine.begin and launch](../../packages/agent/src/engine.ts#L542) select session and agent, snapshot settings, acquire a lease, assemble history, scoped recall, permissions, budgets and tools. `start` returns early; `run` waits. |
| Iterate | [AgenticLoopBuilder](https://github.com/mastra-ai/mastra/blob/47f290f9cacecf5c29977091d0acf4dd1651a5dd/packages/core/src/loop/loop-builder.ts#L331) sequences model, gated tool calls, results, background work, signals, completion and goal checks. [decideContinuation](https://github.com/mastra-ai/mastra/blob/47f290f9cacecf5c29977091d0acf4dd1651a5dd/packages/core/src/loop/shared/continuation-core.ts#L269) applies stop policy and feedback. | [Loop.execute](../../packages/agent/src/loop.ts#L249) consumes queued input, checks cancellation, quotas and steps. `advance` accounts for cost including children; [answerCalls](../../packages/agent/src/loop.ts#L1176) overlaps reads, orders effects and records guarded results. Budgets stop further work, not tokens already generated. |
| Finish or resume | [MastraModelOutput](https://github.com/mastra-ai/mastra/blob/47f290f9cacecf5c29977091d0acf4dd1651a5dd/packages/core/src/stream/base/output.ts#L2783) exposes incremental and final results. Finish scoring is separate from in-loop correction. [Durable execution](https://github.com/mastra-ai/mastra/blob/47f290f9cacecf5c29977091d0acf4dd1651a5dd/packages/core/src/agent/durable/workflows/durable-loop-builder.ts#L289) is a separate path, not a property of streaming. | [Engine.subscribe and recover](../../packages/agent/src/engine.ts#L1119) replay sequenced facts then follow live, or adopt eligible expired leases from pinned checkpoints. `text.delta` is live only. [Loop.resume](../../packages/agent/src/loop.ts#L484) can re-ask questions or reconcile children; this is not arbitrary user suspension. |

## The eleven goals in scope

Mastra symbols below refer to `agent/agent.ts` in the linked core snapshot unless a different source is linked.
The three Yellow Duck columns describe current behavior; the last column is proposed.

| Goal / Mastra mechanism | Yellow Duck runtime | Contract / API | Studio / Chat | Next decision |
|---|---|---|---|---|
| Call external APIs or services — `convertTools`, [executeToolCall](https://github.com/mastra-ai/mastra/blob/47f290f9cacecf5c29977091d0acf4dd1651a5dd/packages/core/src/loop/shared/steps/execute-tool-core.ts#L44) | Native, HTTP/OpenAPI and registry MCP; scoped [discovery](../../packages/agent/src/tool/search.ts) | [Toolbox refs](../../packages/contracts/src/agent-spec.ts#L14), subsets, shared/user auth | [Tool fields](../../apps/studio/app/(workspace)/agents/_components/tool-fields.tsx) expose discovery and auth | Keep toolboxes; preview resolved operations, effects and required connections. |
| Keep context and preferences — [MessageHistory](https://github.com/mastra-ai/mastra/blob/47f290f9cacecf5c29977091d0acf4dd1651a5dd/packages/core/src/processors/memory/message-history.ts#L208), `WorkingMemory`, `SemanticRecall` | Session history plus [scoped lexical recall](../../packages/builder/src/memory-store.ts#L243), pins and opt-in extraction | [Memory](../../packages/contracts/src/memory.ts) review, purge, export | Settings and [personal controls](../../apps/chat/modules/agent/components/memory-panel.tsx) | Add typed preferences first; measure recall before adding embeddings. |
| Return typed objects — `structuredOutput`, `objectStream`, `object` | [submit_result](../../packages/agent/src/output.ts) validates locally with bounded retries; missing files can warn | [Run](../../packages/contracts/src/run.ts#L123) carries output and warnings | Editor exposes filename template; Test and Chat lack full result display | Author schemas and file requirements; show validated final objects, not partial JSON. |
| Pause for approval — `approveToolCall`, `declineToolCall`, `resumeStream` | [Permission gates](../../packages/agent/src/permission.ts), questions and connection waits; pending decisions in process | [Replies, cancellation and queued text](../../apps/server/src/handlers/run.ts#L132), no general resume | Chat replies; Test polls; no mid-run text composer found | Expose existing controls, then persist typed waits. |
| Build a multi-agent network — `onDelegationStart`, child stream and completion hooks | [Delegate or hand off](../../packages/agent/src/engine.ts#L358); inherited restrictions, depth and cancellation | Linked runs, not a graph scheduler | Nested activity in [Chat](../../apps/chat/modules/agent/lib/run-state.ts#L635) | Bound routing and validate child results. Supervisor delegation need not use `Agent.network`. |
| Register subagents — `listAgents` → `listAgentTools` | [TaskTool.create](../../packages/agent/src/tool/task.ts) restricts callable roster | Modes and [version/label refs](../../packages/contracts/src/agent-spec.ts#L54) | [Roster editor](../../apps/studio/app/(workspace)/agents/_components/agent-sections.tsx#L385) | Show resolved child version and verify it survives launch and recovery. |
| Transform messages — [processor stages](https://github.com/mastra-ai/mastra/blob/47f290f9cacecf5c29977091d0acf4dd1651a5dd/packages/core/src/processors/index.ts#L732) | Fixed guards and [compaction](../../packages/agent/src/compaction.ts), not general middleware | No general step processor spec | Guard controls only | Add ordered, named transformations, not executable hooks. |
| Keep agents safe — [classifier and TripWire](https://github.com/mastra-ai/mastra/blob/47f290f9cacecf5c29977091d0acf4dd1651a5dd/packages/core/src/processors/processors/classifier.ts#L326) | [Guard.evaluate](../../packages/agent/src/guard.ts) at input, tool input/output, output and memory write | [Rules](../../packages/contracts/src/guardrail.ts), findings and error policy | Agent rules and Chat findings | Cover objects, edits and alternate write paths before adding more outputs. |
| Correct work — [evaluateTaskCompletion](https://github.com/mastra-ai/mastra/blob/47f290f9cacecf5c29977091d0acf4dd1651a5dd/packages/core/src/loop/shared/steps/is-task-complete-core.ts#L58) | Schema/file nudges, no general rubric loop | [Saved cases](../../packages/contracts/src/agent-test.ts) are offline assertions | [Tests panel](../../apps/studio/app/(workspace)/agents/_components/tests-panel.tsx), not an online judge | Add bounded completion criteria and explicit failure reasons. |
| Swap instructions or models by context — `getInstructions`, `resolveModelSelection` | [Input.render](../../packages/agent/src/input.ts#L141) renders user data, not trusted metadata | Typed inputs, server origin, configured model | Input preview and model picker | Resolve allowlisted variants per run. |
| Slack, Discord or Telegram — [AgentChannels.dispatchInboundMessage](https://github.com/mastra-ai/mastra/blob/47f290f9cacecf5c29977091d0acf4dd1651a5dd/packages/core/src/channels/agent-channels.ts#L487) | Trigger starts, not conversation bridges | Webhooks and keys, no channel bindings found | No channel setup found | Optional authenticated transport into the same run path. |

## Design and delivery gates

### 1. Resolve once, then test the actual candidate

**Static risk, not a reproduced bug:** [run creation](../../apps/server/src/handlers/run.ts#L73) validates against
`engine.agents.get(targetAgentID)` without the selector. [Engine.begin](../../packages/agent/src/engine.ts#L577)
selects later; [selectorTarget and compiledFor](../../packages/builder/src/builder.ts#L4545) can resolve different
schemas. A draft requiring a receipt instead of the published reference number could reject valid submissions or
admit invalid ones. First exercise both directions, including file types, before declaring a defect.

Have builder authorize actor, origin, session and selector and return an immutable candidate with draft revision or
release ID, dependency pins and compiled I/O. Verify attachment membership, validate once against that candidate,
then start with it, never a fresh label lookup. Reject stale draft revisions and conflicting session pins. Apply the
same boundary to keys and triggers with their own restrictions. A browser cookie does not prove Studio access.
An active local run queues rendered text; explicitly reject unsupported attachment or selector changes on that path.

Extend [the editor](../../apps/studio/app/(workspace)/agents/_components/agent-editor.tsx#L422) and preserve fields
through [form round trips](../../apps/studio/app/(workspace)/agents/_lib/agent-form.ts#L572). Replace the task-only
[Test panel](../../apps/studio/app/(workspace)/agents/_components/agent-test-panel.tsx) with a saved-revision session:
upload files first, submit inputs, handle approval/edit/deny, questions, follow-up text and cancel. Share presentation
through UI primitives. Fold terminal output, warnings, artifacts, citations and text fallback identically on replay.
Before displaying objects, guard them before persistence and revalidate after redaction; never publish invalid data.

**Exit:** a label move between validation and launch cannot change the run. Exercise draft/version/label, continuation,
unauthorized key and foreign file cases. Compare live, reloaded and API results for success, invalid output, missing
file, refusal and cancellation. Verify a legacy draft survives edit, export, import and release unchanged in meaning.

### 2. Add scoped context, transformations and supervisor controls

After candidate pinning, compile optional ordered rules over server-derived identity attributes, origin and validated
public fields. Select only published prompt blocks and allowed models, with an explicit default. Pin rule version and
resolved choices, not secrets. Preview the matched rule in Studio. Never let a prompt grant access. Pass only declared
fields to children; recover the original choices but recheck current permissions.

Start with deterministic input normalization, step context trimming and result projection. Give each a stage, order,
size limit and failure policy. Keep mandatory platform guards before agent rules and check transformed values before
use. Buffer text requiring whole-answer checks. [Tool dispatch](../../packages/agent/src/loop.ts#L1265) emits
`tool.called` early: inspect audit payloads before assuming they are redacted. Recompute resources and authorization
after edits. Apply [memory policy](agent-memory.md) to updates and [extraction](../../packages/builder/src/memory-extraction.ts)
as well as saves. Store typed preferences by existing scope and revision; any semantic index must honor purge and opt-out.

Trace [compiled child refs](../../packages/builder/src/builder.ts#L4423) through [ID-based dispatch](../../packages/agent/src/engine.ts#L341)
before assuming version fidelity. Carry the resolved child pin, allowed context, call limit and result schema into each
delegation. Keep read-only concurrency bounded. Delegation returns a validated result to the parent; handoff transfers
the conversation. Require compatible terminal contracts for handoff or reject it at compile time.

**Exit:** spoofed roles cannot change privileges. Test split-stream secrets, edited destinations, memory isolation and
purge, moved child labels, child cancellation, inherited denial and cost reconciliation after restart.

### 3. Make waits durable and correction measurable

Build on pinned execution and guarded results. Persist pending operations with run, call, attempt, expected actor,
payload schema, expiry and checkpoint. Release the worker; list authorized waits and atomically claim one reply.
Recheck ownership, policy and pins before dispatch. Denial, expiry and cancellation close the wait without executing.
Recover parent and child together. Use stable effect IDs across retries; if a remote write is uncertain, reconcile or
require fresh review, never promise exactly-once execution.

Independently, extend [runAgentTestCase](../../packages/builder/src/builder.ts#L3059) with isolated tool fixtures and
assertions for successful effects, object fields, files, warnings and child outcomes. An in-memory run store and
automatic approvals do not isolate external calls. Compare exact releases on saved cases before enabling an agent
promotion gate; the existing registry follower gate is not [promoteAgent](../../packages/builder/src/builder.ts#L3598).

Only then offer an opt-in completion rule: deterministic checks first, then a versioned nonempty rubric, threshold,
judge timeout and cost ceiling. Record a redacted reason and score; allow one feedback turn within remaining limits,
without repeating writes. On exhaustion report unmet criteria; on judge failure report unavailable, not pass.
Keep this separate from sampled post-run scoring, which cannot change an answer.

**Exit:** restart during approval, connection and child waits; race duplicate, expired and wrong-user replies against
cancel. Verify no unauthorized effect. Script pass, repair, repeated failure and judge timeout; assert bounded spend,
no repeated write and no production credentials in saved cases.

### 4. Add messaging channels on demand

Channels need durable waits first. Pilot one adapter: verify signed requests and freshness, deduplicate external IDs,
bind workspace, sender and thread to an authorized user and session, and deliver through a retryable outbox. Use
single-use actor-bound actions or an authenticated Chat link. Never auto-approve when buttons are unavailable.

**Exit:** test duplicate deliveries, cross-thread isolation, forged actions and channel outages during approval.
Disable a binding without losing the underlying session.

## Worked example: expense review

A builder saves a draft requiring a receipt and amount, with an object result and a required review file. Studio
uploads the receipt into a new session. The published version still expects a reference number; only the draft
schema applies. A trusted region selects the policy prompt. A pinned read-only child searches the attached policy
base and returns a citation. The first answer lacks evidence, so the completion rule requests one correction.
The reviewer sees the corrected amount and approves a ticket write. If the worker restarts while waiting, the same
reviewer can decide once. Chat and Test show the same final `{"amount":42,"decision":"review"}`, citation and
missing-file warning if the file was not produced. A denial must never be presented as a filed ticket.

## Adjacent decisions and rollout

- Follow [knowledge and artifacts](knowledge-and-artifacts.md): expose authorized base selection, search preview,
  reindex status and citations before building full administration. [Knowledge ranking](../../packages/builder/src/knowledge-index.ts#L94)
  can combine lexical and vector results; it is not semantic conversation memory. Keep [skills](../../packages/agent/src/tool/skill.ts)
  as paged instructions and [files](../../packages/tools/src/files.ts) as scoped artifacts, not shell access.
- Keep MCP serving, native adapters, failover, cache control and production scores in [Mastra gaps](mastra-gaps.md).
  Require explicit exposure and collision-safe IDs rather than display names, switch providers only before output
  under data policy, record actual model and cost, and link sampled scores to pinned runs. Retries are not failover;
  [traces](../../apps/server/src/telemetry.ts) are not scores.
- Cron and webhook triggers start agents. For predetermined branch/join processes, integrate an external orchestrator
  through scoped run IDs and typed results; require a separate decision for durable workflow state or a canvas.
  Respect the [custom-code boundary](phase5-custom-code-decision.md) and [Studio direction](studio-consolidation.md).

Start changes in [contracts and routes](../../packages/contracts/src/api.ts), then agent ports, tools, builder storage
and access, then thin apps. Classify every route in [server policy](../../apps/server/src/auth/policy.ts), enforce
ownership in builder and update the [Chat allowlist](../../apps/chat/lib/api-access.ts). Keep credentials encrypted,
write-only and out of events; enforce [egress checks](../../packages/tools/src/egress.ts). Use optional fields with
legacy defaults, append-only migrations and readers before writers. Never rewrite old hashes or recovery pins.

Pilot per capability on drafts, then a release label. Compare refusal, warning, latency, spend and recovery outcomes
against the prior release. Roll back by stopping new admissions and restoring the label; drain or explicitly cancel
pinned runs and waits on compatible workers before removing support. Retain audit facts and additive columns.
For implementation, run scripted-model, real client/server, component and memory/PostgreSQL store suites, then
`bun run check` and `bun run test` at the root. These are proposed acceptance gates, not reported test results.
