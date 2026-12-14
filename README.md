# Agent playground

A generic agent engine with an HTTP server and a web client. It ships one general assistant that works with the files
in `workspace/`.

```bash
cp .env.example .env                                            # set OPENAI_API_KEY
bun install
bun run dev                                                     # server on :3001, web on :3000
```

Behavior lives in [xone.json](xone.json) (model, step limit, compaction, tool output cap, loop guard, retries, workspace,
permission rules). Secrets live in
`.env`.

## Docker

```bash
cp .env.example .env                                            # set OPENAI_API_KEY
docker compose up --build                                       # web on :3000, server on :3001
```

One [Dockerfile](Dockerfile) builds two images. `server` runs `apps/server` on Bun from TypeScript source with
production dependencies only. `web` is a Next.js standalone build run by Node. The browser calls `/api/*` on the web
app, which forwards it to `http://server:3001` over the compose network; that URL is fixed at build time
(`XONE_SERVER_URL` build argument).

- Secrets come from `.env` through `env_file`; they never enter an image. `xone.json` is baked into the server image,
  so rebuild after changing it.
- `./workspace` is mounted into the server, so receipts you add and reports the agent writes are on your disk.
- The run database lives in the `xone-data` volume. `docker compose down -v` deletes it.
- Change the host ports with `XONE_WEB_PORT` and `XONE_SERVER_PORT`.

## Layout

`apps/` are deployables: thin wiring and I/O. `packages/` are libraries.

| Path                 | What it is                                                                                          |
| -------------------- | --------------------------------------------------------------------------------------------------- |
| `apps/web`           | Next.js + Mantine UI. Depends only on `@xone/contracts`.                                            |
| `apps/server`        | Bun HTTP + SSE server around the assistant. Recovers orphaned runs at startup.                      |
| `packages/contracts` | Browser-safe Zod schemas, the route table (`Api`), a typed `Client`, SSE framing, IDs.              |
| `packages/agent`     | Generic agent engine. Agents, ports, adapters, config loading and `Host` (product → engine wiring). |
| `packages/tools`     | Standard tools any agent can use: workspace files, notes, time, HTTP fetch.                         |
| `packages/evals`     | Generic eval runner: tasks with checks, live, record and replay modes, cassettes.                   |
| `packages/assistant` | The default product: one general agent and its `Host.Product`. Add your agents here.                |

Dependency rule (enforced by review, see [AGENTS.md](AGENTS.md)):

```text
contracts  <-  agent  <-  tools, evals  <-  assistant  <-  apps/server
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
    "secret.txt": "deny"
  }
}
```

The current [xone.json](xone.json) allows every tool except `write_file`, which asks. A pattern map with no match
asks. `permissionTimeoutSeconds` (default 600) sets how long an `ask` waits.

## Scripts

| Command              | What it does                                              |
| -------------------- | --------------------------------------------------------- |
| `bun run dev`        | Server (watch) and web together, through turbo            |
| `bun run dev:server` | Server only, on `XONE_PORT` (default 3001)                |
| `bun run dev:web`    | Web only                                                  |
| `bun run build`      | Build every workspace that has a build                    |
| `bun run typecheck`  | Typecheck every workspace                                 |
| `bun run lint`       | Lint every workspace                                      |
| `bun run test`       | Tests in every workspace. Never `bun test` from the root. |
| `bun run check`      | Typecheck and lint                                        |
| `bun run format`     | Prettier on packages, server and root files               |

## Evals

`@xone/evals` runs tasks with checks in `live`, `record` or `replay` mode. The default assistant has no eval set yet:
see [packages/evals/AGENTS.md](packages/evals/AGENTS.md) to add one.

## Testing

Tests live in each package's `test/` folder. They avoid mocks: a scripted model adapter, the memory
store, and a real server on port 0 driven by the real `Client`. The store contract suite runs against both adapters.
Run `bun run test` from the root, or `bun test` inside one package.
