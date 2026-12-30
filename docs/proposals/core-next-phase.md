# Core engine: next phase

Status: proposal, 2026-12-30, checked against `5dbf94b`. Nothing here is built.

**Recommendation: make context reliable first, then support long-running work, and split `builder.ts` alongside both.**
The engine already covers 11 of the 12 topics in Mastra's
[Expand your agent](https://mastra.ai/docs/agents/overview#expand-your-agent) table; voice is the exception and no use
case asks for it. The remaining weakness is not a missing feature. In a long run the agent loses facts it has already
fetched, and no feature built on top of that can be trusted.

This follows [Agent expansion](agent-expansion.md), whose tracked work is done, and does not repeat it.

## What is wrong today

| # | Problem | Evidence |
| --- | --- | --- |
| 1 | Compaction clears old tool results before the summary is written, so the summarizer never sees them. | [`compaction.ts`](../../packages/agent/src/compaction.ts) (`compact`) |
| 2 | Tool output over 16,000 characters is cut in the middle. The agent cannot read the rest. | `finish` in [`loop.ts`](../../packages/agent/src/loop.ts), `toolOutputMaxChars` in [settings](../../packages/contracts/src/settings.ts) |
| 3 | `read_file` returns the first 200 lines and has no offset. | [`files.ts`](../../packages/tools/src/files.ts) |
| 4 | A parent waits for a delegated child to finish. Read-only children may overlap each other, but the parent cannot continue. | `delegate` in [`engine.ts`](../../packages/agent/src/engine.ts) |
| 5 | Cron and webhook triggers have no session setting, so each run starts without earlier context. | [`trigger.ts`](../../packages/contracts/src/trigger.ts) |
| 6 | An unmet answer gets exactly one correction turn, and Studio has no editor for completion rules. | [Completion rules](../../README.md#completion-rules) |
| 7 | `builder.ts` has 9,721 lines, about 8,460 of them in the single function `create`. | [`builder.ts`](../../packages/builder/src/builder.ts) |

**Problem 1 was reproduced.** `Compaction.compact` was given 14 tool results, each holding one fact, with
`keepRecent: 8` and a stand-in model:

| Trigger | Summary calls | Facts shown to the summarizer | Facts left in context |
| --- | --- | --- | --- |
| 1,500 tokens | 0 (clearing alone was enough) | 0 of 14 | 4 of 14 |
| 300 tokens | 1 | 0 of 14 | 4 of 14 |

The compaction prompt asks for "Numbers, dates, currencies" to be copied exactly, but it receives
`[Tool result cleared]` in their place. A fact survives only if the agent repeated it in its own text. The existing
`compaction-eval.test.ts` states its facts in replies for this reason, so it does not catch the loss. When no context
window is recorded for the model, compaction starts at 24,000 tokens, which about six full-size tool results reach.

## Step 1: Reliable context

### 1.1 Page `read_file`

Add an optional character `offset`, and say where the page ends and how to continue, as the `skill` tool already does
for its files. A page must fit in `toolOutputMaxChars`, so it is never cut again. Without an offset, a file that fits
today reads the same.

Published releases follow the running build for native tools, so they keep compiling. A run in progress is stricter:
recovery compares the definition hash, so a run that was interrupted by the upgrade and uses `read_file` would be
refused. Test that case, and either accept the old definition during recovery or drain runs before upgrading.

### 1.2 Keep long results, and let the agent read them

- When a result is longer than `toolOutputMaxChars`, or compaction is about to clear it, the full text is kept under
  the run with an ID. The marker in the conversation names it: `[Cut: 48,200 characters. Read more with read_result]`.
- A built-in `read_result({ id, offset })` returns one page. The engine adds it only to runs that have a stored result.
- Results live behind the `Store` port, in memory and PostgreSQL, and join the store contract suite. They are deleted
  with their run. A size limit per result and per run applies; past it, the marker says the rest was not kept.

Rules that must hold:

- **Store only checked text.** Redacting guards and output projectors run on the whole result first, and what they
  removed is never stored.
- **Check every page.** Classifier, HTTP and schema guards see only the shortened text today. Each page passes
  the `tool.output` guards as a new tool result, or the store becomes a way around them.
- **Keep the trust label.** A page of an untrusted result is untrusted and taints the run.
- **Keep access checks.** Knowledge passages are not stored this way. The agent searches again, so a revoked source
  stays revoked.
- **Stay in the run and its session.** An ID from another session answers "not found".

### 1.3 Summarize before clearing

- If clearing alone is enough, clear only results the agent can read back (1.2), and name the ID in the marker.
- If a summary is needed, the summarizer gets the original results. When they do not fit its window, summarize in
  parts, oldest first, merging into the one rolling summary.
- Keep today's safeguards: the required sections, the rejected cut-off replies, and the call and result pairing.

### 1.4 Prepare summaries early, with a cheaper model

Mastra's observational memory writes notes in the background before the limit is reached, so the agent does not wait.
Take that idea without its second memory system:

- Add `compaction.model` to settings (unset: the agent's model). Its cost counts toward the run's budget.
- Start the summary at about 80% of the trigger, and apply it at a step boundary once the trigger is reached. Discard
  it if the messages it covers have changed.
- A provider other than the agent's receives the conversation, so an admin must choose it explicitly.

Build this only if 1.3 shows that waiting or cost is a real problem.

### Accepted when

- The test above keeps all 14 facts in context, in the summary or behind an ID the agent can read.
- A run resumed after a crash reads the same stored results and makes the same compaction choice.
- A secret in a long result appears in no stored result, page, event or export.
- The long-run evaluation below improves on its baseline without a higher median cost.

## Step 2: Long-running work

This depends on step 1: each part makes conversations longer.

### 2.1 A session goal and task list

A session gets a stored objective and an ordered task list (`open`, `doing`, `done`, `dropped`).

- One built-in tool, `update_tasks`, changes the list. It is opt-in per agent and has no effect outside the session.
- The current list is sent as a late message, not in the system prompt, so the provider's cache still works. It is
  mandatory content for context selection and is never summarized.
- Text goes through the same guards as other model text. Chat and Studio show the list from events.
- The person can edit or clear it. An agent's edit against an old revision is refused.

The goal is state, not a new loop. Mastra also lets a judge keep a run going, up to 50 evaluations by default. That is left out
until the task list shows it is needed, because an agent that continues itself is mainly a cost risk.

### 2.2 Background delegation

`task` gets a third mode, `background`. It returns the child's run ID at once, and the parent goes on.

- The child's checked answer arrives before the parent's next step, where queued messages are already taken.
- A parent cannot finish while a background child runs. It waits, then gets the result and one more step.
- First version: only agents whose tools all read, which `isReadAgent` already decides. No approvals can then be
  outstanding in a child nobody is watching.
- When the parent has a budget, a background child must have its own. Otherwise it would reserve everything left.
- Cancel, the four-child limit, the two-level depth limit and `maxDelegations` apply as now. Handoff is refused while a
  background child runs.
- A restart recovers parent and child together. This needs a new checkpoint format, so an older process leaves
  such a run alone.

### 2.3 Triggers that continue a session

```ts
session?: { mode: "new" } | { mode: "continue"; sessionID: string; whenBusy: "skip" | "queue" }
```

- Unset means `new`, so stored triggers do not change.
- The trigger's `runAs` user must own the session, checked on every firing through `admitRun`.
- The session's version pin applies. A trigger whose agent no longer matches is refused and reported.
- `queue` joins the running run as plain text, so a trigger with inputs can only use `skip`.
- Webhook data stays marked as untrusted. Agent keys still start only new runs.

### 2.4 More than one correction

Add `completion.maxCorrections`, from 1 to 3, default 1. Writes stay disabled in every correction turn, and the judge's
`maxCost` still covers all of its calls together. Stop early when the same evidence is missing twice in a row. Add the
Studio editor in the same change, because the rules can only be set through the API today.

### Accepted when

- The task list is identical after compaction and after a restart in the middle of a run.
- Killing the process while two background children run ends with each child counted once and no child started twice.
- Two trigger firings at once on one session never create two running runs.
- A run that never meets its rules stops at the limit, within budget, with no write repeated.

## Alongside: split `builder.ts`

Move one domain per change into its own module, following
[`knowledge-bases.ts`](../../packages/builder/src/knowledge-bases.ts) and the rules in
[`packages/builder/AGENTS.md`](../../packages/builder/AGENTS.md). Suggested order, from least to most entangled:

1. scores and sampling
2. triggers and integrations, before 2.3 changes them
3. agent tests
4. providers and settings
5. registry items
6. agents, compiling and releases, last because everything uses them

Each change only moves code: no behavior, contract or test expectation changes. A move and a feature never share a
change.

## Step 3: Decide how an agent combines many calls

Mastra's code mode lets the model write a program that calls several tools and returns one result. That saves steps
and does arithmetic correctly, but it needs somewhere safe to run code written by a model.

Keep the [no-custom-code decision](phase5-custom-code-decision.md). If the long-run evaluation shows many steps spent on
fixed sequences, build [composite tools](composite-tools.md): the sequence is reviewed data, and permissions and
approvals work as they do now. Reopen code execution only when a named use case needs logic a composite cannot express.

## How we will know it works

Before changing anything, build one long task and record its baseline: **reconcile 50 invoices against a ledger**, with
a known correct answer and several planted mismatches.

- **In CI:** a scripted model, checking that every fact stays reachable. Deterministic and free.
- **By hand:** a real model, several trials, with a cost limit, through a script like `eval:retrieval`. It needs a
  provider key and is never part of `bun run test`.

Record correct matches, wrong or invented figures, steps, tokens, cached share, cost and time. Compare every part of
steps 1 and 2 with the baseline, and drop a part that does not help.

## Order

| Order | Work | Needs |
| --- | --- | --- |
| 1 | Long-run task and baseline | – |
| 2 | 1.1 `read_file` paging | – |
| 3 | 1.2 stored results and `read_result` | – |
| 4 | 1.3 summarize before clearing | 1.2 |
| 5 | 2.1 goal and task list | 1.3 |
| 6 | 2.3 triggers that continue a session | 1.3, triggers split out |
| 7 | 2.2 background delegation | 1.3 |
| 8 | 2.4 more corrections and the Studio editor | – |
| Only if measured | 1.4 early summaries; step 3 composite tools | baseline comparison |

## Not proposed

- **Voice:** no use case.
- **A visual workflow builder:** already declined in [Mastra gaps](mastra-gaps.md#not-recommended).
- **General message hooks or plugins:** they would put code in agents. Declared [transforms](../../README.md#transforms)
  cover the known needs.
- **A copy of observational memory:** 1.2 to 1.4 take its useful parts, exact recall and early summaries.

## Decisions needed

| Question | Proposed answer |
| --- | --- |
| How long are stored results kept? | As long as their run, with a size limit per run. |
| Is `read_result` opt-in per agent? | No. It shows an agent only what its own run was already given. |
| Does the task list belong to a session or a run? | A session, so a follow-up message continues the work. |
| Where is this tracked? | One place. `AGENTS.md` requires `bd`, but current work is in Linear. |

## Sources

Mastra pages were read on 2026-12-30 from its npm package `@mastra/mcp-docs-server` 1.4.3, because the site was not
reachable: agents overview, code mode, processors, subagents, background tasks, durable agents, goals, schedules,
signals, observational memory and context engineering. No Mastra code was run.
