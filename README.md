# Agent playground

A generic agent engine with an HTTP server and two sites: **Xone Chat**, where people give agents tasks, and **Xone
Studio**, where they build them. Agents work with the files in `workspace/`, the web and the time.

```bash
cp .env.example .env                                            # set OPENAI_API_KEY
bun install
docker compose up -d postgres minio minio-init                  # runs, agents and skill files are stored here
bun run dev                                                     # server :3001, Chat :3000, Studio :3002
```

Behavior lives in persisted platform settings managed through the admin API (`GET /api/settings`, `PUT /api/settings`):
model, step limit, compaction, tool output cap, loop guard, retries, workspace, permission rules, registry env allowlist,
egress approvals and recovery. Secrets live in `.env`.

## Docker

```bash
cp .env.example .env                                            # set OPENAI_API_KEY
docker compose up --build                                       # Chat :3000, Studio :3002, server :3001
```

One [Dockerfile](Dockerfile) builds three images. `server` runs `apps/server` on Bun from TypeScript source with
production dependencies only. `chat` and `studio` are Next.js standalone builds run by Node. The browser calls
`/api/*` on the site, which forwards it to `http://server:3001` over the compose network; that URL is fixed at build time
(`XONE_SERVER_URL` build argument).

- Secrets come from `.env` through `env_file`; they never enter an image. Behavior settings are stored in PostgreSQL
  and changed through the admin settings API, so no image rebuild is needed.
- `./workspace` is mounted into the server for local inputs and saved notes. Generated files do not go there.
- Runs, agents and the registry live in the `xone-pg` volume, skill files in `xone-files`.
  `docker compose down -v` deletes both.
- PostgreSQL is published on `127.0.0.1:5433` (`XONE_DB_PORT`) so `bun run dev` can use it.
- MinIO is published on `127.0.0.1:9000` (`XONE_S3_PORT`), its console on :9001 (`XONE_S3_CONSOLE_PORT`). If you move
  the API port, set `XONE_S3_ENDPOINT` to match for `bun run dev`.
- On Docker Desktop with WSL, turn on WSL integration for your distro, or mounting `./workspace` fails.

### Enable generated files in Chat

`write_file` is disabled by default. Set `artifactWrites` to `true` in the platform settings (`PUT /api/settings`);
the change applies to later writes without restarting the server. The server indexes generated files in PostgreSQL and
stores their bytes in the existing private MinIO bucket. In Chat, download a file from the run that created it.
For a child run, open its activity details. Existing workspace files are not moved.

Set `artifactWrites` to `false` through the settings API to stop new writes without removing access to saved artifacts. Keep the
bucket private and the apps local or behind trusted access: the API checks run IDs, not caller ownership.
Ready files are retained indefinitely by default. Agree on retention and quotas before wider deployment; don't
expire objects independently of the index. Server `artifact` logs report stored bytes, failed writes, abandoned
pending age, cleanup failures and missing objects without logging filenames or contents. The existing tool-call
transcript still contains generated text.
- Change the host ports with `XONE_CHAT_PORT`, `XONE_STUDIO_PORT` and `XONE_SERVER_PORT`.

## Upgrading PostgreSQL storage

Stop all old server processes before migrating and keep them stopped. Do not roll out old and new servers against the
same database: an old process can write rules in the wrong order. Back up the PostgreSQL database (including agents,
registry, and any existing run history) before starting the new server. To roll back, stop the new servers and restore
that backup before restarting the old version. Save any data written since the upgrade before restoring the backup.

The server does not import SQLite run history. Keep any old SQLite files if you still need that history.

### Review stored permission order

When upgrading PostgreSQL, startup checks all store schema versions before applying changes in one transaction.
Agent and registry policies now retain the order in which patterns are saved. The upgrade preserves the order currently
stored in PostgreSQL, but cannot recover the author order that `JSONB` discarded. If you need to review policies in
Studio, set `recovery.resume` to `false` in the persisted platform settings for the first startup and keep Chat and other clients offline.
This closes orphaned runs as interrupted instead of resuming them under unreviewed policies. Review agent rules and
registry policies (including the ceiling) against a trusted copy, re-save them in the intended order, and verify the
overlapping patterns: the last match wins. Restore your recovery setting before reopening access.

## Layout

`apps/` are deployables: thin wiring and I/O. `packages/` are libraries.

| Path                 | What it is                                                                                |
| -------------------- | ----------------------------------------------------------------------------------------- |
| `apps/chat`          | Xone Chat: give agents tasks and approve what they do. Forwards only the calls it makes.  |
| `apps/studio`        | Xone Studio: agents, toolboxes, the catalog, registry and permission ceiling.             |
| `apps/server`        | Bun + Hono HTTP + SSE server. Agent API; recovers orphaned runs at startup.               |
| `packages/contracts` | Browser-safe Zod schemas, the route table (`Api`), a typed `Client`, SSE framing, IDs.    |
| `packages/agent`     | Generic agent engine. Agents, ports, adapters, bootstrap config and `Host` (engine wiring). |
| `packages/tools`     | Standard tools any agent can use: workspace files, notes, time, HTTP fetch.               |
| `packages/packs`     | Contributed tool packs for one product or service. [How to add one](packages/packs/AGENTS.md). |
| `packages/builder`   | Agents managed through the API: PostgreSQL store, live registry.                          |
| `packages/ui`        | What both sites share: theme, language and appearance settings, and the page shell.       |

Dependency rule (enforced by review, see [AGENTS.md](AGENTS.md)):

```text
contracts  <-  agent  <-  tools  <-  builder, packs  <-  apps/server
contracts  <-  apps/chat, apps/studio  ->  ui
```

- Each provider SDK is imported by exactly one adapter file (`model/openai.ts`, `tool/mcp.ts`).
- Packages do not read the environment at import time and do not start servers. Apps do.

## Building an agent

Agents are configured in Studio, or through the API, and stored in PostgreSQL. None is defined in code or files, so a
fresh install has none.

> The API has no login. Chat forwards only the calls it makes (`apps/chat/lib/api-access.ts`), but anyone who can reach
> the server or Studio can change every agent. Keep both on localhost.

```bash
curl -X POST localhost:3001/api/agents -H 'content-type: application/json' -d '{
  "name": "weather",
  "description": "Current weather and a short forecast",
  "prompt": "Answer questions about current weather and the next three local days. Use weather_forecast once for a single identified location. If the location is ambiguous, ask the user to clarify; do not guess. Show the supplied forecast card only if it fully answers the request. For clarification, caveats or other details, answer in text without inventing values or writing OpenUI yourself.",
  "tools": [
    { "pack": "weather" }
  ]
}'
```

Before switching an existing agent, explicitly approve the new `weather_forecast` permission scope. Add equivalent
or stricter `weather_forecast` rules alongside the existing `http_fetch` rules in the agent's inline or reused
policies and in the active ceiling (platform settings or the registry ceiling policy, as applicable). Do not remove the
old rules or depend on `*`: a tool-specific `http_fetch` rule does not cover `weather_forecast`. The new tool asks
for both `geocoding-api.open-meteo.com` and `api.open-meteo.com` in one call; set a decision for each host. If either
host is denied, the whole call is denied; if either requires approval, approve the combined scope before it runs.
Review saved approval and no-remember settings separately; do not copy old grants automatically.

Once approved, edit the same agent in Studio or with `PUT /api/agents/:agentID`. Keep its other settings, replace the
weather `http` pack with `weather`, and update the prompt as shown above. Chat shows an OpenUI card only when the
model selects a single usable forecast as its full answer. Plain text remains available for copy and fallback.

`GET /api/catalog/packs` lists the tool packs (`files`, `notes`, `time`, `http`, `weather`) with their option schemas.
A change applies to the next run, without a restart. The `permission` rules in platform settings are a ceiling: an
agent can be stricter, never looser. A spec also takes `permission`, `subagents` (agent IDs), `limits.maxSteps`,
`limits.budget` and `mode`. Every agent uses the model from platform settings.

## How a run flows

A run lives in the server process, not in a request. The browser starts it, then listens.

```mermaid
sequenceDiagram
  participant W as Web / Client
  participant S as Server
  participant E as Engine
  participant DB as PostgreSQL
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
3. Permission follows platform settings. `allow` runs the tool. `deny` returns an error to the model. `ask` publishes
   `permission.asked` and waits for `once`, `always` (the same resources for the rest of this run) or `reject`.
4. Every fact is an event with a per-run `seq`. The engine stores it first, then pushes it to listeners.
5. `subscribe(runID, after)` replays stored events after `after`, then follows live ones.

Lifecycle rules:

- Runs outlive the browser tab. Closing the page only stops listening.
- A client reconnects with `?after=<last seq>` (or `Last-Event-ID`) and resumes where it left off.
- An `ask` waits up to `permissionTimeoutSeconds`, then counts as rejected (`permission.replied` has `timedOut: true`).
- Cancel is explicit: `POST /api/runs/:runID/cancel`. Pending approvals for that run count as rejected.
- Status is `running`, then one of `completed`, `max_steps`, `looped`, `budget_exceeded`, `aborted`, `failed`, `interrupted`. `looped`
  means the model repeated the same tool calls until the loop guard stopped it. `budget_exceeded` means the run spent
  its `limits.budget`.
- A run survives the death of its process. Each server process holds a lease in the run database and renews it on its own
  timer, six times per lease. When two processes find the same orphan, only the one that takes it over (a
  compare-and-swap on the owner) continues or closes it. At startup, and then every `recovery.leaseSeconds / 3`, the server takes over runs whose owner's lease
  has expired. It continues them from their last checkpoint, which is saved after the model's reply and after each
  tool result. Calls that were running or waiting for approval get an `INTERRUPTED` result, so the model can call them
  again. The run records `run.resumed`, and its stream and run ID stay the same.
- `interrupted` means the run's process died and the run could not be continued. That happens when there is no
  checkpoint yet, when it is a subagent run, when `recovery.resume` is off, or when it was already resumed
  `recovery.maxResumes` times.
- Runs, events, sessions, checkpoints and saved approvals are stored in PostgreSQL, next to agents and the registry. The
  server brings all store tables up to date in one transaction at startup (`schema_migration` records what ran). It
  refuses to start on a database with a newer store schema.
- If the database fails during a run, that run ends as `failed`. An outcome that could not be stored is stored by the
  next recovery sweep.

## HTTP API

Defined once in `packages/contracts/src/api.ts`. Errors are `{ "error": { "code", "message" } }`.
Runs, sessions and saved approvals refer to an agent by `agentID`, so renaming an agent breaks nothing; their `agent`
field is the agent's name at the time, for display.

| Method And Path                                | Purpose                                                                                                     |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `GET /api/health`                              | `{ ok, model }`                                                                                             |
| `GET /api/agents`                              | What clients may know about each runnable agent.                                                            |
| `GET /api/agent-specs`                         | Every stored agent with its errors, those that cannot run included.                                         |
| `POST /api/agents`                             | Create an agent. Body `AgentSpec.Input`. Answers `201`.                                                     |
| `GET /api/agents/:agentID`                     | `{ spec, errors, effective? }`: saved definition, validation errors, and a runtime preview when available.  |
| `PUT /api/agents/:agentID`                     | Replace an agent.                                                                                           |
| `DELETE /api/agents/:agentID`                  | Remove an agent. Refused while another delegates to it.                                                     |
| `GET /api/catalog/packs`                       | Tool packs and their option schemas.                                                                        |
| `GET /api/catalog/tools`                       | Compiled model-facing tools with source, risk, review state and permission patterns. Query `q`, `category`. |
| `GET /api/catalog/categories`                  | Catalog tool counts by category.                                                                            |
| `GET /api/toolboxes`                           | Toolbox summaries.                                                                                          |
| `POST /api/toolboxes`                          | Create a toolbox draft. Answers `201`.                                                                      |
| `GET /api/toolboxes/:toolboxID`                | One toolbox draft and its last test.                                                                        |
| `PUT /api/toolboxes/:toolboxID`                | Update a toolbox draft, optionally with expected version checks.                                            |
| `DELETE /api/toolboxes/:toolboxID`             | Remove a toolbox. Refused while an agent pins it.                                                           |
| `POST /api/toolboxes/:toolboxID/validate`      | Validate the current draft.                                                                                 |
| `POST /api/toolboxes/:toolboxID/test`          | Preview or run an operation test. Writes and destructive tests require confirmation.                        |
| `POST /api/toolboxes/:toolboxID/publish`       | Publish an immutable toolbox version.                                                                       |
| `GET /api/toolboxes/:toolboxID/versions`       | List versions with notes and agent references.                                                              |
| `GET /api/toolboxes/:toolboxID/versions/:version` | Version detail with tools, tests and references.                                                          |
| `POST /api/toolboxes/:toolboxID/rollback`      | Roll back by publishing a new version pointing at prior content.                                           |
| `POST /api/toolboxes/:toolboxID/import`        | Inspect or import selected OpenAPI operations into the draft. Never publishes.                              |
| `GET /api/runs`                                | Runs, newest first.                                                                                         |
| `POST /api/runs`                               | Start a run. Body `{ task, agentID?, sessionID? }`. Answers `201` with `Run.Info` at once.                  |
| `GET /api/runs/:runID`                         | One run.                                                                                                    |
| `GET /api/runs/:runID/artifacts`                | Ready artifact metadata for one run.                                                                        |
| `GET /api/runs/:runID/artifacts/:artifactID/download` | Private file download as an attachment.                                                                |
| `GET /api/runs/:runID/events`                  | SSE. `?after=<seq>` or `Last-Event-ID`. Replays, then follows, ends at `run.finished`.                      |
| `POST /api/runs/:runID/cancel`                 | Cancel a running run.                                                                                       |
| `GET /api/sessions`                            | One page of sessions, pinned first then newest. Query `q`, `agentIDs` (comma-separated), `time`, `archived`, `limit`, `offset`. Answers `{ items, total, counts }`. |
| `GET /api/search`                              | Search conversations, agents and artifact files. Query `q`, `limit`.                                        |
| `POST /api/sessions`                           | Start a session. Body `{ agentID?, title? }`. Answers `201`.                                                |
| `GET /api/sessions/:sessionID`                 | `{ session, runs }`.                                                                                        |
| `GET /api/registry`                            | Registry items (policies, skills, MCP servers, prompt blocks). Query `kind`, `category`.                    |
| `POST /api/registry`                           | Create an item. Body `Registry.Input`. An MCP server must connect first, and only `http` ones are accepted. |
| `GET /api/registry/:itemID`                    | One item.                                                                                                   |
| `PUT /api/registry/:itemID`                    | Replace an item. `kind` and an MCP server's `prefix` cannot change.                                         |
| `DELETE /api/registry/:itemID`                 | Remove an item. Refused while an agent uses it or it is the ceiling.                                        |
| `GET /api/registry/:itemID/usage`              | Agents that use the item, and whether it is the ceiling.                                                    |
| `POST /api/registry/:itemID/test`              | MCP servers: connect and list the tools, changing nothing.                                                  |
| `GET /api/registry/:itemID/reviews`            | MCP servers: discovered definitions, approved baselines and review state.                                   |
| `POST /api/registry/:itemID/reviews/:toolName/accept` | MCP servers: accept a changed definition as the new selection baseline.                             |
| `GET /api/categories`                          | Categories with how many items of each kind they hold.                                                      |
| `POST /api/registry/:itemID/files`             | Skills: upload a document (raw body, `X-File-Name` header). Its text is extracted first.                    |
| `GET /api/registry/:itemID/files/:fileID`      | Download the original file.                                                                                 |
| `GET /api/registry/:itemID/files/:fileID/text` | The extracted text the model reads.                                                                         |
| `DELETE /api/registry/:itemID/files/:fileID`   | Remove a file from a skill.                                                                                 |
| `GET /api/settings`                            | Persisted platform behavior settings (`Settings.Info`).                                                     |
| `PUT /api/settings`                            | Replace platform settings. Applies to later compiles, runs and live tool behavior without restart.          |
| `GET /api/settings/ceiling`                    | The policy that caps every agent's permissions (`{ policyID }`, null: the platform settings `permission`).  |
| `PUT /api/settings/ceiling`                    | Set or clear the ceiling. Recompiles every agent.                                                           |
| `GET /api/settings/preferences`                | Chat preferences stored on the server: `{ pinnedAgentIDs }`.                                                |
| `PATCH /api/settings/preferences`              | Update Chat preferences. Omitted fields keep their value.                                                   |
| `GET /api/permissions`                         | Pending approval requests.                                                                                  |
| `POST /api/permissions/:requestID/reply`       | Body `{ reply: "once" \| "always" \| "reject", message?, remember? }`. A reject message goes to the model.  |
| `GET /api/permissions/rules`                   | Saved approvals.                                                                                            |
| `DELETE /api/permissions/rules/:ruleID`        | Forget a saved approval.                                                                                    |

## MCP servers and secrets

MCP servers join the tool pool through the registry (Studio, `POST /api/registry`). Only URL servers (`type: "http"`)
are accepted: the API has no login, so it never starts a command. A stdio server stored by an older version is not
started and its agents report why.

A registry server's header values may contain `${env:NAME}`, filled from the server's environment, but only for names
listed in `registry.allowEnv` in platform settings (default none). A URL never takes `${env:NAME}`.

```json
{ "registry": { "allowEnv": ["FLIGHTS_API_TOKEN"] } }
```

## Network access

The API has no login, so the server and both sites refuse requests whose `Host` is not on the list in
`XONE_ALLOWED_HOSTS` (comma-separated; a name without a port allows any port; default `localhost,127.0.0.1,[::1]`).
This stops a web page whose DNS name was rebound to your machine from calling the API. The sites also refuse a
cross-site `Origin` on calls that change something. Set it when you reach the sites by another name. The sites'
rewrite sends the server its own name (`server:3001` in Docker), so [docker-compose.yml](docker-compose.yml) adds
`server` for the server container.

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

The default platform settings allow every tool except `write_file`, which asks. A pattern map with no match asks.
`permissionTimeoutSeconds` (default 600) sets how long an `ask` waits.

## Scripts

| Command              | What it does                                              |
| -------------------- | --------------------------------------------------------- |
| `bun run dev`        | Server (watch) and both sites, through turbo              |
| `bun run dev:server` | Server only, on `XONE_PORT` (default 3001)                |
| `bun run dev:chat`   | Chat only                                                 |
| `bun run dev:studio` | Studio only                                               |
| `bun run build`      | Build every workspace that has a build                    |
| `bun run typecheck`  | Typecheck every workspace                                 |
| `bun run lint`       | Lint every workspace                                      |
| `bun run test`       | Tests in every workspace. Never `bun test` from the root. |
| `bun run check`      | Typecheck and lint                                        |
| `bun run format`     | Prettier on packages, server and root files               |

## Testing

Tests live in each package's `test/` folder. They avoid mocks: a scripted model adapter, the memory
store, and a real server on port 0 driven by the real `Client`. The store contract suites run against both
adapters; PostgreSQL joins when `XONE_TEST_DATABASE_URL` names a server where the tests may create databases.
Run `bun run test` from the root, or `bun test` inside one package.
