# @xone/agent

A generic agent engine: agent definitions, the loop, and the ports it needs (model, tools, permission, store) with
adapters. It knows nothing about expenses, files or currencies. Stored agents live in `@xone/builder`, which compiles
them with `AgentSpec.compile`; shared tools live in `@xone/tools`.

## Rules

- Imports `@xone/contracts` only. Never import `@xone/builder` or anything from `apps/`.
- Each SDK is imported by one adapter only: `model/openai.ts` (`openai`), `model/anthropic.ts`
  (`@anthropic-ai/sdk`), `tool/mcp.ts` (`@modelcontextprotocol/sdk`). `model.ts` owns provider-neutral message types;
  adapters convert at the edge.
- A subagent's rules are never looser than its parent's (`PermissionPolicy.strictest`). Depth is capped (`maxDepth`),
  concurrency per run too (`maxParallelChildren`), and a child shares its parent's budget (`delegation.ts`).
- A `background` child is only an agent whose tools all read, with its own limit wherever the parent has one. The
  checkpoint's `background` list holds the children whose answer is not in the conversation; an answer leaves it in the
  same checkpoint that adds it, as a user message marked `from: "background"` and as untrusted data. The loop publishes
  no answer while the list is not empty. A run that stops for another reason cancels them before it is closed. What
  their reservations hold counts against the parent's budget, and a handoff is refused.
- A refused `task` call must be refused before the child run is stored: a stored handoff child owns the session.
- MCP tool descriptions and outputs come from third parties. Never copy them into prompts or rules.
- Do not read `process.env` here. The caller passes keys, URLs and paths in.
- One model call per step. Every tool call in a reply is answered, matched by ID, before the next step, even when the
  run is cancelled mid-batch. Order inside a tool call: parse, then permission, then execute. Parse and permission
  run in call order; approved `readOnly` tools may run in parallel; results are pushed in call order.
- A run only appends to what it has sent: a changed prefix loses the provider's cache and Claude thinking. A notice
  is a later `system` message kept in the conversation. Deferred tools are all listed in a fixed order, marked
  `deferred`; `ToolMessage.loadedTools` says which are loaded. Claude models listed in `model/capabilities.ts` get
  `defer_loading` and `tool_reference` blocks, and take the notice as a system message. Every other adapter offers
  `Model.visibleTools` (loaded ones at the end, which changes the list once per load) and the notice as a marked user
  turn (the Responses API takes it as a system item). A loaded tool whose result compaction summarized or context
  selection left out is searched for again. Claude gets no strict mode on a deferred tool. A follow-up run of a
  session starts without the earlier notices, so Claude thinking from after the first one is left out.
- A session's task list is derived from the conversation and the store, not from the checkpoint: the latest task list
  notice says which revision the model was shown. `update_tasks` saves only against that revision, under the run's
  owner, and the loop appends the stored list as a new notice whenever the revisions differ, which also restores it
  after compaction. It is offered only to an agent with `taskList` in a session, asks no permission (a `deny` rule still
  applies), and its text passes the `output` guards (`input` for a person's) and known secrets before it is stored or
  sent. A person's edit goes through `Engine.editTaskList`, which screens it the same way before it is stored; it
  records no event, and the next step or run shows the model the new revision.
- With a context window (`Behavior.context`), `context-select.ts` chooses each request from the whole conversation and
  `context.selected` records it. Selection is a pure function of the messages and what the checkpoint keeps in
  `context`, so a resumed run chooses alike. It trims the request only, never `state.messages`, and never sends a tool
  call without its result. The record holds references and sizes, never content; a new source of content in a request
  must be accounted there.
- Without a `compaction.triggerTokens` setting the trigger follows the context window (`Compaction.triggerFor`). A
  summary without the `Prompts.SUMMARY_SECTIONS` headings never replaces history.
- With `compaction.model`, a summary is prepared once the prompt reaches about 80% of the trigger, applied at the next
  step boundary, and discarded if the messages it covers have changed. That call's cost counts toward the run's budget.
  The model is an admin choice: a provider other than the agent's is used only when settings name it, never as a silent
  fallback. Unset, summaries stay on the agent's model and are written at the trigger.
- Compaction first replaces only old results that can be read back, naming the ID; one with no ID (`keepResult: false`,
  citations, the run's limit, shorter than its marker) stays word for word. A summary is made from the results, cleared
  ones restored from the store through the `tool.output` guards, so it may hold what knowledge passages said, as a
  reply can. What passes the window is summarized in parts, oldest first. The loop checkpoints what compaction chose.
- A result longer than `toolOutputMaxChars`, or one compaction is about to clear, is stored (`Store.saveResult`,
  `RESULT_CHARS` and `RUN_RESULT_CHARS`) and read back with `read_result` (`tool/result.ts`), which is added to a run
  only once something is stored and asks no permission. Only the whole text after projectors and redacting `tool.output`
  guards is stored, with known secrets removed; each page passes every `tool.output` guard again and keeps the stored
  trust label. A tool with `keepResult: false` (knowledge) or a result with citations is never stored. A run reads its
  own results and its session's, no others; a branch's copied markers answer "not found". Redacting guards must be
  `perValue`, or the long result they alone could redact is not kept.
- `repeatLimit` identical tool-call steps in a row get one nudge; twice that ends the run as `looped`.
- An approval covers one call: its request ID is held in memory with the run, call, operation, target, arguments and
  attempt. An edit that changes the parsed arguments grants nothing; the edited call passes every check again and gets
  a new request. Authority and the named connection are checked again right before a call is sent. Events and pending
  requests carry screened arguments, never the originals.
- Every ask is a durable wait (`wait.ts`): stored with the checkpoint under the run's lease before it is announced,
  then ended only by `Store.decideWait`, which moves it once against the run's state and expiry. A gate's own reply,
  timeout or cancel is a proposal; act on the stored decision. On resume the loop passes a call its stored waits
  (`prior`) and runs every check again; a new gate takes `Wait.Binding` the same way. `Engine.close` detaches without
  deciding, so the next process continues them. An HTTP reply goes through `Engine.answer`, never a gate.
- A call that writes (any tool effect but `read`; not `task`, whose child records its own) has a `Run.Write` record:
  `requested`, `authorized`, then `dispatched` before any I/O, then `succeeded`, `failed` or `unknown`. Only the run's
  current owner moves it, each move is a compare-and-swap, and `dispatchWrite` is the only permission to send. The
  record's ID is the idempotency key. Never send a `dispatched` write again: recovery makes it `unknown`, asks the
  tool's `lookup`, and records what it finds beside the original state, as a person's review does.
- While an `unsafe` write is unresolved, an identical call in the same scope (the session, else the delegation tree) is
  not sent, and a different call of that tool asks a person even where the rules allow it.
- A tool says a failure leaves the outcome open with `Tool.Error(message, { unknown: true })`; a plain `Tool.Error`
  means nothing took effect. Any other throw and a timeout are unknown.
- Content guards run at `input` before the task reaches the model, at `tool.input` after parsing and before
  permission, at `memory.write` before a memory save, at `tool.output` before a tool result reaches the model,
  and at `output` before a final answer is recorded. `block` stops the guarded operation (and ends the run at
  `input`/`output`); `trip` always ends the run as `blocked`. Each non-allow verdict publishes `guardrail.tripped`.
- Transforms (`transform.ts`, `AgentSpec.transforms`) are a closed set of normalizers, context trimmers and result
  projectors, never code. At each stage the guards run first, then the transforms in `order`, and every changed value
  passes the guards again before it is used; `tool.input` transforms also run before permission, so what is approved is
  what is sent, and a call the rules deny as written stays denied. A refusal by policy always stops; a transform's own
  failure (unreadable, over `maxChars`, breaks the output schema) stops unless `onFailure: "skip"`, which keeps the
  checked value it was given. Trimmers change what context selection chooses from, never `state.messages`. A run with
  output projectors records no text written while its result is owed. Each evaluation is a `transform.evaluated` event
  with no content.
- Leading deterministic redacting `output` guards stream with hold-back, so a split match is never published;
  classifier and other full-answer guards see the complete final answer, and list order is preserved. Memory saves
  always run the built-in secrets and PII redaction defaults after configured `memory.write` guards, including an
  optional classifier; a blocked write is returned to the model as a tool failure.
- Nothing a model or tool wrote is stored, published or sent back to the model unscreened (`screen.ts`). Keep the
  original only in memory, to run the call. A new place that records model text goes through `Screen` too.
- A structured result has one path: schema, `output` guards, known secrets, schema again. A redaction that breaks the
  schema fails the run. Only the checked value is recorded; a failed or blocked attempt is stored as
  `{"withheld":true}`, and its error message is built from the schema, never from the submitted input.
- Tool calls are recorded as the `tool.input` guards left them, which is also what runs and what a person approves.
  Known secrets are hidden in records only: execution receives the real value.
- Text beside tool calls passes the `output` guards too, except `answerOnly` ones (`schema`). While a run owes a
  structured result, its text is held back until checked. Failed tool output is redacted before it is shortened.
- Retrying the same target (`RetryModel`) is not switching providers (`FallbackModel`). An adapter calls
  `Model.Request.onOutput` as soon as a streamed reply begins, tool requests and reasoning included; after that no
  other model is asked. A switch without `Model.Request.switching` (title, judge) never happens for an approved chain.
- A reply that reaches the output limit is never a finished one (`cutOff` in `loop.ts`): none of its tool calls is
  kept or run, it is continued at most `MAX_CONTINUATIONS` times, and then recorded with stop reason `output_limit`.
  Its parts pass the `output` guards one by one and again joined; `answerOnly` guards judge only the joined answer.
  Every other model call (compaction summary, title, judges, classifier guardrail, memory extraction) checks for
  `length` too and treats such a reply as no reply; a new call does the same.
- A model refusal ends the run `failed` with stop reason `refusal`; adapters set `Model.Response.refusal`.
- Tool failures never throw to the loop. `Tool.Error` messages go to the model; any other throw is reported as
  unexpected.
- A trusted tool can supply a presentation and text fallback. The loop attaches it only when a single usable result
  remains and the model selects it with the exact control reply; history and events record the fallback, not the control reply.
- A registry may set `presentAnswer` on an agent. When no tool presentation remains, the loop asks it to turn the
  finished reply into a presentation and Markdown fallback. An invalid result keeps the model text.
- Permission: register the pending request before publishing `permission.asked`, because a listener may reply
  synchronously inside `publish`.
- Cancel must release pending permissions (`permission.release(runID)`), or the loop waits on a reply that never
  comes. Release also drops that run's `always` grants.
- A timed-out `ask` counts as rejected and publishes `permission.replied` with `timedOut: true`.
- The store is asynchronous, and order comes from the engine: everything that appends to a run, or starts following it,
  goes through that run's `Queue`. Never append or notify outside it. Work inside it must not wait for the same queue.
- `publish`, `checkpoint` and `permission.ask` are awaited. State read before an `await` may be stale after it: take what
  a child inherits before storing it, check the abort signal after reading rules, and let the store settle races
  (`adopt`, `continueSession` and `finish` are compare-and-swap).
- Events are stored first, then pushed. Never push an event that was not stored.
- New store adapters must pass the contract suite in `test/store.test.ts`.

## Modules

| Module                  | Owns                                                                                                                                                                                                                                                                                                                        |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `host.ts`               | `Host.create(config, registry, { store, settings(agent), model? })`: engine wired to each agent's selected Studio provider model (with retries), store and policy; active runs keep their start snapshot.                                                                                                                   |
| `config.ts`             | `Config.load({ env?, directory? })`: bootstrap environment (port, database URL, S3, working directory) into `Config.Resolved`; model providers are managed through the API.                                                                                                                                                 |
| `agent.ts`              | `Agent.define` (prompt, tool instances, rules, limits, `budget`, `subagents` by ID) and `Agent.registry` (by ID).                                                                                                                                                                                                           |
| `agent-spec.ts`         | `AgentSpec.compile`: a stored definition to an `Agent.Info`, or field errors, resolving toolbox and MCP tool refs.                                                                                                                                                                                                          |
| `tool/task.ts`          | `TaskTool.create`: the `task` tool through which an agent delegates to its `subagents` (child runs).                                                                                                                                                                                                                        |
| `delegation.ts`         | `Delegation`: result-contract compatibility for a handoff, and the pool sharing places and budget among children.                                                                                                                                                                                                           |
| `tool/mcp.ts`           | `McpTools.connect`: MCP server tools as non-strict `Tool.Info` named `<server>_<tool>`; resources of a result become bounded text or files, links read only over `resources/read`.                                                                                                                                          |
| `tool/tasks.ts`         | `TasksTool`: the `update_tasks` tool of an agent with a task list; the loop screens and saves its list.                                                                                                                                                                                                                     |
| `tool/skill.ts`         | `SkillTool`: the `skill` tool that loads a skill's instructions and pages through its attached files' text.                                                                                                                                                                                                                 |
| `model.ts`              | The `Model.Info` port: one call per step, `generate` or optional `stream(request, onDelta)`. Provider-neutral message types, `Model.Error`.                                                                                                                                                                                 |
| `model/capabilities.ts` | `ModelCapabilities`: per-model record from Studio, exact Claude IDs and safe defaults. No name guessing.                                                                                                                                                                                                                    |
| `model/openai.ts`       | Adapter for any OpenAI-compatible provider. Maps SDK errors to `Model.Error`.                                                                                                                                                                                                                                               |
| `model/retry.ts`        | `RetryModel.wrap`: retries rate-limit, network and 5xx errors with jittered backoff, honors `Retry-After`, reports through `onRetry`.                                                                                                                                                                                       |
| `model/fallback.ts`     | `FallbackModel.wrap`: tries the next model, or makes the one approved switch; never after a provider began to reply.                                                                                                                                                                                                        |
| `switch-gate.ts`        | `SwitchGate.bind`: a run's say over switching (run has output, unknown write, resumed, delegated, spend left), then the host's `approveSwitch`.                                                                                                                                                                             |
| `model/scripted.ts`     | Answers from a fixed script and records requests. For tests.                                                                                                                                                                                                                                                                |
| `tool.ts`               | `Tool.define`, `Tool.registry` (`lookup`, `prepare`, `execute`, `definitions`), definition hashing, `Tool.Error`, `Tool.truncate`.                                                                                                                                                                                          |
| `tool/parameters.ts`    | `Parameters.strict`: the strict JSON Schema the model sees, made from a tool's Zod `input`. Throws when strict mode cannot express it.                                                                                                                                                                                      |
| `wait.ts`               | Durable waits: `open`/`settle`/`wake`, the gate for `review` and `external` waits, and `Superseded`.                                                                                                                                                                                                                        |
| `permission.ts`         | The gate: `ask`, `reply`, `list`, `release`. Pending requests, `always` per run and resource, timeout, saved approvals.                                                                                                                                                                                                     |
| `permission/policy.ts`  | Pure rule evaluation: tool key beats `*`, last matching pattern wins, no match asks, strictest resource wins.                                                                                                                                                                                                               |
| `store.ts`              | The `Store` port, `Store.memory()`, helpers `initial` and `finished`.                                                                                                                                                                                                                                                       |
| `store/postgres.ts`     | `Bun.SQL` adapter. Text from models and tools is `JSON`, not `JSONB`, which refuses NUL characters.                                                                                                                                                                                                                         |
| `store/migrations.ts`   | `Migrations.applyAll(sql, plans)`: applies pending PostgreSQL schema steps for all supplied store scopes in one transaction.                                                                                                                                                                                                |
| `title.ts`              | `Title.generate(model, task)`: one model call that names a session from its first task. `Title.clean` trims the reply.                                                                                                                                                                                                      |
| `queue.ts`              | `Queue.create`: one task at a time per key. Keeps a run's events in order.                                                                                                                                                                                                                                                  |
| `guard.ts`              | `Guard.evaluate`: content-guard stages (`input`, `tool.input`, `tool.output`, `output`, `memory.write`) in order; redaction chains, `block`/`trip` stop, errors follow `onError`; optional output streaming adapter.                                                                                                        |
| `guardrail.ts`          | `Guardrail.compile`: deterministic pattern, PII (Luhn cards, IBAN, national IDs), secret-format/known-value, JSON Schema, classifier (Model port, Studio provider, rubric) and HTTP-endpoint guardrails compiled to `Guard.Guard`; failures follow `onError`; streamed hold-back redaction and default memory-write guards. |
| `loop.ts`               | `Loop.execute`: the step loop. Returns a `Store.Outcome`. `tool.finished` carries audit pin/resources/approval, including parse failures and cancellations via registry lookup.                                                                                                                                             |
| `engine.ts`             | `Engine.create`: `start` (returns at once), `run` (start and wait), `subscribe(runID, after, fn)`, `subscribeAll`, `cancel`, `isActive`, `recover`.                                                                                                                                                                         |
| `completion.ts`         | `Completion`: compiled completion rules, the required-evidence check, the judge port, feedback and warning texts.                                                                                                                                                                                                           |
| `compaction.ts`         | Summarizes older steps once the estimated prompt passes `triggerTokens` (measured usage plus chars/4). One rolling summary. With `compaction.model`, prepares that summary from about 80% of the trigger.                                                                                                                   |
| `context-select.ts`     | `ContextSelect.select`: what of a conversation fits one request, with a reason and size per candidate.                                                                                                                                                                                                                      |
| `prompts.ts`            | Default system prompt, the title prompt and the compaction prompt.                                                                                                                                                                                                                                                          |
| `transform.ts`          | `Transform`: applies an agent's declared transforms of one stage (`run`) or to a request's earlier steps (`trim`), with the policy check the caller passes.                                                                                                                                                                 |
| `screen.ts`             | `Screen`: what of model and tool content may be recorded or shown, over the run's guards and known secrets.                                                                                                                                                                                                                 |
| `redact.ts`             | `Redact.text/value/body/ephemeral`: the shared known-secret redactor for text, nested values, JSON bodies and live streamed deltas with split-secret hold-back.                                                                                                                                                             |

## Run lifecycle in the engine

- `start` stores the run with the engine's `owner` ID (a `proc_` ID unless given) and resolves to its `Run.Info`. The loop
  continues in the process. `start` takes the owner's lease first; `heartbeat()` renews it.
- A run's agent is resolved once. `StartInput.files` makes `begin` check the input against that agent before anything
  is stored, and `Run.Info.snapshot` records it in the same write. Never look a selector up again for an accepted run:
  delegate to `Agent.Info.children`, and recover from the snapshot and pins. Draft runs are not resumed.
- An outcome the store could not take is kept, the run stays live, and the next `recover` records it.
- A run is accepted (stored, no events), running, waiting or terminal. Waiting is not stored: `Event.phase` folds it
  from the ask and reply events. A terminal run has a `status` and a `stopReason` (which limit or event), both written
  once by `Store.finish` before `run.finished` is pushed; an adopted run refuses `append`
  afterwards, so the process it was taken from adds nothing. Neither says anything about the business result in `output`.
- Cancel: once `cancel` returned true the run ends `aborted`/`cancelled`, whatever the loop decided, until `close`
  starts; after that `cancel` returns false. A model call in flight gets the signal and its reply is discarded from the
  outcome. A tool call in flight gets the signal and its real result is recorded. Calls not yet started, or waiting for
  approval, get `notRun: "cancelled"`. A retried `unsafe` call may have run before, so it is never marked `notRun`.
- Limits: tokens and cost are checked after a reply that asks for tools, before they run; quotas also before each
  model call; steps and the loop guard after a step's tools ran. A final answer is never stopped by a budget.
- A message for a session with a running run joins it only as plain text; otherwise `QueuedInputError`.
- A queued message is stored, also for a run of this process, and leaves the store only with a checkpoint that lists it
  in `taken`. A run reads once more (`last`) before completing, which refuses later messages; what a run leaves unread
  passes to the session's next run.
- `whenBusy: "refuse"` throws `BusyError` instead of joining; a lost race to continue a session is one too. A
  message with a `request` identity always goes through the store inbox, which binds both in one write.
- `subscribe` replays stored events after `after`, then follows live ones until `run.finished`, whichever process runs
  it.
- Processes on one store: only the owner acts on a run. `cancelAnywhere` and `sendAnywhere` store a request
  (`requestCancel`, `sendMessage`) that the owner reads; `finish` records an accepted cancel as `aborted` whatever the
  outcome says. A store signal (`watch`) is only a hint and may be lost, so every fact a signal carries is also read on
  a timer (`followPollMs`) or before the next step. Live-only events passed on (`relay`) are lossy.
- `recover({ resume })` renews the lease, then finds runs still `running` whose owner's lease is older than
  `leaseMs`. With `resume`, a run that has a checkpoint is adopted and continued; `maxSteps` counts its earlier steps.
  Runs without a checkpoint, subagent runs whose parent no longer waits for them and runs already resumed
  `maxResumes` times close as `interrupted`. Apps call it at startup and then periodically: a process that just died
  still holds its lease. `cancelOrphan` ends such a run as `aborted` without continuing it.
- Recovery: a subagent run is only taken together with a parent that is here; while the parent runs elsewhere it is
  that process's. Everything is read, and `authorize` asked, before `adopt`, so a failure leaves an orphan
  (`incompatible` in the result); what a resume continues from is read again after it. A run closed without resuming
  closes its running children first and records the usage of its checkpoint plus theirs.
- Every append and checkpoint of the engine names its `owner`, which the store refuses with `Wait.Superseded` once
  another process has the run. A child is live but idle until its parent has stored `subagent.started`.
- Raise `Loop.CHECKPOINT_FORMAT` when an older process could not continue a new checkpoint correctly.
- The loop checkpoints after the model's reply, after each tool result and after each step, and with every wait. On
  resume it publishes `run.resumed` and a `tool.finished` for each call that had no result yet: from its write record
  when it was sent, by continuing it when it has stored waits, else `INTERRUPTED`. A result that reaches the run this
  way (a child's answer, a service's reconciled answer, a stored tool error) passes `tool.output` guards and projectors
  like any other; only the loop's own fixed messages do not. A process that finds it no longer holds a run throws `Loop.Superseded` and records nothing more.
- Completion rules (`completion.ts`, `Loop.Options.completion`): after a candidate answer is valid, required evidence
  then the judge. Up to `maxCorrections` feedback turns (default one), during which `admit` refuses every call that is
  not `read`, child runs included; no further turn when the same evidence is missing twice in a row.
  Text is held until decided, a judge call is checkpointed as sent before it is made, and verdict and granted turn are
  each stored in one checkpoint. Only checkpoints of runs with rules carry format 2, and 4 once a second turn is given.
- Sessions: `createSession`, then `start({ task, sessionID })` continues from the previous run's messages. One run
  per session at a time. The first task sets the title to its first 80 characters; with `titles: true` (the host turns it
  on for the real model only) one extra model call then replaces it, through `renameSession`, a compare-and-swap on the
  fallback title. A failed call leaves the fallback.
- A session that took untrusted input, in a task or a queued message, stays tainted: `SessionRecord.tainted` is set
  with the write that stores the input, later runs and branches start tainted, and the engine never shows it to callers.
- `always` covers the rest of the run only for the resources the request named (a later call needs every resource it
  touches approved); a call with no resources is covered by any `always` for its tool.
- Saved approvals: `always` with `remember` stores an allow rule per agent and resource. A saved rule only lifts
  `ask` to `allow`; it never overrides `deny`.
- Ephemeral events (`text.delta`) go to listeners only. They are never stored and have no `seq`.

## Tests

`test/`: `engine`, `loop`, `session`, `subagent`, `model`, `stream`, `retry`, `permission`, `store`, `config`, `mcp`.
`test/lib/project.ts` has `tmpProject()`. `test/lib/tools.ts` has two small tools and `equip`, which gives test agents
tools by name. Use the scripted model and `Store.memory()`. Do not mock the engine.
