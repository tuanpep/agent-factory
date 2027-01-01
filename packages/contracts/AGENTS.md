# @xone/contracts

Everything the browser and the server agree on: Zod schemas, the route table and a typed client. No behavior beyond
parsing and framing.

## Rules

- Browser-safe only. No `node:*`, no `Bun.*`, no filesystem, no env. It must run in a browser bundle.
- Depends on `zod` only. Imports no other `@xone/*` package.
- Adding an event type to `src/event.ts` requires handling it in `packages/contracts/src/run-timeline.ts`. Name
  it `<domain>.<fact>`.
- A new route goes in `src/api.ts` first. The server handler and the client method read it from there.
- Schemas are the source of types: `export type Info = z.infer<typeof Info>`.

## Modules

| Module                 | Owns                                                                                                                                                                                            |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `event.ts`             | `Event.Info`, the union of everything a run reports. `Event.Input` is it without `runID`, `seq`, `time`. `applyWaiting` and `phase` fold the lifecycle.                                         |
| `provider-switch.ts`   | Approved provider pairs, evidence, threshold, data destinations and an agent's opt-in.                                                                                                          |
| `run.ts`               | `Run.Info`, `Run.Status`, `Run.StopReason`, `Run.CreateInput`.                                                                                                                                  |
| `run-audit.ts`         | `RunAudit.Info`: a run explained for audit, without inputs or payloads.                                                                                                                         |
| `run-fact.ts`          | `RunFact.Info`: what is kept of a finished run after its chat is deleted.                                                                                                                       |
| `evaluation.ts`        | `Evaluation.Policy`, `Info`, `Report`, `Consent`: sampled scoring of delivered runs.                                                                                                            |
| `artifact.ts`          | `Artifact.Info`: metadata returned for a ready run artifact.                                                                                                                                    |
| `session.ts`           | `Session.Info`, `Session.CreateInput`, `UpdateInput`, `ListQuery`, `Page`.                                                                                                                      |
| `task-list.ts`         | `TaskList.Value`, `Info`: a session's objective and ordered items, with their limits.                                                                                                           |
| `spend.ts`             | `Spend.limits`, `payingTeam` and `total`: which spending limits hold a run and what counts, shared by the engine and the report; `Spend.Report`.                                                |
| `search.ts`            | `Search.Query`, `Search.Result`: matching conversations, agents and files for the sidebar search.                                                                                               |
| `permission.ts`        | `Action`, `Ruleset`, `Request`, `Reply` (`once`, `always`, `reject`), `ReplyInput`, `SavedRule`.                                                                                                |
| `inbox.ts`             | `Inbox.Info`, `Query`, `Page`, `Count`: a person's pointer to a wait, approval or finished run, with read state and no message text.                                                            |
| `preferences.ts`       | `Info`, `UpdateInput`: per-install Chat preferences such as pinned agents.                                                                                                                      |
| `provider.ts`          | `Info`, `Input`, `CreateInput`, `UpdateInput`, `FieldError`: Studio-managed model providers with write-only API keys.                                                                           |
| `settings.ts`          | `Settings.Info`: persisted platform behavior settings, including registry env allowlist and egress approvals.                                                                                   |
| `toolbox.ts`           | `Toolbox.Spec`, API and native sources, HTTP operation, composites, `NATIVE_TOOLS`/`NativeTool`, versions, snapshots, tests, `ToolPin`, `FieldError`, `Conflict`.                               |
| `agent.ts`             | `Agent.Mode`, `Agent.Summary`: what clients may know about an agent.                                                                                                                            |
| `agent-record.ts`      | `AgentRecord.Info`: owner, purpose, tier and status stored beside an agent.                                                                                                                     |
| `agent-plugin.ts`      | Agent Plugins 1.1.0 `plugin.json`, `mcp.json`, `hooks.json` and skill rules, and the report of what a package holds, breaks or has that we skip, and its import shapes.                         |
| `agent-release.ts`     | Release policy, comparison report and label movement history.                                                                                                                                   |
| `channel.ts`           | Messaging channel bindings, signed events, outbound messages and single-use actions.                                                                                                            |
| `integration.ts`       | Integration bindings, the request ID header and the scoped status of a bound run.                                                                                                               |
| `agent-spec.ts`        | `AgentSpec.Info`: an agent as data. `McpRef`, `ToolboxRef`, `ToolRef`, `Limits`, `Input`, `FieldError`, `Detail`.                                                                               |
| `release.ts`           | `Release.Manifest`, `Summary`, `Info`: what one published agent version resolved to, and its digest. `COMPILER` is its format version.                                                          |
| `guardrail.ts`         | `Guardrail.Spec`: deterministic pattern, PII, secrets and JSON Schema specs, plus classifier (Model port + Studio provider/rubric) and HTTP endpoint guardrails, stages and test-bench results. |
| `registry.ts`          | `Registry.Item`/`Input`: reusable policies, guardrails, skills and prompts. `Summary`, `Usage`, `Ceiling`.                                                                                      |
| `catalog.ts`           | `Catalog.Tool`: compiled model-facing tools with source, risk, pin and permissions.                                                                                                             |
| `marketplace.ts`       | `Marketplace.Entry`, `Added`, `CustomInput`: curated connectors and guided custom HTTP/MCP drafts.                                                                                              |
| `health.ts`            | `Health.Info`.                                                                                                                                                                                  |
| `error.ts`             | `ErrorBody`: the body of every non-2xx response.                                                                                                                                                |
| `token-usage.ts`       | `TokenUsage.Info`, `empty`, `add`.                                                                                                                                                              |
| `api.ts`               | `Api.routes` (method, path, body, response, stream), `Api.path`, `Api.STREAM_EVENT`. Composes the route table from the domain files in `api/`.                                                  |
| `approval.ts`          | `Approval.Item`, kinds, list query and decide input for the Admin approval queue.                                                                                                               |
| `api/*.ts`             | The routes of each domain: `agent`, `approval`, `automation`, `identity`, `memory`, `platform`, `registry`, `run`, `toolbox`.                                                                   |
| `api-document.ts`      | `ApiDocument.create`: the OpenAPI 3.1 document of the routes marked `public` (`docs/public-api.md`). `openapi.ts` is for importing.                                                             |
| `api-compatibility.ts` | `ApiCompatibility.breaking`: what a newer public document breaks in an older one.                                                                                                               |
| `client.ts`            | `Client.create`: typed fetch client. `run.events` replays then follows, delivering each `seq` once with no gaps; aborting only stops listening. Composes the domain files in `client/`.         |
| `client/*.ts`          | The client methods, in the same domains as `api/`. `transport.ts` sends requests, reads responses and defines `Client.Error`.                                                                   |
| `sse.ts`               | `Sse.encode`, `Sse.heartbeat`, `Sse.parser`.                                                                                                                                                    |
| `id.ts`                | `Id.create(kind)` makes every stored ID; `Id.prefixes` lists the kinds. Schemas accept nothing else.                                                                                            |
| `json-schema.ts`       | `JsonSchema.Info`: any JSON Schema object.                                                                                                                                                      |
| `identifier.ts`        | `Identifier.ascending(prefix)`: prefixed UUIDv7. Only `id.ts` calls it.                                                                                                                         |

## Tests

`test/contracts.test.ts`: schemas, SSE framing, route paths. No server needed. `test/agent-spec.test.ts`: agent IDs
and specs. `test/registry.test.ts`: registry items and routes. `test/provider.test.ts`: model provider schemas and
routes. `test/toolbox.test.ts` and `test/settings.test.ts`: toolbox and platform settings schemas and routes.
