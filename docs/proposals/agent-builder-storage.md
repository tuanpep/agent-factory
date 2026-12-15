# Design: agent builder, database and layers

Status: the run store is on PostgreSQL with an asynchronous `Store` port and versioned migrations; SQLite is gone and
there is no importer for an old `.xone/xone.db`. The rest is design. Details the Storage section and the "Changes to the codebase, by package" section of
`agent-builder.md`. Checked against the code on 2026-12-14.

## Summary

- **PostgreSQL only** (decided 2026-12-14). It is the database for runs and configuration and replaces the SQLite
  file `.xone/xone.db`. There is no SQLite adapter: `store/sqlite.ts` is removed, and each store has exactly two
  adapters, memory (tests and evals) and Postgres. `bun:sqlite` stays in one place only, the first-start import,
  which reads an old `.xone/xone.db` once to carry its runs over.
- **One shape for all configuration.** Every configurable thing (settings, agents, providers, MCP servers, HTTP tools,
  skills, instructions) is a **head row** in `config` plus **immutable versions** in `config_version`. Every write is
  grouped under a `config_change`. Agents add one table for their editable draft. Secrets get their own table, with
  no history.
- **Runs pin versions.** A run stores `id → version` for everything its compiled agent used. Recovery, traces and
  "what did this run run with" read the same versions. Revert writes a new version; history is never rewritten.
- **The store becomes asynchronous.** A Postgres client cannot be synchronous, so the engine changes the way it
  stores and pushes events. The guarantee stays the same: an event is pushed only after it is stored, in `seq` order,
  and a reader that replays and then follows never misses or repeats one (see "Engine changes").
- **A new package, `@xone/builder`**, owns config persistence, secrets, the live registry, the catalog, import and
  export, and the use cases the admin API calls. `@xone/agent` stays a generic engine with the run store. The
  proposal puts the config stores in `@xone/agent`. That cannot work: test runs need `@xone/evals`, HTTP tools need
  `@xone/tools`, and `@xone/agent` may import neither (project rule).

## Why Postgres changes more than the SQL

| Today (SQLite)                                                    | With Postgres                                                                                 |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `bun:sqlite` is synchronous; the store port is synchronous        | Every query is a promise. The `Store` port, `Engine.start`, `Agent.Registry.get` become async |
| Append and push happen in one tick, so replay-then-follow is safe | A per-run queue stores, then pushes; `subscribe` buffers live events while it replays (below) |
| A run's `owner` is a pid; `process.kill(pid, 0)` says if it lives | The server may run in another container or host. Owners are **instances** with a heartbeat    |
| The database is a file in the data dir                            | A server. `XONE_DATABASE_URL` joins the bootstrap env; compose gets a `postgres` service      |
| Tests open `:memory:` or a temp file                              | Tests create a database from a migrated template per test file                                |
| Backup is copying a file                                          | `pg_dump`, or the web app's export for configuration                                          |

The client is **`Bun.SQL`** (built into Bun 1.4.5): no new dependency, in line with "prefer Bun APIs". Only the
Postgres adapter files build queries with it.

## Database

### Principles

1. **One database, separate owners.** `@xone/agent` owns the run tables (`instance`, `run`, `run_state`, `event`,
   `session`, `permission_rule`). `@xone/builder` owns the config tables. The app opens one connection pool and
   passes it to both.
2. **Migrations by scope.** Numbered migrations recorded in `migration(scope, version)`, run at startup inside a
   transaction that holds `pg_advisory_xact_lock`, so two servers starting together never migrate twice. Each
   package migrates its own scope (`run`, `config`).
3. **Real types and real constraints.** `TEXT` IDs from `Identifier.ascending`, `TIMESTAMPTZ`, `JSONB` for bodies,
   `BYTEA` for ciphertext, `CHECK` for closed sets (easier to migrate than enum types), foreign keys wherever the
   owner of both tables knows both.
4. **Typed columns for what is queried or constrained, `JSONB` for the body.** Bodies are the contracts shapes
   (`Provider.Info`, `AgentSpec.Info`, …), written only after Zod validation at the HTTP boundary.
5. **Never secret values outside `secret`.** Bodies hold secret **names** only (`{ secret: "OPENAI_KEY" }`,
   `${secret:NAME}`).
6. **One transaction per write.** Head, version, change and references are written together.
7. **Singular table names**, like today's `run`, `event`, `session`.

### Entity diagram

```mermaid
erDiagram
  instance ||--o{ run : owns
  session ||--o{ run : groups
  run ||--o{ run : "parent of"
  run ||--|| run_state : "messages, checkpoint"
  run ||--o{ event : has
  config_change ||--o{ config_version : groups
  config ||--o{ config_version : "has versions"
  config ||--o| agent_draft : "agents only"
  config ||--o{ config_ref : "refers to"
  secret ||--o{ config_ref : "referred to by"
  config_version ||--o{ run : "agent_id, agent_version"
  config ||--o{ test_case : "agent_id"
  eval_run ||--o{ eval_result : has
  test_case ||--o{ eval_result : checks
  run ||--o| eval_result : "the run that was checked"
```

### Run tables (scope `run`, owned by `@xone/agent`)

```sql
CREATE TABLE migration (
  scope      TEXT NOT NULL,                  -- 'run' (@xone/agent) | 'config' (@xone/builder)
  version    INTEGER NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, version)
);

-- A server process. Runs are owned by an instance; an instance whose heartbeat stops is dead.
CREATE TABLE instance (
  id           TEXT PRIMARY KEY,             -- prc_…
  host         TEXT NOT NULL,
  pid          INTEGER NOT NULL,
  started_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE session (
  id          TEXT PRIMARY KEY,              -- ses_…
  agent_id    TEXT,                          -- opaque here; the builder adds the foreign key
  agent_name  TEXT NOT NULL,                 -- the name when the session started, for display
  title       TEXT NOT NULL,
  last_run_id TEXT,                          -- foreign key added after run exists
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX session_updated ON session (updated_at DESC, id DESC);

CREATE TABLE run (
  id            TEXT PRIMARY KEY,            -- run_…, sorts by time
  task          TEXT NOT NULL,
  agent_id      TEXT,                        -- NULL only for runs from before the builder
  agent_version INTEGER,
  agent_name    TEXT NOT NULL,               -- the name at the time of the run, for display
  model         TEXT NOT NULL,
  provider_id   TEXT,
  origin        TEXT NOT NULL DEFAULT 'console'
                CHECK (origin IN ('console', 'draft', 'eval', 'subagent')),
  parent_run_id TEXT REFERENCES run (id),
  session_id    TEXT REFERENCES session (id),
  owner         TEXT REFERENCES instance (id) ON DELETE SET NULL,
  status        TEXT NOT NULL DEFAULT 'running' CHECK (status IN
                  ('running', 'completed', 'max_steps', 'looped', 'budget_exceeded', 'aborted', 'failed', 'interrupted')),
  last_seq      INTEGER NOT NULL DEFAULT 0,  -- the seq counter; its row lock orders appends
  pins          JSONB,                       -- see "Run pins"
  answer        TEXT,
  output        JSONB,
  steps         INTEGER NOT NULL DEFAULT 0,
  tool_calls    INTEGER NOT NULL DEFAULT 0,
  tool_errors   INTEGER NOT NULL DEFAULT 0,
  usage         JSONB NOT NULL,              -- TokenUsage.Info
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at   TIMESTAMPTZ
);
CREATE INDEX run_agent   ON run (agent_id, id DESC);
CREATE INDEX run_session ON run (session_id, id);
CREATE INDEX run_parent  ON run (parent_run_id);
CREATE INDEX run_running ON run (owner) WHERE status = 'running';
ALTER TABLE session ADD FOREIGN KEY (last_run_id) REFERENCES run (id);

-- Large and rewritten every step, so kept out of the run row that lists read.
CREATE TABLE run_state (
  run_id     TEXT PRIMARY KEY REFERENCES run (id),
  checkpoint JSONB,                          -- Loop.Checkpoint, the latest only
  messages   JSONB,                          -- the full history once the run ends
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE event (
  run_id     TEXT NOT NULL REFERENCES run (id),
  seq        INTEGER NOT NULL,
  type       TEXT NOT NULL,                  -- 'tool.called', 'run.finished', …
  data       JSONB NOT NULL,                 -- Event.Info
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, seq)
);

CREATE TABLE permission_rule (
  id         TEXT PRIMARY KEY,
  agent_id   TEXT,                           -- NULL applies to every agent
  tool       TEXT NOT NULL,
  pattern    TEXT NOT NULL,
  action     TEXT NOT NULL CHECK (action = 'allow'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

Run columns replace today's `info` JSON blob, so lists, filters and the "runs today" count are plain queries.
`@xone/agent` keeps `agent_id` and `provider_id` opaque: it does not know the config tables. The builder's
migration adds those foreign keys (see below), because the builder knows both scopes.

**Appending an event** is one transaction:

```sql
UPDATE run SET last_seq = last_seq + 1 WHERE id = $run RETURNING last_seq;   -- locks the run row
INSERT INTO event (run_id, seq, type, data) VALUES ($run, $seq, $type, $data);
```

The row lock means two writers can never take the same `seq`, even from two processes.

### Configuration tables (scope `config`, owned by `@xone/builder`)

```sql
CREATE TABLE meta (
  key   TEXT PRIMARY KEY,                    -- 'first_start_import_at', 'secret_key_id'
  value TEXT NOT NULL
);

-- One row per save, publish, import or revert. The history page lists these.
CREATE TABLE config_change (
  id         TEXT PRIMARY KEY,               -- chg_…
  source     TEXT NOT NULL CHECK (source IN ('web', 'import', 'first_start', 'revert')),
  note       TEXT,
  reverts    TEXT REFERENCES config_change (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The head: what exists now and which version new runs use. IDs are unique across kinds (the prefix says the kind).
CREATE TABLE config (
  id           TEXT PRIMARY KEY,             -- 'settings' | agt_… | prv_… | mcp_… | htl_… | skl_… | inb_…
  kind         TEXT NOT NULL CHECK (kind IN
                 ('settings', 'agent', 'provider', 'mcp_server', 'http_tool', 'skill', 'instruction')),
  name         TEXT NOT NULL,                -- mirrors the body; for agents, the draft's name
  enabled      BOOLEAN NOT NULL DEFAULT true,
  live_version INTEGER,                      -- agents: the published revision, NULL until first publish
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at   TIMESTAMPTZ,                  -- soft delete: runs keep pointing at its versions
  CHECK (kind <> 'settings' OR id = 'settings')
);
CREATE UNIQUE INDEX config_name ON config (kind, lower(name)) WHERE deleted_at IS NULL;

-- Immutable bodies. Never updated, never deleted.
CREATE TABLE config_version (
  id         TEXT NOT NULL REFERENCES config (id),
  version    INTEGER NOT NULL,               -- 1, 2, 3… per id
  data       JSONB NOT NULL,                 -- contracts shape
  hash       TEXT NOT NULL,                  -- sha256 of canonical JSON
  change_id  TEXT NOT NULL REFERENCES config_change (id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id, version)
);
ALTER TABLE config ADD FOREIGN KEY (id, live_version) REFERENCES config_version (id, version)
  DEFERRABLE INITIALLY DEFERRED;
-- A test run of an unchanged draft reuses its revision instead of making a new one.
CREATE UNIQUE INDEX config_version_agent_hash ON config_version (id, hash) WHERE id LIKE 'agt\_%';
CREATE INDEX config_version_change ON config_version (change_id);

-- The editable agent draft. Only agents have one.
CREATE TABLE agent_draft (
  agent_id   TEXT PRIMARY KEY REFERENCES config (id),
  spec       JSONB NOT NULL,                 -- AgentSpec.Info, may not compile
  etag       INTEGER NOT NULL DEFAULT 1,     -- bumped on every save; If-Match compares it
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE secret (
  name       TEXT PRIMARY KEY CHECK (name ~ '^[A-Z][A-Z0-9_]*$'),  -- what ${secret:NAME} refers to
  ciphertext BYTEA NOT NULL,                 -- AES-256-GCM, the name as associated data
  iv         BYTEA NOT NULL,                 -- 12 random bytes per write
  key_id     TEXT NOT NULL,                  -- fingerprint of XONE_SECRET_KEY that sealed it
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Who uses what. Derived from bodies on every write, so it can be rebuilt at any time.
CREATE TABLE config_ref (
  from_id   TEXT NOT NULL REFERENCES config (id),
  via       TEXT NOT NULL CHECK (via IN ('live', 'draft')),
  to_id     TEXT REFERENCES config (id),
  to_secret TEXT REFERENCES secret (name) ON DELETE CASCADE,
  CHECK ((to_id IS NULL) <> (to_secret IS NULL)),
  UNIQUE NULLS NOT DISTINCT (from_id, via, to_id, to_secret)
);
CREATE INDEX config_ref_to     ON config_ref (to_id);
CREATE INDEX config_ref_secret ON config_ref (to_secret);

CREATE TABLE test_case (
  id         TEXT PRIMARY KEY,               -- tst_…
  agent_id   TEXT NOT NULL REFERENCES config (id),
  name       TEXT NOT NULL,
  task       TEXT NOT NULL,
  checks     JSONB NOT NULL,                 -- the @xone/evals check shapes
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX test_case_agent ON test_case (agent_id) WHERE deleted_at IS NULL;

CREATE TABLE eval_run (
  id            TEXT PRIMARY KEY,            -- evr_…
  agent_id      TEXT NOT NULL,
  agent_version INTEGER NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('running', 'finished', 'failed')),
  passed        INTEGER NOT NULL DEFAULT 0,
  failed        INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at   TIMESTAMPTZ,
  FOREIGN KEY (agent_id, agent_version) REFERENCES config_version (id, version)
);
CREATE INDEX eval_run_agent ON eval_run (agent_id, created_at DESC);

CREATE TABLE eval_result (
  eval_run_id  TEXT NOT NULL REFERENCES eval_run (id),
  test_case_id TEXT NOT NULL REFERENCES test_case (id),
  run_id       TEXT REFERENCES run (id),     -- open the trace of the checked run
  task         TEXT NOT NULL,                -- copies, so editing the test case does not rewrite old results
  checks       JSONB NOT NULL,               -- each check with passed and message
  passed       BOOLEAN NOT NULL,
  PRIMARY KEY (eval_run_id, test_case_id)
);

-- The builder knows both scopes, so it ties runs to the agents and versions they ran.
ALTER TABLE run ADD FOREIGN KEY (agent_id, agent_version) REFERENCES config_version (id, version);
ALTER TABLE run ADD FOREIGN KEY (provider_id) REFERENCES config (id);
ALTER TABLE session ADD FOREIGN KEY (agent_id) REFERENCES config (id);
ALTER TABLE permission_rule ADD FOREIGN KEY (agent_id) REFERENCES config (id);
```

Test cases are not versioned: a result keeps the task and checks it ran with, which is all the history needs.
`UNIQUE NULLS NOT DISTINCT` needs Postgres 15 or later; the compose file pins 17.

### Rules the tables follow

**Versions.**

- Saving a provider, MCP server, HTTP tool, skill, instruction or the settings writes version `n + 1` and points
  `live_version` at it. A save whose hash equals the live version's writes nothing.
- An agent save writes only `agent_draft`. A **freeze** (test run or publish) writes the draft as a version, or
  reuses the version with the same hash. **Publish** points `live_version` at a version.
- Enable and disable are part of the body, so they are versions too, and the history shows them.
- **Revert** of one change: for every version that change created, write a new version with the body that came
  before it (or soft-delete what the change created). The new change has `reverts` set. An import is one change, so
  it reverts in one step.
- `If-Match` carries `live_version` (or `agent_draft.etag` for drafts). The write checks it with
  `SELECT … FOR UPDATE` on the head row inside the transaction; a mismatch is `409` with the current value.

**References** (`config_ref`).

- Rebuilt for one entity in the same transaction as its write: delete its rows, insert the refs found in the body.
  Agents get `via = 'draft'` rows from the draft and `via = 'live'` rows from the published version.
- "Used by" on the secrets, providers and tools pages is one indexed query.
- Delete guard: refuse when a non-deleted entity refers to the target `via 'live'`, and list those entities.
  Draft-only references are allowed and make that draft fail to compile, which the builder shows.
- What refers to what: agent → provider, http_tool, mcp_server, skill, instruction, agent (subagents); provider,
  mcp_server, http_tool → secret; settings → provider (default model), agent (default agent).

**Deleting.** Configuration is soft-deleted (`deleted_at`), because runs pin its versions. A deleted name is free
again. Secrets are hard-deleted; nothing pins a secret value.

**IDs, not names.** Agents, skills and instructions are referred to by ID, so a rename breaks nothing (finding 5 of
`agent-builder.md`). `AgentSpec.skills` and `AgentSpec.instructions` hold `skl_…` and `inb_…` IDs; the proposal's
sketch says names. Instructions use `inb_` (instruction block) because `ins_` reads like "instance". Export writes
names, and import maps them back. Secrets stay keyed by name, because `${secret:NAME}` is written by hand.

### Run pins

When a run starts, `compile` records every versioned thing it resolved:

```json
{
  "settings": 4,
  "agt_m4x…": 7,
  "agt_m4y…": 3,
  "prv_m4z…": 2,
  "htl_m50…": 1,
  "skl_m51…": 5,
  "inb_m52…": 2
}
```

- IDs are unique across kinds, so the map is flat.
- **Recovery** compiles from `run.pins`: the agent, subagents, settings, HTTP tools, skills and instructions are the
  pinned versions. Providers and MCP servers are **connections**: recovery uses their live version, so a key or URL
  fixed since the crash takes effect. Secrets are always resolved live.
- A subagent run copies its parent's pins.
- The trace page shows the pins as links to those versions.

### Secrets

- Sealed with AES-256-GCM through WebCrypto (`crypto.subtle`, no dependency), in the server. Postgres never sees a
  plaintext or the key, so a `pg_dump` or a database admin reads only ciphertext. `pgcrypto` is not used for that
  reason.
- The secret name is the associated data, so a ciphertext copied onto another name fails to open.
- `key_id` is the first 8 bytes of `sha256(key)` in hex. On startup, if a stored `key_id` differs from the current
  key, the server reports "secrets were sealed with another key" and the setup screen asks for them again.
- The plaintext exists only inside `@xone/builder`'s `Secrets.resolve`, called at the edge that needs it (provider
  client, MCP env and headers, HTTP tool headers). `Secrets.values()` feeds the loop's redaction list.

### Instances and orphaned runs

Today `recover` asks `process.kill(pid, 0)`, which only works on the same machine. In compose the server is a
container, and later there may be more than one.

- At startup the server inserts an `instance` row and updates `heartbeat_at` every 10 seconds.
- A run is **orphaned** when `status = 'running'` and its owner's heartbeat is older than 30 seconds (or the owner
  row is gone).
- Taking one over is a compare-and-set, so two servers can never both resume it:
  `UPDATE run SET owner = $me WHERE id = $run AND owner = $old AND status = 'running' RETURNING id`.
- Instances whose heartbeat is older than a day and own no running run are deleted at startup.

### Growth

- `event` is the largest table. The `(run_id, seq)` primary key serves every read. If it ever matters, old finished
  runs can be archived by `created_at`; nothing else points at their events.
- Configuration versions are kept forever. They are small, and agent test runs reuse versions by hash.

### Migrations

| Scope    | Version | What                                                                               |
| -------- | ------- | ---------------------------------------------------------------------------------- |
| `run`    | 1       | `migration`, `instance`, `session`, `run`, `run_state`, `event`, `permission_rule` |
| `config` | 1       | All configuration, secret and eval tables, and the foreign keys onto run tables    |

The builder's migrations run after the run scope's, because they alter run tables.

**From SQLite.** The first-start import (in `@xone/builder`, the only code that still imports `bun:sqlite`) runs
when the Postgres database is empty:

1. Read `xone.json`, `.env` keys, `agents/*.md`, `skills/`, instruction files and the product's code agents, and
   write them as configuration (one change, source `first_start`).
2. If `.xone/xone.db` exists, copy its sessions, runs, events, checkpoints and saved rules. The `info` JSON is split
   into columns. `agent_id` is filled by matching the agent name to step 1; a name with no match stays NULL and
   shows as "deleted agent". `owner` is NULL and `running` runs become `interrupted`.
3. Record `first_start_import_at` in `meta`. The SQLite file is left in place, untouched.

## Engine changes for an async store

The rules in `packages/agent/AGENTS.md` that say "the store is synchronous on purpose" are replaced by these.

**The `Store` port returns promises.** The memory adapter does too, so both pass one contract suite.

**Publishing goes through a per-run queue.** `publish(runID, input)` stays a plain call for the loop and for
`Permission`, but it no longer stores and pushes in one tick. It chains a step onto that run's queue:

```ts
queue = queue.then(async () => {
  const event = await store.append(runID, input) // seq comes from the database
  push(event) // only after it is stored
})
```

- Order is the queue's order, so `seq` order and push order are the same.
- Live-only events (text deltas) go through the same queue without the store, so a delta never overtakes the
  stored event before it.
- `checkpoint` goes through the queue too, so a checkpoint never refers to events that are not stored yet.
- `close` waits for the queue to drain before it marks the run finished.
- An append that fails after the retry policy aborts the run. If the database is gone, the run stays `running` and
  becomes an orphan for the next start to resume or close.
- `Permission` registers a pending request before it publishes `permission.asked`, as today, so a reply that comes
  back before the push still finds it.

**`subscribe` buffers while it replays.**

1. Add the listener in buffering mode.
2. `await store.events(runID, after)` and emit them.
3. Emit buffered events with `seq` greater than the last replayed one, then switch to live.

An event stored during step 2 is either in the replay or in the buffer; the `seq` check drops the overlap. That is
the same guarantee as today, without relying on one tick.

**What becomes async:** `Engine.start` (handlers already answer after it), `Agent.Registry.get`, `recover`,
`listSessions`, `sessionRuns`, saved rules in `Permission`. `Engine.run` was already async.

## Layers

### Dependency graph

```mermaid
flowchart LR
  contracts["@xone/contracts"]
  agent["@xone/agent"]
  tools["@xone/tools"]
  evals["@xone/evals"]
  assistant["@xone/assistant"]
  builder["@xone/builder (new)"]
  server["apps/server"]
  web["apps/web"]
  pg[("PostgreSQL")]

  agent --> contracts
  tools --> agent
  evals --> agent
  assistant --> tools
  builder --> tools
  builder --> evals
  server --> builder
  server --> assistant
  web --> contracts
  agent -. "run store adapter" .-> pg
  builder -. "config store adapter" .-> pg
```

```text
contracts  <-  agent  <-  tools, evals  <-  assistant
                                        <-  builder
                          (builder, assistant)  <-  apps/server
contracts  <-  apps/web
```

- `@xone/builder` never imports `@xone/assistant` or any product. A product hands it **packs** and **templates**;
  `apps/server` does the handing.
- `@xone/agent` reads only the run tables. It sees configuration only through what `compile` and the engine receive:
  a catalog, a registry, `settings()`.
- Only two files build SQL: `@xone/agent/store/postgres` and `@xone/builder/config-store/postgres`. Everything else
  uses the ports, the same way only one file imports each provider SDK.

### What each layer owns

| Layer             | Owns                                                                                                                                    | Does not own                          |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| `@xone/contracts` | Every shape the web app sees, the routes, the client                                                                                    | Persistence, behavior                 |
| `@xone/agent`     | Loop, engine, ports, model adapters, `AgentSpec.compile`, `Providers`, the run store and its Postgres adapter, connecting and migrating | Config tables, secrets, files on disk |
| `@xone/tools`     | Packs with option schemas, the HTTP tool executor, the egress guard                                                                     | Which agent uses them                 |
| `@xone/evals`     | Running tasks with checks                                                                                                               | Where test cases are stored           |
| `@xone/assistant` | Its code agents as **templates**, its tools as a **pack**                                                                               | Wiring (no more `Host.load`)          |
| `@xone/builder`   | Config store, secrets, live registry, catalog, MCP connections, import and export, admin use cases                                      | HTTP, env, ports, the network bind    |
| `apps/server`     | Bootstrap env, admin token, `Host`/`Origin` checks, instance heartbeat, HTTP handlers mapping to use cases                              | Any rule about agents or config       |
| `apps/web`        | Pages and forms, client-side validation with contracts schemas, the `/api` proxy adding the token                                       | Anything secret                       |

### Modules

**`@xone/contracts`** (new files): `agent-spec.ts`, `settings.ts` (from `config.ts`, minus bootstrap fields,
`pricing`, `mcp`, `agentsDir`, `skillsDir`, `instructions`), `provider.ts`, `mcp-server.ts`, `http-tool.ts`,
`library.ts` (skill and instruction), `secret.ts` (metadata only: name, `updatedAt`, `usedBy`), `change.ts` (history
entries, versions, the `If-Match` conflict body), `catalog.ts`, `test-case.ts`, `setup.ts`, routes in `api.ts`.
`run.ts` gains `agentID`, `agentVersion`, `origin`, `pins`; `session.ts` and `permission.ts` gain `agentID`.

**`@xone/agent`** (changes only):

| Module                    | Change                                                                                                                                                                                                                                    |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `postgres.ts` (new)       | `Postgres.connect(url)` (a `Bun.SQL` pool) and `Postgres.migrate(sql, scope, steps)` under an advisory lock                                                                                                                               |
| `store.ts`                | Async port; `instance` methods (`register`, `heartbeat`, `orphans(staleAfterMs)`, `adopt` as compare-and-set)                                                                                                                             |
| `store/postgres.ts` (new) | The run store adapter. Replaces `store/sqlite.ts`, which is removed                                                                                                                                                                       |
| `engine.ts`               | Per-run publish queue, buffered `subscribe`, async `start` and `recover`, `settings()` and `redact()` inputs, records `agentID`, `agentVersion`, `origin`, `pins`. Loses `pricing`                                                        |
| `agent-spec.ts` (new)     | `AgentSpec.compile(spec, catalog, settings) → { agent, pins } \| FieldError[]`. `Catalog` is an interface (`pack`, `httpTool`, `mcp`, `model`, `hook`, `agent`, `skill`, `instruction`), each returning the thing and the version it used |
| `providers.ts` (new)      | `Providers.create({ resolveSecret })`: `(Provider.Info, model) → Model.Info`, cached per provider version, wrapped in `RetryModel`. Replaces `Host.model`                                                                                 |
| `agent.ts`                | `Info.tools` becomes tool instances; `Info.model` a `(provider, model)` key; `Registry` an async interface the builder implements                                                                                                         |
| `host.ts`                 | Shrinks to `Host.create(specs, catalog, settings, overrides)` for tests and evals: memory store, no database                                                                                                                              |
| `config.ts`               | Shrinks to `Bootstrap.load(env)`: database URL, data dir, host, port, secret key, admin token                                                                                                                                             |
| removed                   | `pricing.ts`, `store/sqlite.ts`; `agent/files.ts`, `skill.ts` loading and `instructions.ts` move to the builder's importer                                                                                                                |

**`@xone/tools`**: `pack.ts` (`Pack.define({ name, options: z.ZodType, tools(options) })`), every module exports a
pack (`Files.pack`, `Http.pack`, …), `http-tool.ts` (one executor for `HttpTool.Info`), `egress.ts` (refuse
loopback, link-local and private addresses unless allowed).

**`@xone/builder`** (new):

| Module                     | Owns                                                                                                                                                   |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `config-store.ts`          | The port and its memory adapter: `head`, `list`, `version`, `save`, `freeze`, `publish`, `remove`, `revert`, `history`, `usedBy`, drafts, secrets rows |
| `config-store/postgres.ts` | The Postgres adapter and the `config` migrations. Both adapters pass `test/config-store.test.ts`                                                       |
| `secrets.ts`               | Seal, open, `resolve(name)`, `values()` for redaction, key fingerprint check. The only place plaintext exists                                          |
| `mcp.ts`                   | Live MCP connections keyed by `(id, version)`: connect lazily, status, reconnect on a new version                                                      |
| `catalog.ts`               | Builds `AgentSpec.Catalog` from packs, the config store, MCP connections and `Providers`                                                               |
| `registry.ts`              | The live `Agent.Registry`: compiled revisions cached by `(agentID, version, pins)`, dropped on change                                                  |
| `builder.ts`               | `Builder.create({ sql, packs, templates, secretKey })` → `{ engine, admin }`. Replaces `Host.load`                                                     |
| `admin/*.ts`               | Use cases per area (`agents`, `providers`, `mcp`, `secrets`, `tools`, `library`, `settings`, `tests`). Handlers call these and nothing else            |
| `legacy-import.ts`         | First start: files, `.env` keys, code agents, and runs from the old SQLite file                                                                        |
| `transfer.ts`              | Export to a folder or zip; import with a preview, applied as one change                                                                                |

The registry's cache is per process. With one server, a write drops the cache entries it touches. If a second
server is added, every config write also sends `NOTIFY config, '<id>'` in its transaction (delivered on commit;
`Bun.SQL` supports `listen` and `notify`), and each server drops the matching cache entries. As a backstop for a
missed notification, each server also checks `max(config_change.id)` every few seconds. `api-service.md` uses the
same mechanism for run events across instances.

**`@xone/assistant`**: exports `templates()` (its agents as `AgentSpec`) and `pack` (its tools). `load` and `create`
go away.

**`apps/server`**: `main.ts` loads the bootstrap, connects and migrates, registers the instance and starts its
heartbeat, calls `Builder.create` with the assistant's pack and templates, recovers, listens on `XONE_HOST`.
`http.ts` gains the token, `Host` and `Origin` checks. One handler file per area, each a thin map to `admin.*`.
Shutdown closes MCP connections and the pool.

### Runtime wiring

```mermaid
flowchart TB
  main["apps/server main.ts"] --> boot["Bootstrap.load(env)"]
  main --> pool["Postgres.connect(XONE_DATABASE_URL) + migrate"]
  main --> b["Builder.create({ sql, packs, templates, secretKey })"]
  b --> cs["ConfigStore (postgres)"]
  b --> sec["Secrets"]
  b --> prov["Providers (@xone/agent)"]
  b --> mcp["MCP connections"]
  b --> cat["Catalog"]
  b --> reg["Agent registry (live)"]
  b --> rs["Run store (@xone/agent, postgres)"]
  b --> eng["Engine (@xone/agent)"]
  eng --> reg
  eng --> rs
  reg --> cat
  cat --> cs
  cat --> prov
  cat --> mcp
  prov --> sec
  mcp --> sec
  cs --> pool
  rs --> pool
```

### Main flows

**Save a draft.** `PUT /api/agents/:id` with `If-Match: <etag>` → `admin.agents.saveDraft` → one transaction: lock
the draft row, compare the etag, write `agent_draft`, rebuild `via 'draft'` refs, bump `config.updated_at` → compile
for field errors (not stored) → answer draft, etag and errors.

**Test the draft.** `POST /api/runs { agentID, draft: true }` → `freeze` (hash the draft; reuse or insert a version)
→ compile that version → `engine.start` with `origin 'draft'` and the pins.

**Publish.** `POST /api/agents/:id/publish { version?, note }` → freeze if no version given → compile must pass →
one transaction: set `live_version`, rebuild `via 'live'` refs, write a change → drop the registry cache entry.

**Start a run.** `await registry.get(agentID)` returns the compiled published version, compiled again if anything it
depends on changed → on errors the run is refused with them, and the agents list shows "needs attention" →
`engine.start` inserts the run with `agent_id`, `agent_version`, `pins`, owner = this instance, and reads
`settings()` once.

**Edit a provider.** `PUT /api/providers/:id` → new version → `Providers` builds new clients for new runs; running
runs keep theirs → registry entries whose pins include that provider recompile on next use.

**Restart.** Register the instance → `engine.recover` finds runs whose owner's heartbeat is stale → adopts each with
compare-and-set → the registry compiles from `run.pins` (connections live) and the run continues from its
checkpoint.

## Operations

**Bootstrap env** (adds one row to the table in `agent-builder.md`):

| Env                 | Default                                    | Why it cannot live in the database |
| ------------------- | ------------------------------------------ | ---------------------------------- |
| `XONE_DATABASE_URL` | `postgres://xone:xone@127.0.0.1:5432/xone` | It is how the database is found    |

`XONE_DATA_DIR` stays: it holds the generated secret key and admin token, and the workspace defaults. The database
password lives in `.env` with the other bootstrap values.

**Docker compose** gains:

```yaml
postgres:
  image: postgres:17
  environment:
    POSTGRES_USER: xone
    POSTGRES_PASSWORD: ${XONE_DB_PASSWORD:?set XONE_DB_PASSWORD in .env}
    POSTGRES_DB: xone
  volumes:
    - xone-pg:/var/lib/postgresql/data
  ports:
    - "127.0.0.1:${XONE_DB_PORT:-5432}:5432" # for local `bun run dev`; never on every interface
  healthcheck:
    test: ["CMD-SHELL", "pg_isready -U xone"]
    interval: 2s
```

`server` gets `XONE_DATABASE_URL: postgres://xone:${XONE_DB_PASSWORD}@postgres:5432/xone` and
`depends_on: postgres: condition: service_healthy`. For local development without Docker for the apps,
`docker compose up -d postgres` and then `bun run dev`.

**Tests.**

- Unit and engine tests use the memory adapters, as today. Evals use the memory store and never touch Postgres.
- The store contract suites (`packages/agent/test/store.test.ts`, `packages/builder/test/config-store.test.ts`) run
  against memory and Postgres.
- Postgres tests read `XONE_TEST_DATABASE_URL`. The helper migrates a template database once per process, then each
  test file gets `CREATE DATABASE xone_t_<id> TEMPLATE xone_template`, dropped by `await using`. That is fast and
  keeps tests apart.
- Without `XONE_TEST_DATABASE_URL`, the Postgres half of the suite is skipped with a printed notice; with `CI=true`
  it fails instead. `bun run test` does not start Postgres by itself.

**Backups.** `pg_dump` for everything. The web app's export still covers configuration as readable files. A dump
holds secrets only as ciphertext; without `XONE_SECRET_KEY` they are lost, the rest restores.

## Where this differs from `agent-builder.md`

| Proposal                                                         | Here                                                   | Why                                                                         |
| ---------------------------------------------------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------- |
| SQLite, `.xone/xone.db`                                          | PostgreSQL only; SQLite read once by the importer      | Decided; no second SQL adapter to keep in step                              |
| Stores synchronous, so `Engine.start` and `Registry.get` stay so | Async store, per-run publish queue, buffered subscribe | A Postgres client is async; the queue keeps "stored, then pushed, in order" |
| Run owner is a pid                                               | `instance` rows with a heartbeat                       | The server runs in a container; a pid check only works on one machine       |
| Stores in `@xone/agent`                                          | Config stores in new `@xone/builder`                   | Test runs need `evals`, HTTP tools need `tools`; `agent` may import neither |
| A table per kind plus `config_history` and settings history      | `config` + `config_version` + `config_change` for all  | One history, one revert, one pin format, one contract suite instead of six  |
| `agent_revisions.published_at` marks the published one           | `config.live_version`                                  | Exactly one published revision, enforced by the shape                       |
| Runs pin agent, subagents, settings                              | Runs pin everything compile resolved                   | Same cost with one version table; recovery and traces become exact          |
| Skills and instructions keyed by name                            | By ID                                                  | Same reason agents moved to IDs: renames                                    |
| MCP refs `con_…`                                                 | `mcp_…`                                                | Matches the kind                                                            |
| `eval_runs.results JSON`                                         | `eval_run` + `eval_result` with `run_id`               | Each result links to the trace of the run it checked                        |
| Plural table names                                               | Singular                                               | Matches today's `run`, `event`, `session`                                   |

When this lands, these docs change with it:

- `agent-builder.md`: Storage, bootstrap and package sections point here.
- `AGENTS.md`: the store contract suite runs against the memory and the **Postgres** adapter; the adapter example
  becomes `@xone/agent/store/postgres`; Postgres tests need `XONE_TEST_DATABASE_URL`.
- `packages/agent/AGENTS.md`: drop the synchronous-store rules and the `store/sqlite.ts` row; add the publish queue,
  buffered `subscribe` and instance heartbeat rules.
- `README.md`: runs live in Postgres; `docker compose up -d postgres` before `bun run dev`.

## Open questions

1. **Connections live on recovery.** Recovery uses the live provider and MCP versions, not the pinned ones. A model
   ID removed from a provider would then fail a resumed run. Live seems better; confirm.
2. **Should the loop wait for each event to be stored?** The queue lets the loop go on while an event is written.
   Waiting is simpler to reason about and costs about one round trip per event (around a millisecond locally). The
   queue is proposed because a slow database would otherwise slow every step.
3. **One package or two.** `@xone/builder` could be split into a store package and an admin package. Not worth it
   until something other than `apps/server` needs the store.
