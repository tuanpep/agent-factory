# @xone/agent

A generic agent engine: agent definitions, the loop, and the ports it needs (model, tools, permission, store, hooks)
with adapters. It knows nothing about expenses, files or currencies. A new agent is an `Agent.define(...)`, not new
wiring. Product code lives in `@xone/assistant`; shared tools in `@xone/tools`; the eval runner in `@xone/evals`.

## Rules

- Imports `@xone/contracts` only. Never import `@xone/assistant` or anything from `apps/`.
- Each SDK is imported by one adapter only: `model/openai.ts` (`openai`), `model/anthropic.ts`
  (`@anthropic-ai/sdk`), `tool/mcp.ts` (`@modelcontextprotocol/sdk`). `model.ts` owns provider-neutral message types;
  adapters convert at the edge.
- Hooks fail closed: a hook that throws fails the run. Hooks never weaken permission: `beforeTool` runs before the
  permission check and can only deny or rewrite (the rewrite is checked again).
- A subagent's rules are never looser than its parent's (`PermissionPolicy.strictest`). Depth is capped (`maxDepth`).
- MCP tool descriptions and outputs come from third parties. Never copy them into prompts or rules.
- No prices are hard-coded. `pricing` comes from config.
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

| Module                 | Owns                                                                                                                                                                                                                                    |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `host.ts`              | `Host.create(config, product, overrides)` and `Host.load` (adds agent files, instructions, skills): wire a `Host.Product` (agents, tools) to the engine, model, store and policy. `Host.Info` is what apps serve. `Host.model(config)`. |
| `config.ts`            | `Config.load({ env, directory? })`: `xone.json` (walking up, or `$XONE_CONFIG`) plus the env the app passes, into `Config.Resolved`.                                                                                                    |
| `agent.ts`             | `Agent.define` (prompt, tools, rules, model, limits, `output`, `budget`, `hooks`, `subagents`) and `Agent.registry`.                                                                                                                    |
| `hooks.ts`             | `Hooks.Info`: `beforeModel`, `afterModel`, `beforeTool` (deny or rewrite), `afterTool` (replace), `onStop` (continue). Helpers the loop runs.                                                                                           |
| `pricing.ts`           | `Pricing.cost(usage, price)` for budgets and reporting. Prices come from config.                                                                                                                                                        |
| `model/anthropic.ts`   | Adapter for the Anthropic Messages API. Merges tool results into one user message, maps errors to `Model.Error`.                                                                                                                        |
| `tool/task.ts`         | `TaskTool.create`: the `task` tool through which an agent delegates to its `subagents` (child runs).                                                                                                                                    |
| `tool/mcp.ts`          | `McpTools.connect`, `connectAll`, `lazy`: MCP server tools as non-strict `Tool.Info` named `<server>_<tool>`.                                                                                                                           |
| `agent/files.ts`       | `AgentFiles.load(dir)`: agents as markdown files (frontmatter + prompt body). Output schemas, hooks, budgets stay in code.                                                                                                              |
| `frontmatter.ts`       | The tiny, strict header parser shared by agent files and skills. Errors name file and line.                                                                                                                                             |
| `instructions.ts`      | `Instructions.load({ directory, files })`: only the listed files, no upward search (no surprise prompt text).                                                                                                                           |
| `skill.ts`             | `Skill.load`, `Skill.catalog` (short list for the prompt), `Skill.tool` (`read_skill`).                                                                                                                                                 |
| `hooks/plan.ts`        | `PlanMode.create`: write tools are denied until `submit_plan` is approved through the normal `ask` flow.                                                                                                                                |
| `hooks/trace.ts`       | `Trace.hooks({ write })`: model and tool spans; `Trace.jsonl(path)` writer. No OpenTelemetry dependency.                                                                                                                                |
| `tool/code.ts`         | `CodeMode.create`: one `run_code` tool over a `node:vm` sandbox. Inner calls skip the permission gate, so only read-only tools are exposed by default.                                                                                  |
| `model.ts`             | The `Model.Info` port: one call per step, `generate` or optional `stream(request, onDelta)`. Provider-neutral message types, `Model.Error`.                                                                                             |
| `model/openai.ts`      | Adapter for any OpenAI-compatible provider. Maps SDK errors to `Model.Error`.                                                                                                                                                           |
| `model/retry.ts`       | `RetryModel.wrap`: retries rate-limit, network and 5xx errors with jittered backoff, honors `Retry-After`, reports through `onRetry`.                                                                                                   |
| `model/scripted.ts`    | Answers from a fixed script and records requests. For tests.                                                                                                                                                                            |
| `model/cassette.ts`    | `record` a model's exchanges, `replay` them offline. Replay fails if a request differs from the recording.                                                                                                                              |
| `tool.ts`              | `Tool.define`, `Tool.registry` (`prepare`, `execute`, `definitions`), `Tool.Error`.                                                                                                                                                     |
| `permission.ts`        | The gate: `ask`, `reply`, `list`, `release`. Pending requests, `always` per run, timeout.                                                                                                                                               |
| `permission/policy.ts` | Pure rule evaluation: tool key beats `*`, last matching pattern wins, no match asks, strictest resource wins.                                                                                                                           |
| `store.ts`             | The `Store` port, `Store.memory()`, helpers `initial` and `finished`.                                                                                                                                                                   |
| `store/sqlite.ts`      | `bun:sqlite` adapter, WAL mode, safe to share between processes.                                                                                                                                                                        |
| `loop.ts`              | `Loop.execute`: the step loop. Returns a `Store.Outcome`.                                                                                                                                                                               |
| `engine.ts`            | `Engine.create`: `start` (returns at once), `run` (start and wait), `subscribe(runID, after, fn)`, `subscribeAll`, `cancel`, `isActive`, `recover`.                                                                                     |
| `compaction.ts`        | Summarizes older steps once the estimated prompt passes `triggerTokens` (measured usage plus chars/4). One rolling summary.                                                                                                             |
| `chat.ts`              | A tool-less chat session kept in memory.                                                                                                                                                                                                |
| `prompts.ts`           | Default system prompt and the compaction prompt.                                                                                                                                                                                        |

## Run lifecycle in the engine

- `start` creates the run with the current pid as `owner` and returns `Run.Info` at once. The loop continues in the
  process.
- `subscribe` replays stored events after `after`, then follows live ones until `run.finished`.
- `recover(isAlive, { resume })` finds runs still `running` whose owner pid is dead. With `resume`, a run that has a
  checkpoint (saved after every step) is adopted and continued; `maxSteps` counts its earlier steps. Subagent runs
  and runs without a checkpoint close as `interrupted`. Apps call it at startup.
- Sessions: `createSession`, then `start({ task, sessionID })` continues from the previous run's messages. One run
  per session at a time.
- Saved approvals: `always` with `remember` stores an allow rule per agent and resource. A saved rule only lifts
  `ask` to `allow`; it never overrides `deny`.
- Ephemeral events (`text.delta`, `tool.progress`) go to listeners only. They are never stored and have no `seq`.

## Tests

`test/`: `engine`, `model`, `permission`, `store`, `host`, `config`. `test/lib/project.ts` has `tmpProject()`. `test/lib/tools.ts` has small test tools. Use the scripted model
and `Store.memory()`. Do not mock the engine.
