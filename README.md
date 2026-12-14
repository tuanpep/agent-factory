# Agent playground

A travel expense agent. It reads receipts in several currencies, converts them at the European Central Bank rate for
the day each was spent, and writes expense reports. The course brief is in [ASSIGNMENT.md](ASSIGNMENT.md); your
answers go in [NOTES.md](NOTES.md).

```bash
cp .env.example .env                                            # set OPENAI_API_KEY
bun install
bun run dev                                                     # server on :3001, web on :3000
bun run eval -- --record                                        # eval set, real model; saves cassettes
bun run eval -- --replay                                        # then: from cassettes, no key, no network
```

Behavior lives in [xone.json](xone.json) (model, step limit, compaction, tool output cap, loop guard, retries, workspace,
permission rules). Secrets live in
`.env`.

## Layout

`apps/` are deployables: thin wiring and I/O. `packages/` are libraries.

| Path                 | What it is                                                                                                |
| -------------------- | --------------------------------------------------------------------------------------------------------- |
| `apps/web`           | Next.js + Mantine UI. Depends only on `@xone/contracts`.                                                  |
| `apps/cli`           | Terminal app: `bun run xone -- agents \| run \| chat \| runs \| events`. Approvals asked on the terminal. |
| `apps/server`        | Bun HTTP + SSE server around the expense assistant. Recovers orphaned runs at startup.                    |
| `packages/contracts` | Browser-safe Zod schemas, the route table (`Api`), a typed `Client`, SSE framing, IDs.                    |
| `packages/agent`     | Generic agent engine. Agents, ports, adapters, config loading and `Host` (product → engine wiring).       |
| `packages/tools`     | Standard tools any agent can use: workspace files, notes, time, HTTP fetch.                               |
| `packages/evals`     | Generic eval runner: tasks with checks, live, record and replay modes, cassettes.                         |
| `packages/expense`   | The product: exchange rates, tools, prompt, its `Host.Product`, evals with cassettes.                     |

Dependency rule (enforced by review, see [AGENTS.md](AGENTS.md)):

```text
contracts  <-  agent  <-  tools, evals  <-  expense  <-  apps/server
contracts  <-  apps/web
```

- Each provider SDK is imported by exactly one adapter file (`model/openai.ts`, `model/anthropic.ts`, `tool/mcp.ts`).
- Packages do not read the environment at import time and do not start servers. Apps do.

## Building an agent

An agent is a definition, not new wiring. Either drop a markdown file in `agents/`:

```markdown
---
name: researcher
description: Answers questions from the workspace files
tools: list_files, read_file, get_current_time
mode: all
permission.write_file: deny
---

You are a careful researcher. ...
```

or define one in code with `Agent.define({ name, description, prompt, tools, permission, model, maxSteps, mode,
output, budget, hooks, subagents })` and add it to the registry. Shared tools come from `@xone/tools` (files, notes,
time, HTTP fetch, memory) and MCP servers listed under `mcp` in `xone.json`. Skills are markdown files in `skills/`
that the agent reads with `read_skill` when relevant. Hooks (`@xone/agent/hooks`) add guardrails, plan mode or
tracing without touching the loop. Evals for any agent: `@xone/evals`.

## How a run flows

A run lives in the server process, not in a request. The browser starts it, then listens.

```mermaid
sequenceDiagram
  participant W as Web / Client
  participant S as Server
  participant E as Engine
  participant DB as .xone/xone.db
  W->>S: POST /api/runs {task}
  S->>E: start(task)
  E->>DB: create run
  S-->>W: 201 Run.Info (status running)
  W->>S: GET /api/runs/:id/events?after=0
  loop each step
    E->>DB: append event (seq n)
    E-->>S: push event
    S-->>W: SSE id=n
  end
  E-->>W: permission.asked (write_file)
  W->>S: POST /api/permissions/:id/reply {once}
  E->>DB: run.finished
  S-->>W: run.finished, stream ends
```

1. Each step is one model call. Every tool call it asks for is answered, matched by ID, before the next step.
2. Before a tool runs: parse the arguments, check permission, then execute.
3. Permission follows `xone.json`. `allow` runs the tool. `deny` returns an error to the model. `ask` publishes
   `permission.asked` and waits for `once`, `always` (the rest of this run) or `reject`.
4. Every fact is an event with a per-run `seq`. The engine stores it first, then pushes it to listeners.
5. `subscribe(runID, after)` replays stored events after `after`, then follows live ones.

Lifecycle rules:

- Runs outlive the browser tab. Closing the page only stops listening.
- A client reconnects with `?after=<last seq>` (or `Last-Event-ID`) and resumes where it left off.
- An `ask` waits up to `permissionTimeoutSeconds`, then counts as rejected (`permission.replied` has `timedOut: true`).
- Cancel is explicit: `POST /api/runs/:runID/cancel`. Pending approvals for that run count as rejected.
- Status is `running`, then one of `completed`, `max_steps`, `looped`, `aborted`, `failed`, `interrupted`. `looped`
  means the model repeated the same tool calls until the loop guard stopped it. `interrupted` means
  the process that owned the run died. The server marks such runs at startup.
- Runs and events are stored in `.xone/xone.db` (SQLite, git-ignored). Evals use the memory store instead.

## HTTP API

Defined once in `packages/contracts/src/api.ts`. Errors are `{ "error": { "code", "message" } }`.

| Method And Path                          | Purpose                                                                                         |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `GET /api/health`                        | `{ ok, model, tools }`                                                                          |
| `POST /api/chat`                         | One chat turn, no tools. Body `{ text }`.                                                       |
| `DELETE /api/chat`                       | Reset the chat history.                                                                         |
| `GET /api/runs`                          | Runs, newest first.                                                                             |
| `POST /api/runs`                         | Start a run. Body `{ task }`. Answers `201` with `Run.Info` at once.                            |
| `GET /api/runs/:runID`                   | One run.                                                                                        |
| `GET /api/runs/:runID/events`            | SSE. `?after=<seq>` or `Last-Event-ID`. Replays, then follows, ends at `run.finished`.          |
| `POST /api/runs/:runID/cancel`           | Cancel a running run.                                                                           |
| `GET /api/permissions`                   | Pending approval requests.                                                                      |
| `POST /api/permissions/:requestID/reply` | Body `{ reply: "once" \| "always" \| "reject", message? }`. A reject message goes to the model. |

## Permission rules

```jsonc
"permission": {
  "*": "allow",                          // any tool without its own rule
  "write_file": {                        // patterns match what the call touches (file names)
    "*": "ask",
    "report*.md": "allow",               // last matching pattern wins
    "expenses.csv": "deny"
  }
}
```

The current [xone.json](xone.json) allows every tool except `write_file`, which asks. A pattern map with no match
asks. `permissionTimeoutSeconds` (default 600) sets how long an `ask` waits.

## Scripts

| Command                   | What it does                                              |
| ------------------------- | --------------------------------------------------------- |
| `bun run dev`             | Server (watch) and web together, through turbo            |
| `bun run dev:server`      | Server only, on `XONE_PORT` (default 3001)                |
| `bun run dev:web`         | Web only                                                  |
| `bun run eval -- [flags]` | Eval set (see below)                                      |
| `bun run build`           | Build every workspace that has a build                    |
| `bun run typecheck`       | Typecheck every workspace                                 |
| `bun run lint`            | Lint every workspace                                      |
| `bun run test`            | Tests in every workspace. Never `bun test` from the root. |
| `bun run check`           | Typecheck and lint                                        |
| `bun run format`          | Prettier on packages, server and root files               |

## Evals

The eval set is six tasks in `packages/expense/src/eval/tasks.ts`. Each check looks at the result (numbers, files),
not the wording. The ground truth is computed in code from `workspace/expenses.csv` and the same rates.

| Command                                  | Mode   | What happens                                                              |
| ---------------------------------------- | ------ | ------------------------------------------------------------------------- |
| `bun run eval -- --runs 3 [--task <id>]` | live   | Real model and real rates, `--runs` times per task.                       |
| `bun run eval -- --record [--task <id>]` | record | Real model once per task. Saves a cassette (model exchanges and rates).   |
| `bun run eval -- --replay [--task <id>]` | replay | Cassettes only. No key, no network, same result every time. Use it in CI. |

Cassettes live in `packages/expense/cassettes/`. Replay compares each request with the recording and fails if a prompt
or tool changed. Record again after such a change. Results are written to `.xone/evals/`.

## Testing

Tests live in each package's `test/` folder. They avoid mocks: a scripted model adapter, fixture rates, the memory
store, and a real server on port 0 driven by the real `Client`. The store contract suite runs against both adapters.
Run `bun run test` from the root, or `bun test` inside one package.
