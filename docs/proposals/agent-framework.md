# Brainstorm: from one product agent to a core for building custom agents

Status: implemented 2026-12-14 (all four phases). Known gaps are listed under "Follow-ups" at the end. It follows `agent-core-reuse.md`, whose items 1–8 are done.

## The problem

Today `@xone/agent` runs **one** agent per `Engine`. That agent's parts are fixed when the engine is built:

- model
- tools
- ruleset
- system prompt
- `maxSteps`

A run is one task with no follow-up turns, and the model types are OpenAI Chat Completions types. A second agent, such as a research agent or a support agent, would need a new `Engine` with new wiring in a new package. It would also bring its own eval runner and its own file tools.

A framework-ready core means this: **a new agent is a definition (data plus a few tools), not new wiring.** The ideas below come from opencode (`~/code/opensource/opencode`, MIT) and grok-build (`~/code/opensource/grok-build`, Apache-2.0). Where a library already solves the problem well (MCP, provider SDKs), the proposal is to use that library.

## Ideas, grouped by layer

### A. Agent definitions (the foundation)

1. **`Agent.define` and an agent registry** (opencode `packages/schema/src/agent.ts`, grok `xai-grok-agent`):

   ```ts
   Agent.define({
     name: "expense",
     description: "Travel expense reports in several currencies",
     prompt: Prompt.SYSTEM,
     tools: ["convert_currency", "read_file", "write_file"], // names, or a toolset
     permission: { "*": "allow", write_file: "ask" },
     model: "gpt-4.1-mini", // optional override
     maxSteps: 10,
     mode: "primary", // primary | subagent | all
     output: ReportSchema, // optional, see C3
   })
   ```

   - `Engine.start({ agent: "expense", task })` replaces the one fixed prompt and tool set.
   - The tool registry becomes a pool, and each agent selects tools from it.
2. **Agents as files**: `agents/*.md` with frontmatter for the fields and a body for the prompt. Both opencode and grok-build load agents this way, as Claude Code does. People who are not developers can then add agents, and `calc.json` points at the folder.
3. **Instruction discovery and skills** (opencode `session/instruction-discovery.ts`, grok `prompt/agents_md.rs` and `prompt/skills.rs`):
   - Project instructions (`AGENTS.md`) are appended to the prompt.
   - "Skills" are markdown files that are only listed in the prompt and read when needed. This keeps prompts short.

### B. Conversation model

1. **Sessions with many turns** (opencode session and messages, grok `xai-chat-state`):
   - A run becomes a *turn* inside a *session*. The user can follow up ("now in EUR") and keep the context.
   - Events gain `sessionID`. `run.*` stays the same for each turn.
   - Today's `chat.ts` (in-memory, no tools) becomes a session with no tools.
2. **Rebuild history from events** (opencode `session/projector.ts`):
   - Store each model message as an event (`message.appended`), so a session can be rebuilt from its events.
   - An `interrupted` run can then be **resumed** instead of only being closed.
   - This also makes forking, rewinding and the eval replay simpler.
3. **Provider-neutral message type** (grok `ConversationItem`, opencode `@opencode/ai` schemas):
   - Our own `Model.Message` covers system, user, assistant text, tool call, tool result and reasoning.
   - Each adapter converts to its own wire format.
   - Adapters: `model/openai.ts` (Chat Completions), `model/openai-responses.ts` and `model/anthropic.ts`. Each one is the only file that imports its SDK, which keeps today's rule.
   - The other option is one adapter over the Vercel AI SDK, which gives many providers in one file. Its cost is a large dependency and less control over caching and reasoning.
4. **Streaming** (opencode `session.text.delta`, grok `SamplingEvent`):
   - Add `Model.stream`, plus *ephemeral* events that go to live subscribers but are never stored.
   - This needs a clear "durable or ephemeral" flag in contracts. A real agent UI needs live typing.

### C. Control and extension

1. **Hooks and middleware** (grok `xai-grok-hooks`, opencode plugin hooks):

   ```ts
   hooks: {
     beforeModel, afterModel, // edit the request, inspect the reply
     beforeTool, // allow, deny or rewrite the input (validated again)
     afterTool, // redact output, filter prompt injection
     onStop, // force another step ("you did not write the file")
   }
   ```

   Guardrails, output checks, logging and cost limits can then be added without editing `loop.ts`. Assignment Part 5 items 6, 9 and 10 become hooks.
2. **Subagents** (opencode `tool/plugin/subagent.ts`, grok `task` tool):
   - A `task` tool starts a child run of another agent, with `parentRunID`.
   - Limits: a depth limit, the child's own `maxSteps`, and a ruleset no looser than the parent's.
   - The child's token usage is added to the parent's.
   - This is the main building block for agents made of several agents.
3. **Structured final output** (grok `validate_structured_output`, opencode `endsTurnTool`):
   - An agent with an `output` schema gets a `finish` tool whose parameters are that schema.
   - The run ends when `finish` succeeds, and a validation error goes back to the model.
   - This lets workflows and other programs use agents (assignment Part 8).
4. **Plan mode and a todo tool** (grok `session/plan_mode.rs`): a small state machine in which write tools are blocked until a plan is approved. The `ask` flow already covers the approval.
5. **Budgets**:
   - Add `maxTokens` and `maxCostUsd` limits for each run, with a small pricing table (opencode `ai/src/cost.ts`).
   - The new status `budget_exceeded` sits beside `max_steps` and `looped`.

### D. Tools

1. **MCP client adapter** (both repos):
   - `@xone/agent/tool/mcp` uses `@modelcontextprotocol/sdk` to turn any MCP server's tools into `Tool.Info`.
   - Names get a namespace: `<server>_<tool>`.
   - For servers with many tools, grok's lazy `search_tool` and `use_tool` pair keeps the prompt small.
   - This is the biggest gain in reuse: hundreds of existing tools.
2. **A standard toolkit package** `@xone/tools`:
   - It holds tools any agent can use: workspace file tools (moved out of expense, with the `Workspace.resolve` sandbox), `http_fetch`, `get_current_time`, notes and memory.
   - The expense package keeps only currency and weather.
3. **Code mode as a generic adapter** (opencode `packages/core/src/codemode/`): `CodeMode.from(registry)` turns any tool pool into one `run_code` tool. Assignment Part 9 builds this once, and every agent can use it.
4. **Tool context bag** (grok `ToolCallContext.extensions`): a typed per-call context (agent, session, a logger, a progress reporter), instead of closing over everything when the tool is made.
5. **Progress from tools** (grok `ToolStream`): a long tool emits `tool.progress` events as it runs. The UI shows them, and they are not stored.

### E. Memory

1. **A `Memory` port with store adapters**: `save_note` and `read_notes` become a generic long-term memory, kept per agent or per project. Later it can use search instead of reading every note.
2. **Saved "always" grants** (opencode `permission/saved.ts`): an approval given with `always` can be saved as a rule, either per project or per agent.

### F. Quality and operations

1. **Generic eval package** `@xone/evals`:
   - The runner, cassettes, `--record` and `--replay`, and the results table move out of expense.
   - A product only supplies `tasks` with `check` functions.
   - Add strict scripted runs (grok `mock_server.rs`) that fail when the agent leaves the script.
2. **A headless CLI app** `apps/cli`: `xone run --agent expense "task"` and `xone eval`. This is the grok headless mode, useful for CI and quick trials, and needs no web UI.
3. **Tracing**: an optional OpenTelemetry hook (spans for each step and each tool) as a hook adapter, not built into the core.

## What not to take

- Effect-TS.
- Agent Client Protocol (ACP), grok's remote/leader mode, plugin marketplaces and OS sandboxes.
- grok's goal mode (planner, strategist and verifier roles).
- Snapshot and revert of files.
- Support for 30+ providers (2–3 adapters, or the AI SDK, is enough).

## Suggested order

| Phase | Items | Why first |
| ----- | ----- | --------- |
| 1. Definitions | A1, B3, D2, F1 | An agent becomes data. The model types become our own, so new providers can be added. Shared tools and evals stop living in expense. |
| 2. Composition | C1 hooks, C2 subagents, C3 structured output, D1 MCP | These are what let users build *their own* agents. |
| 3. Experience | B1 sessions, B2 resume, B4 streaming, F2 CLI | Real use: follow-up turns, live output, terminal use. |
| 4. Extras | A2, A3, C4, C5, D3–D5, E1, E2, F3 | Add each when a real agent needs it. |

Rules that stay in force:

- contracts first (new events folded in `run-state.ts`)
- dependency direction `contracts <- agent <- tools/evals <- products <- apps`
- no mocks
- cassettes re-recorded after any change to a prompt or a tool

Proving the framework works: build a **second agent** (for example a small "research" agent with `http_fetch` and MCP tools) using only a definition file and existing packages. If that needs a change to the engine, the framework is not done.

## Follow-ups (known gaps after the build)

- No eval cassettes exist yet. Record them with a real key: `bun run eval -- --record`, then `--replay` in CI.
- `PlanMode` and `Trace` keep per-run state in memory that is never cleared (small leak in long-lived servers). An
  engine "run finished" hook would let them clean up.
- Code mode: a busy loop after an `await` is not stopped by the `vm` timeout. A real sandbox needs a worker or isolate.
- `PermissionPolicy.strictest` errs strict when both rulesets have overlapping pattern maps (an allow may become ask).
- The MCP Streamable HTTP transport is implemented but has no fixture test.
- The CLI prints only the root run's events; subagent runs appear as `subagent.started` / `subagent.finished`.
- Web components have no tests that run here (jsdom does not start under Bun without Node). Not checked in a browser.
