# Agent playground

A generic agent engine with an HTTP server and a web client. Agents are created through the API and work with the
files in `workspace/`, the web and the time.

```bash
cp .env.example .env                                            # set OPENAI_API_KEY
bun install
docker compose up -d postgres                                   # agents are stored here
bun run dev                                                     # server on :3001, web on :3000
```

Behavior lives in [xone.json](xone.json) (model, step limit, compaction, tool output cap, loop guard, retries, workspace,
permission rules, recovery). Secrets live in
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
- The run database lives in the `xone-data` volume and agents in `xone-pg`. `docker compose down -v` deletes both.
- PostgreSQL is published on `127.0.0.1:5433` (`XONE_DB_PORT`) so `bun run dev` can use it.
- Change the host ports with `XONE_WEB_PORT` and `XONE_SERVER_PORT`.

## Layout

`apps/` are deployables: thin wiring and I/O. `packages/` are libraries.

| Path                 | What it is                                                                                |
| -------------------- | ----------------------------------------------------------------------------------------- |
| `apps/web`           | Next.js + Mantine UI. Depends only on `@xone/contracts`.                                  |
| `apps/server`        | Bun + Hono HTTP + SSE server. Agent API; recovers orphaned runs at startup.               |
| `packages/contracts` | Browser-safe Zod schemas, the route table (`Api`), a typed `Client`, SSE framing, IDs.    |
| `packages/agent`     | Generic agent engine. Agents, ports, adapters, config loading and `Host` (engine wiring). |
| `packages/tools`     | Standard tools any agent can use: workspace files, notes, time, HTTP fetch.               |
| `packages/builder`   | Agents managed through the API: PostgreSQL store, live registry.                          |

Dependency rule (enforced by review, see [AGENTS.md](AGENTS.md)):

```text
contracts  <-  agent  <-  tools  <-  builder  <-  apps/server
contracts  <-  apps/web
```

- Each provider SDK is imported by exactly one adapter file (`model/openai.ts`, `tool/mcp.ts`).
- Packages do not read the environment at import time and do not start servers. Apps do.

## Building an agent

Agents are configured through the API and stored in PostgreSQL. None is defined in code or files, so a fresh install
has none.

```bash
curl -X POST localhost:3001/api/agents -H 'content-type: application/json' -d '{
  "name": "weather",
  "description": "Current weather and a short forecast",
  "prompt": "Answer weather questions. Geocode the place, then fetch the forecast from Open-Meteo.",
  "tools": [
    { "pack": "http", "options": { "allowHosts": ["geocoding-api.open-meteo.com", "api.open-meteo.com"] } },
    { "pack": "time" }
  ]
}'
```

`GET /api/catalog/packs` lists the tool packs (`files`, `notes`, `time`, `http`, and `mcp` when `xone.json` connects
MCP servers) with their option schemas. A change applies to the next run, without a restart. The `permission` rules in
`xone.json` are a ceiling: an agent can be stricter, never looser. A spec also takes `permission`, `subagents` (agent
IDs), `limits.maxSteps`, `limits.budget` and `mode`. Every agent uses the model from `xone.json`.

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
  means the model repeated the same tool calls until the loop guard stopped it.
- A run survives the death of its process. Each server process holds a lease in the run database and renews it every
  few seconds. At startup, and then every `recovery.leaseSeconds / 3`, the server takes over runs whose owner's lease
  has expired. It continues them from their last checkpoint, which is saved after the model's reply and after each
  tool result. Calls that were running or waiting for approval get an `INTERRUPTED` result, so the model can call them
  again. The run records `run.resumed`, and its stream and run ID stay the same.
- `interrupted` means the run's process died and the run could not be continued. That happens when there is no
  checkpoint yet, when it is a subagent run, when `recovery.resume` is off, or when it was already resumed
  `recovery.maxResumes` times.
- Runs and events are stored in `.xone/xone.db` (SQLite, git-ignored); agents in PostgreSQL. The SQLite file has no
  migrations: delete it after a schema change.

## HTTP API

Defined once in `packages/contracts/src/api.ts`. Errors are `{ "error": { "code", "message" } }`.
Runs, sessions and saved approvals refer to an agent by `agentID`, so renaming an agent breaks nothing; their `agent`
field is the agent's name at the time, for display.

| Method And Path                          | Purpose                                                                                                    |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `GET /api/health`                        | `{ ok, model }`                                                                                            |
| `GET /api/agents`                        | What clients may know about each runnable agent.                                                           |
| `POST /api/agents`                       | Create an agent. Body `AgentSpec.Input`. Answers `201`.                                                    |
| `GET /api/agents/:agentID`               | `{ spec, errors }`: the stored definition and why it cannot run, if it cannot.                             |
| `PUT /api/agents/:agentID`               | Replace an agent.                                                                                          |
| `DELETE /api/agents/:agentID`            | Remove an agent. Refused while another delegates to it.                                                    |
| `GET /api/catalog/packs`                 | Tool packs and their option schemas.                                                                       |
| `GET /api/runs`                          | Runs, newest first.                                                                                        |
| `POST /api/runs`                         | Start a run. Body `{ task, agentID?, sessionID? }`. Answers `201` with `Run.Info` at once.                 |
| `GET /api/runs/:runID`                   | One run.                                                                                                   |
| `GET /api/runs/:runID/events`            | SSE. `?after=<seq>` or `Last-Event-ID`. Replays, then follows, ends at `run.finished`.                     |
| `POST /api/runs/:runID/cancel`           | Cancel a running run.                                                                                      |
| `GET /api/sessions`                      | Sessions, newest first.                                                                                    |
| `POST /api/sessions`                     | Start a session. Body `{ agentID?, title? }`. Answers `201`.                                               |
| `GET /api/sessions/:sessionID`           | `{ session, runs }`.                                                                                       |
| `GET /api/permissions`                   | Pending approval requests.                                                                                 |
| `POST /api/permissions/:requestID/reply` | Body `{ reply: "once" \| "always" \| "reject", message?, remember? }`. A reject message goes to the model. |
| `GET /api/permissions/rules`             | Saved approvals.                                                                                           |
| `DELETE /api/permissions/rules/:ruleID`  | Forget a saved approval.                                                                                   |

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

## Testing

Tests live in each package's `test/` folder. They avoid mocks: a scripted model adapter, the memory
store, and a real server on port 0 driven by the real `Client`. The store contract suite runs against both adapters.
Run `bun run test` from the root, or `bun test` inside one package.
