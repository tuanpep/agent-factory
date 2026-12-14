# @xone/agent

A generic agent engine: agent definitions, the loop, and the ports it needs (model, tools, permission, store) with
adapters. It knows nothing about expenses, files or currencies. Stored agents live in `@xone/builder`, which compiles
them with `AgentSpec.compile`; shared tools live in `@xone/tools`.

## Rules

- Imports `@xone/contracts` only. Never import `@xone/builder` or anything from `apps/`.
- Each SDK is imported by one adapter only: `model/openai.ts` (`openai`), `tool/mcp.ts`
  (`@modelcontextprotocol/sdk`). `model.ts` owns provider-neutral message types; adapters convert at the edge.
- A subagent's rules are never looser than its parent's (`PermissionPolicy.strictest`). Depth is capped (`maxDepth`).
- MCP tool descriptions and outputs come from third parties. Never copy them into prompts or rules.
- Do not read `process.env` here. The caller passes keys, URLs and paths in.
- One model call per step. Every tool call in a reply is answered, matched by ID, before the next step, even when the
  run is cancelled mid-batch. Order inside a tool call: parse, then permission, then execute. Parse and permission
  run in call order; approved `readOnly` tools may run in parallel; results are pushed in call order.
- `repeatLimit` identical tool-call steps in a row get one nudge; twice that ends the run as `looped`.
- Tool failures never throw to the loop. `Tool.Error` messages go to the model; any other throw is reported as
  unexpected.
- Permission: register the pending request before publishing `permission.asked`, because a listener may reply
  synchronously inside `publish`.
- Cancel must release pending permissions (`permission.release(runID)`), or the loop waits on a reply that never
  comes. Release also drops that run's `always` grants.
- A timed-out `ask` counts as rejected and publishes `permission.replied` with `timedOut: true`.
- The store is synchronous on purpose. Append and notify happen in one tick, so replay followed by subscribe cannot
  miss or repeat an event. Keep it synchronous in every adapter.
- Events are stored first, then pushed. Never push an event that was not stored.
- New store adapters must pass the contract suite in `test/store.test.ts`.

## Modules

| Module                 | Owns                                                                                                                                                |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `host.ts`              | `Host.create(config, registry, overrides)`: the engine wired to the config's model (with retries), the SQLite store and the policy.                 |
| `config.ts`            | `Config.load({ env, directory? })`: `xone.json` (walking up, or `$XONE_CONFIG`) plus the env the app passes, into `Config.Resolved`.                |
| `agent.ts`             | `Agent.define` (prompt, tool instances, rules, limits, `budget`, `subagents` by ID) and `Agent.registry` (by ID).                                   |
| `agent-spec.ts`        | `AgentSpec.compile`: a stored definition to an `Agent.Info`, or field errors. `pack.ts`: tool packs with option schemas.                            |
| `tool/task.ts`         | `TaskTool.create`: the `task` tool through which an agent delegates to its `subagents` (child runs).                                                |
| `tool/mcp.ts`          | `McpTools.connect`, `connectAll`: MCP server tools as non-strict `Tool.Info` named `<server>_<tool>`.                                               |
| `model.ts`             | The `Model.Info` port: one call per step, `generate` or optional `stream(request, onDelta)`. Provider-neutral message types, `Model.Error`.         |
| `model/openai.ts`      | Adapter for any OpenAI-compatible provider. Maps SDK errors to `Model.Error`.                                                                       |
| `model/retry.ts`       | `RetryModel.wrap`: retries rate-limit, network and 5xx errors with jittered backoff, honors `Retry-After`, reports through `onRetry`.               |
| `model/scripted.ts`    | Answers from a fixed script and records requests. For tests.                                                                                        |
| `tool.ts`              | `Tool.define`, `Tool.registry` (`prepare`, `execute`, `definitions`), `Tool.Error`, `Tool.truncate`.                                                |
| `permission.ts`        | The gate: `ask`, `reply`, `list`, `release`. Pending requests, `always` per run, timeout, saved approvals.                                          |
| `permission/policy.ts` | Pure rule evaluation: tool key beats `*`, last matching pattern wins, no match asks, strictest resource wins.                                       |
| `store.ts`             | The `Store` port, `Store.memory()`, helpers `initial` and `finished`.                                                                               |
| `store/sqlite.ts`      | `bun:sqlite` adapter, WAL mode, safe to share between processes. No migrations: delete `.xone/xone.db` after a schema change.                       |
| `loop.ts`              | `Loop.execute`: the step loop. Returns a `Store.Outcome`.                                                                                           |
| `engine.ts`            | `Engine.create`: `start` (returns at once), `run` (start and wait), `subscribe(runID, after, fn)`, `subscribeAll`, `cancel`, `isActive`, `recover`. |
| `compaction.ts`        | Summarizes older steps once the estimated prompt passes `triggerTokens` (measured usage plus chars/4). One rolling summary.                         |
| `prompts.ts`           | Default system prompt and the compaction prompt.                                                                                                    |

## Run lifecycle in the engine

- `start` creates the run with the engine's `owner` ID (a `proc_` ID unless given) and returns `Run.Info` at once.
  The loop continues in the process. `Engine.create` takes the owner's lease in the store; `heartbeat()` renews it.
- `subscribe` replays stored events after `after`, then follows live ones until `run.finished`.
- `recover({ resume })` renews the lease, then finds runs still `running` whose owner's lease is older than
  `leaseMs`. With `resume`, a run that has a checkpoint is adopted and continued; `maxSteps` counts its earlier steps.
  Subagent runs, runs without a checkpoint and runs already resumed `maxResumes` times close as `interrupted`. Apps
  call it at startup and then periodically: a process that just died still holds its lease.
- The loop checkpoints after the model's reply, after each tool result and after each step. On resume it publishes
  `run.resumed` and a `tool.finished` with `INTERRUPTED` for each call that had no result yet.
- Sessions: `createSession`, then `start({ task, sessionID })` continues from the previous run's messages. One run
  per session at a time.
- Saved approvals: `always` with `remember` stores an allow rule per agent and resource. A saved rule only lifts
  `ask` to `allow`; it never overrides `deny`.
- Ephemeral events (`text.delta`) go to listeners only. They are never stored and have no `seq`.

## Tests

`test/`: `engine`, `loop`, `session`, `subagent`, `model`, `stream`, `retry`, `permission`, `store`, `config`, `mcp`.
`test/lib/project.ts` has `tmpProject()`. `test/lib/tools.ts` has two small tools and `equip`, which gives test agents
tools by name. Use the scripted model and `Store.memory()`. Do not mock the engine.
