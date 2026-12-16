# Proposal: an agent builder platform

Status: design, nothing built.

## Goal

One admin configures **everything** from the web app: agents, tools, models, MCP servers, secrets, skills,
instructions, permission policy and platform settings. No file edit and no restart is needed for any of it. The server
runs whatever the admin has saved or published.

## Decided

- **One admin, on a local server.** No login screen, no roles, no per-user data. But the admin API can start MCP
  commands and read every prompt, so "local" is enforced, not assumed (see Review, finding 1):
  - Server and web bind to `127.0.0.1` (today `Bun.serve` gets no `hostname`, and `docker-compose.yml` publishes both
    ports on every interface).
  - The server requires an **admin token** on every `/api/*` request. It is generated on first start into the data
    dir; the web app's `/api` proxy adds it server-side, so the browser never handles it.
  - The server rejects requests whose `Host` is not the bound host or whose `Origin` is not the web app (DNS rebinding
    and cross-site requests from other pages in the same browser).
  - Agents' outbound HTTP (`http_fetch`, HTTP tools) refuses loopback and private addresses by default, so an agent
    cannot call the admin API and reconfigure itself.
- **The database is the source of truth.** `xone.json`, `agents/*.md`, `skills/` and instruction files stop being
  read at run time. On the first start they are **imported once** into the database (so this repo's current setup
  carries over), and the web app can **export** the whole setup back to files for backup or git.
- **No pricing.** The platform does not track money. `pricing` in `xone.json`, `Pricing.cost`
  (`packages/agent/src/pricing.ts`), the `maxCostUsd` budget and the `"cost"` limit of `budget.exceeded` are removed.
  Token usage is still recorded per run and `budget.maxTokens` still ends a run.
- **Changes apply without a restart.** Each run pins the settings and agent version it started with; a change affects
  runs started after it. Nothing running changes under its feet.
- **Every change is versioned.** Agents have a draft and immutable revisions, one of them published; settings, providers, MCP servers, skills and policy
  keep a change history with a revert button. Runs record what they ran with.

## The bootstrap: the only things outside the web app

Something has to exist before the database can be opened. This is the whole list, read from env at startup:

| Env                | Default     | Why it cannot live in the database                                                 |
| ------------------ | ----------- | ---------------------------------------------------------------------------------- |
| `XONE_DATA_DIR`    | `.xone`     | Where the database is                                                              |
| `XONE_HOST`        | `127.0.0.1` | Safety: the server must not open itself to the network from a saved setting        |
| `XONE_PORT`        | `3001`      | The web app must find the server before it can read settings                       |
| `XONE_SECRET_KEY`  | generated   | Encrypts secrets at rest (see Secrets). Generated into the data dir if unset       |
| `XONE_ADMIN_TOKEN` | generated   | Guards the admin API. Generated into the data dir if unset; the web proxy reads it |

`OPENAI_API_KEY` stops being required at startup: a fresh install starts with no model, and the web app opens on a
setup screen ("add a provider") instead of the server refusing to start.

## What becomes configurable, and where it lives

| Area                         | Today                                                                                                                    | Builder                                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| Agents                       | Code, `agents/*.md`                                                                                                      | `agents` + `agent_revisions` tables. Code agents become **templates**                  |
| Model providers and models   | `OPENAI_*` env, `model` in `xone.json`                                                                                   | `providers` (type `openai` or `anthropic`, base URL, key, models); many of each        |
| Default model                | `model` / `MODEL`                                                                                                        | Settings                                                                               |
| Secrets                      | `.env`                                                                                                                   | `secrets` table, encrypted, write-only from the web app                                |
| MCP servers                  | `mcp` in `xone.json`                                                                                                     | `mcp_servers` (command or URL, env/headers with secret refs), connect/test/reconnect   |
| Tool packs and their options | Fixed in code (`Assistant.product`)                                                                                      | Per agent `ToolRef` options; pack defaults in settings                                 |
| Custom tools                 | Code only                                                                                                                | **Toolboxes**, including HTTP tools defined in the web app (see Tools)                |
| Skills                       | `skills/` folder                                                                                                         | `skills` table, edited in the web app                                                  |
| Instructions (`AGENTS.md`)   | Files listed in `xone.json`                                                                                              | `instructions` table: named blocks an agent includes                                   |
| Permission policy (ceiling)  | `permission` in `xone.json`                                                                                              | Settings → Policy                                                                      |
| Saved approvals              | Store, list/forget in the console                                                                                        | Same, plus add/edit by hand                                                            |
| Engine behavior              | `xone.json`: retry, compaction, `toolOutputMaxChars`, `repeatLimit`, `permissionTimeoutSeconds`, `maxTokens`, `maxSteps` | Settings, with per-agent overrides where it makes sense                                |
| Pricing                      | `pricing` in `xone.json`, `maxCostUsd`                                                                                   | **Removed** (see Decided). Token budgets stay                                          |
| Workspace folder             | `workspace` in `xone.json`                                                                                               | Settings (default) and per agent (`files` pack option)                                 |
| Default agent                | `defaultAgent`                                                                                                           | Settings                                                                               |
| Hooks                        | Code                                                                                                                     | Presets with options per agent (plan mode, trace, approval rules). New kinds need code |
| Evals                        | Code (`@xone/evals`)                                                                                                     | Test cases per agent, run from the web app                                             |

What still needs code, honestly: **new tool packs that are not HTTP calls or MCP**, and **new hook kinds**. Both are
behavior, not configuration. Everything that configures them is in the web app.

## Core decisions

### 1. `AgentSpec`: the agent as pure data, in `@xone/contracts`

A JSON-serializable definition that the web app edits, the server stores and the engine compiles
(`packages/contracts/src/agent-spec.ts`, since web and server both need it).

```ts
AgentSpec.Info = {
  id: "agt_…",                  // stable; `name` can be renamed
  name: "researcher",            // unique, used by `task` delegation and runs
  description: string,
  prompt: string,
  model: { provider: "prv_…", id: "gpt-4.1-mini", maxTokens?, temperature? } | null, // null = settings default
  tools: ToolRef[],              // { pack: "files", ... } | { toolbox: "tbx_…", tools?: [...] } | { mcp: "con_…", tools?: [...] }
  subagents: string[],
  permission: Permission.Ruleset,  // capped by the policy ceiling
  limits: { maxSteps?, repeatLimit?, toolOutputMaxChars?, budget?: { maxTokens? } }, // unset = settings
  mode: "primary" | "subagent" | "all",
  output: { description?, schema: JSONSchema } | null,
  hooks: HookRef[],              // { kind: "plan_mode" } | { kind: "trace" } | …
  skills: string[] | "*",
  instructions: string[],        // instruction block names, prepended in order
  starters: string[],
}
```

Output schemas are JSON Schema (the engine already sends JSON Schema to the model). `compile` turns them into the
validator with Zod's own `z.fromJSONSchema` (Zod 4.6.7, no new dependency), limited to the strict-mode subset (see
Answered questions, 1).

### 2. `AgentSpec.compile`: spec → `Agent.Info`, in `@xone/agent`

`AgentSpec.compile(spec, catalog, settings) → Agent.Info | FieldError[]`. It resolves tool refs into **tool
instances**, not names: today `Agent.Info.tools` is a list of names selected from one shared pool, which cannot hold
two `files` tools on different folders or two HTTP tools with the same name. The engine runs the tools the compiled
agent carries; the shared pool remains only as the catalog. It also resolves
the model against providers, hooks against presets, applies settings defaults, and builds the output validator. The
startup checks in `Engine.create` (`tools.select`, `modelFor`, `checkSubagents`) move here and return errors per
field for the form, instead of throwing at startup. The template importer and the file importer produce specs too, so
there is one path from definition to engine.

### 3. Settings: a live, versioned snapshot

`Config.Info` (today's `xone.json` schema) becomes `Settings.Info` in contracts, minus the bootstrap fields and the
parts that became their own tables (agents, MCP, skills, instructions). It is stored as one JSON row with a history.

- `Settings.Info` is validated with the same Zod schema on save (boundary rule), so a bad value is a 400 with field
  paths, never a broken server.
- The engine takes `settings: () => Settings.Info` instead of fixed numbers. Most of these are already read per run
  (`PermissionPolicy.merge(options.ruleset, …)`, `compaction`, `toolOutputMaxChars`, `repeatLimit`), so the
  change is small. Each run reads the snapshot once at start and keeps it, like checkpoints keep messages.
- `Permission.create` gets the timeout per request instead of once.
- `Run.Info` gains `settingsVersion`, `agentID`, `agentRevision`.

### 4. Model providers: many, each of type `openai` or `anthropic`

A provider is one endpoint with one key. There can be any number of them: OpenAI itself, Azure or another
OpenAI-compatible gateway, OpenRouter, a local Ollama or vLLM, Anthropic, an Anthropic-compatible proxy. Only two
**types** exist, because there are two wire formats and one adapter for each, and both adapters already take
`apiKey`, `baseURL`, `model` and `maxTokens` (`model/openai.ts`, `model/anthropic.ts`). No adapter changes for the
basics.

```ts
Provider.Info = {
  id: "prv_…",
  name: "OpenRouter",                     // unique, shown in pickers
  type: "openai" | "anthropic",           // which adapter; openai = any Chat Completions compatible API
  baseURL: string | null,                 // null = the official endpoint of the type
  key: { secret: "PROVIDER_OPENROUTER_KEY" } | null,  // null for local servers that need none
  headers: Record<string, string>,        // extra headers; values may use ${secret:NAME}
  models: [{ id: "anthropic/claude-sonnet-5-5", label?: string, maxTokens?: number, enabled: boolean }],
  retry: { attempts?, baseMs?, maxMs? },  // unset = settings
  enabled: boolean,
}
```

- **The key**: the provider form has a write-only API key field. Saving it stores the value as a secret named after
  the provider (or links an existing secret). The form shows "set, updated 3 days ago", never the value.
- **Models**: entered by hand, or **"Fetch models"**, which calls the provider's model list (`GET /models` on both
  types) and lets the admin tick the ones to offer. Local servers often lack the list, so typing an ID always works.
  Only enabled models appear in the agent's model picker, grouped by provider.
- **Test**: `POST /api/providers/:id/test { model }` sends one tiny request and reports latency or the provider's
  error (bad key, wrong URL, unknown model), mapped through the existing `Model.Error` reasons.
- **References**: agents store `{ provider: id, id: model }`; the settings' default model is the same shape. Runs
  record `providerID` next to `model`, so a trace says which endpoint answered.
- **Runtime**: a `Providers` registry in `@xone/agent` builds `Model.Info` per `(provider, model)` on first use with
  `OpenAIModel.create` or `AnthropicModel.create`, wrapped in `RetryModel`, and caches it. Editing a provider or its
  key drops its cached clients; running runs keep the client they started with. This replaces `Host.model(config)`
  and fills `Engine.Options.models`, which exists but is never filled today. `Agent.Info.model` becomes a
  `(provider, model)` key instead of a plain string.
- **Removal**: a provider used by a published agent or by the default model cannot be deleted, only disabled. The
  error lists the agents. Disabling one makes those agents "needs attention" (Review, finding 6).
- **First start**: `OPENAI_API_KEY` and `OPENAI_BASE_URL` (and `ANTHROPIC_API_KEY` if set) become providers named
  "OpenAI" and "Anthropic", and `model` / `MODEL` becomes the default model.
- **OpenAI-compatible differences**: some gateways reject `stream_options` or strict tool schemas. A provider gets
  two switches, `streaming` and `strictTools` (both on by default), passed to the adapter. That is the only adapter
  change, and it is added when a real provider needs it.

### MCP servers, managed live

- Command + args + env, or URL + headers, with secret refs in values (`${secret:GITHUB_TOKEN}`).
- The server connects lazily (`McpTools.lazy` exists), shows status and the tool list, and reconnects on edit. MCP
  tool descriptions stay third-party data: never copied into prompts (existing rule).

### 5. Secrets: encrypted in the database, write-only

This replaces the project rule "secrets go in `.env` only", which `AGENTS.md` must say once this lands.

- `secrets(name, ciphertext, updated_at)`, AES-GCM with `XONE_SECRET_KEY`. The web app can set, replace and delete a
  secret and sees only its name, when it changed, and which providers and MCP servers use it. **A value is never sent back.**
- Secrets are resolved only inside the server, at the edge that needs them (model client, MCP env/headers, HTTP
  tool headers). They never enter prompts, run records or exports.
- An API can echo a header back, so the loop **redacts every known secret value** from tool output before the model,
  the events or traces see it.
- What encryption buys, honestly: the key is generated next to the database by default, so it protects a copied
  database file, not a copied data folder. Setting `XONE_SECRET_KEY` from outside the folder (env, OS keychain)
  protects both. A backup without the key loses the secrets, not the rest.
- On first start, `OPENAI_API_KEY` and friends found in `.env` are imported as secrets, so the current setup keeps
  working. After that `.env` needs only the bootstrap.

### 6. Tools: a visible catalog, configurable packs and toolboxes

- **Catalog**: `GET /api/catalog/tools` lists every tool with name, description, JSON Schema parameters, `readOnly`,
  source (pack, MCP server, HTTP tool) and what permission patterns match on.
- **Packs with options**: `@xone/tools` modules and product tools (expense, weather) register as packs with an options
  schema (`files`: workspace folder; `http`: allowed hosts; `memory`: store file). The builder renders the options
  form from that schema. A pack is instantiated per `(pack, options)`, so two agents can have `files` on different
  folders.
- **Toolboxes** defined in the web app: reusable, versioned collections of native pack bindings, HTTP/API operations and
  selected MCP tools. Phase 1 implements an API source with a fixed base URL, operation schemas, secret references,
  response projection, risk metadata and one generic executor in `@xone/tools`. Agents select a toolbox version and all or
  some of its operations. See [studio-tools.md](studio-tools.md).
- **Egress guard**: `http_fetch` and HTTP tools resolve the host and refuse loopback, link-local and private ranges
  unless the tool's options allow a host explicitly. Today `http_fetch` with no `allowHosts` reaches any host,
  including `127.0.0.1:3001`.

### 7. Permission policy is a ceiling

Today agent rules win over the base ruleset for the keys they set. Settings → Policy becomes a ceiling instead:
effective rules are `PermissionPolicy.strictest(policy, agent)`, the function subagents already use. With one admin
this guards against mistakes (one `"*": "allow"` should not open `write_file` everywhere), not against other people.
Known gap: `strictest` errs strict on overlapping pattern maps.

### 8. Agent drafts, revisions and a live registry

- Each agent has one editable draft. Every run, test runs included, uses an **immutable revision**: a test run
  freezes the draft as an unpublished revision (deduplicated by content hash), and publishing marks a revision as
  the agent's published one. A run therefore always points at a spec that cannot change, which recovery needs:
  `Engine.recover` resumes orphaned runs with `options.agents.get(info.agent)` today, and would otherwise resume a
  draft test run with whatever the draft has become.
- References use **IDs, not names**: subagents, sessions, saved approvals and runs store `agentID` (they store the
  name today). Renaming an agent then breaks nothing.
- A live `Agent.Registry` backed by the store, with a cache of compiled revisions. The engine already looks agents up
  per run; startup validation moves into `compile`.
- A run pins its agent revision, its subagents' published revisions and the settings version when it starts. Recovery
  resumes with exactly those.
- Something an agent uses can disappear after publish (an MCP tool, a deleted HTTP tool, a disabled provider or model). The pinned
  revision is compiled again when a run starts; on failure the run is refused with the compile errors, and the agents
  list marks the agent "needs attention".
- Saves send the revision they edited (`If-Match`), so two tabs cannot silently overwrite each other.

## Storage

Same `.xone/xone.db`, through ports in `@xone/agent` with a memory and a SQLite adapter each, and a contract suite
that runs against both (project rule). These stores are **synchronous** like the run store: `bun:sqlite` is
synchronous anyway, and `Engine.start` and `Agent.Registry.get` are synchronous and must stay so.

```text
settings(version, info JSON, changed_at, note)                 -- history; the latest row is live
agents(id, name UNIQUE, draft JSON, created_at, updated_at, archived_at)
agent_revisions(agent_id, revision, spec JSON, hash, created_at, published_at NULL, note)
providers(id, name UNIQUE, type 'openai'|'anthropic', config JSON, enabled, updated_at)   -- secret refs only
mcp_servers(id, name UNIQUE, config JSON, enabled, updated_at)                             -- secret refs only
   config_history(kind, id, version, config JSON, changed_at)                                 -- providers and MCP servers
   secrets(name PRIMARY KEY, ciphertext, nonce, updated_at)
   config(kind='toolbox', id, head_version, ...)
   config_version(kind='toolbox', id, version, spec JSON, hash, status, created_at, published_at)
   tool_definition_snapshot(toolbox_id, version, tool_name, definition JSON, hash)
   toolbox_test(id, toolbox_id, version, operation, input JSON, result JSON, passed, created_at)
skills(name PRIMARY KEY, body, updated_at)
instructions(name PRIMARY KEY, body, updated_at)
test_cases(id, agent_id, task, checks JSON)
eval_runs(id, agent_id, agent_revision, results JSON, created_at)
```

## HTTP API (contracts first: `packages/contracts/src/api.ts`)

| Route                                                      | Purpose                                                          |
| ---------------------------------------------------------- | ---------------------------------------------------------------- |
| `GET /api/setup`                                           | What is missing (no provider, no agent) for the setup screen     |
| `GET/PUT /api/settings`, `GET …/history`, `POST …/revert`  | Platform settings and policy                                     |
| `GET/POST /api/agents`, `GET/PUT/DELETE …/:agentID`        | Agents and drafts                                                |
| `POST /api/agents/:agentID/validate` / `…/publish`         | Compile; mark a revision published                               |
| `GET /api/agents/:agentID/revisions[/:revision]`           | History and diff                                                 |
| `GET /api/templates`, `POST /api/agents/from-template`     | Code agents (assistant, expense) as starting points              |
| `GET/POST/PUT/DELETE /api/providers…`                      | Model providers (type, base URL, key, headers, models)           |
| `POST /api/providers/:id/models/fetch`, `…/test`           | List the provider's models; one test request                     |
| `GET/POST/PUT/DELETE /api/mcp-servers…`, `POST …/:id/test` | MCP servers; status; tool list                                   |
| `GET /api/secrets`, `PUT/DELETE /api/secrets/:name`        | Names and metadata only; `PUT` takes a value, nothing returns it |
| `GET/POST/PUT/DELETE /api/toolboxes…`                      | Toolboxes and drafts                                             |
| `POST /api/toolboxes/:id/validate`, `/test`, `/publish`     | Validate, test and publish a toolbox version                     |
| `GET /api/toolboxes/:id/versions`, `POST …/rollback`        | Version history and rollback                                     |
| `GET/PUT/DELETE /api/skills…`, `/api/instructions…`        | Markdown libraries                                               |
| `GET /api/catalog/tools` / `models` / `hooks` / `packs`    | What the forms can pick from, with option schemas                |
| `POST /api/runs` `{ task, agentID, draft? }`               | Existing; `draft: true` freezes the draft and runs it            |
| `GET/POST /api/agents/:agentID/tests`, `POST …/tests/run`  | Test cases and eval runs                                         |
| `GET /api/export`, `POST /api/import`                      | Whole setup as files (no secret values); import with preview     |

## Web app

```text
/setup            First run: add a provider (type, URL, key), pick a default model, create the first agent from a template
/                 Agents list: name, model, last published, runs today; New agent
/agents/:id       Builder. Left: Prompt | Tools | Model & limits | Permissions | Subagents | Output | Hooks & skills | Tests
                  Right: test pane (the existing run console on the draft)
                  Header: draft/published, Validate, Publish (note), revisions, diff
/agents/:id/runs  Run history for the agent
/run/:agent       End-user console on the published version (today's page)
/providers        Providers: type, base URL, key status, models (fetch, enable), test; default model
/mcp              MCP servers: status, test, tools
/secrets          Names, set/replace/delete, used by
/tools            Toolboxes (editor, test and versions), native packs, MCP tools (read-only list)
/library          Skills and instruction blocks
/settings         Defaults, engine behavior, policy ceiling, saved approvals, history and revert, import/export
```

The existing `modules/agent` (run-state fold, trace, approvals) is reused for the test pane and the console. Forms
validate with the contracts schemas on the client and show the server's compile errors per field. Option forms for
packs, hooks and HTTP tools are rendered from their JSON Schemas.

## Changes to the codebase, by package

- **contracts**: `agent-spec.ts`, `settings.ts` (from `config.ts`, without `pricing`), `provider.ts`, `mcp-server.ts`, `secret.ts`,
  `http-tool.ts`, `catalog.ts`, routes in `api.ts`; `Run.Info` gains `agentID`, `agentRevision`, `settingsVersion`;
  `budget.exceeded` loses the `"cost"` limit (and `run-state.ts` with it).
- **agent**: remove `pricing.ts`, `Engine.Options.pricing` and `Budget.maxCostUsd`; `AgentSpec.compile`; stores (settings, agents, providers, MCP servers, secrets, libraries) with SQLite adapters;
  live registry; `Providers` registry (replaces `Host.model`); engine takes `settings()`; `Host` builds from stores instead of
  `Config.Resolved`; `Config.load` shrinks to the bootstrap; importers from `xone.json`, `agents/*.md`, `skills/`.
- **tools**: packs with options schemas; HTTP tool executor.
- **assistant**: its agents become templates, its tools a pack. Nothing else.
- **server**: new handlers, `hostname` from `XONE_HOST`, first-start import, no `OPENAI_API_KEY` requirement.
- **web**: the pages above.
- **AGENTS.md / README**: the secrets rule, `xone.json` as import/export only, the bootstrap env.

## Phases

Vertical slices, so the web app is usable from the first one instead of waiting for every backend piece.

1. **Lock down and clean up.** Localhost bind (server and compose), admin token, `Host`/`Origin` checks, egress
   guard on `http_fetch`, remove pricing. Small, and needed before the API can start commands.
2. **Agents end to end.** `AgentSpec`, `compile` with tool instances, agent store with revisions (memory + SQLite,
   contract suite), live registry, IDs instead of names in runs/sessions/approvals, first-start import of
   `agents/*.md` and code agents as templates, agent routes, and the web agents list + builder + test pane. Tools
   are the existing packs with default options; models still come from the current config.
3. **Models, secrets, settings.** Encrypted secrets with redaction, providers (many, `openai` and `anthropic`), settings store with history,
   engine reads `settings()`, setup screen, first-start import of `xone.json` and `.env`. Web pages for each.
4. **Tools.** Pack options, versioned toolboxes with an API source, MCP servers with hot reload, catalog routes and the
   policy ceiling. Web tools and MCP pages.
5. **Library, evals, export.** Skills and instruction blocks, test cases and eval runs, export/import.

Each phase ships on its own and keeps `bun run check` / `bun run test` green. Evals and tests keep building engines
from in-memory specs and settings (`Host.create`), so cassettes never depend on the database.

## Review: problems found and how the design handles them

Checked against the code on 2026-12-14.

1. **An unauthenticated local admin API is not safe.** It can start MCP commands (code execution), and `http_fetch`
   with no `allowHosts` can reach `127.0.0.1:3001`, so a prompt-injected agent could rewrite its own policy. Any web
   page in the admin's browser could also reach it (DNS rebinding). Compose publishes both ports on all interfaces.
   → Admin token, `Host`/`Origin` checks, localhost binds, egress guard (Decided; phase 1).
2. **Tools as names from one pool cannot hold per-agent options.** Two agents with `files` on different folders, or
   two HTTP tools with one name, collide in `Tool.registry`. → `compile` produces tool instances (decision 2).
3. **Draft test runs pointed at a moving target.** `Engine.recover` looks agents up by name, so a resumed run would
   use whatever the draft or the agent has become. → Immutable revisions for every run; runs pin agent, subagent and
   settings revisions (decision 8).
4. **Async stores would not fit.** `Engine.start` and `Agent.Registry.get` are synchronous. → Stores stay
   synchronous (Storage).
5. **Names as references break on rename.** Sessions, saved approvals and runs key on the agent name. → IDs.
6. **Published agents can break later** when an MCP tool, HTTP tool, provider or model goes away. → Recompile at run
   start, refuse with errors, "needs attention" in the list.
7. **Secrets can leak through tool output**, and a key next to the database protects little. → Redaction; honest
   note on where to keep the key.
8. **Lost edits** with two tabs open. → `If-Match` on saves.
9. **The original phasing left the web app for last.** → Vertical slices.

Not changed, and worth knowing:

- The policy ceiling uses `PermissionPolicy.strictest`, which errs strict on overlapping pattern maps
  (known gap). An allow in the agent may show as ask.
- `/api/chat` (tool-less chat) keeps using the settings' default model.
- This is a large change to `Host` and `Config`. Phase 2 is the biggest; it can be split at the web builder if needed.

## Answered questions

1. **Output schema validation: `z.fromJSONSchema`, strict-mode subset only.**
   - The installed Zod (4.6.7) has `z.fromJSONSchema`, so no validator dependency is needed. Zod marks it
     semi-experimental, so the builder only accepts what OpenAI strict mode accepts anyway: objects with every
     property required and `additionalProperties: false`, string, number, integer, boolean, `enum`, arrays and nested
     objects, `null` unions for optional values. No `$ref`, `oneOf`, `not` or formats.
   - `compile` checks the subset first (field errors for the form), then calls `fromJSONSchema`. Tests cover each
     supported construct, so a Zod upgrade that changes behavior fails a test instead of a run.
   - The builder's Output tab is a field editor (name, type, description, required) that writes this JSON Schema,
     with a raw JSON view for pasting.
2. **Export: a folder of readable files, written to disk or downloaded as a zip.**
   - Layout, made for git diffs (prompts as markdown, the rest as JSON):

     ```text
     xone-export/
       settings.json                     settings and policy ceiling
       providers.json                    providers and models, secret names only
       mcp-servers.json                  MCP servers, secret names only
       agents/<name>/agent.json          AgentSpec without the prompt, published revision
       agents/<name>/prompt.md
       http-tools/<name>.json
       skills/<name>.md
       instructions/<name>.md
     ```

   - **Never secret values.** `providers.json` and `mcp-servers.json` list the secret names they need; import reports the missing ones.
   - Export targets: download a zip, or write to a folder on the server's disk (useful locally: point it at the repo
     and commit). Import takes the same folder or zip and shows a preview (added, changed, removed) before applying.
     Every applied import is one entry in each history, so it can be reverted.
   - The first-start import still reads today's formats (`xone.json`, `agents/*.md`, `skills/`); export writes only
     the new one.
3. **Port and host stay in env; the web app shows them read-only.**
   - Host is the setting that exposes the unauthenticated-by-login admin API to the network. Changing it should take
     a deliberate edit outside the app, not one click inside it.
   - A port change from the web would need the server to restart itself (a supervisor it does not have), and the web
     app's proxy finds the server through `XONE_SERVER_URL`, which Docker fixes at build time.
   - The settings page shows host, port and data folder with a note on which env value sets each.
