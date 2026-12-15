# @xone/contracts

Everything the browser and the server agree on: Zod schemas, the route table and a typed client. No behavior beyond
parsing and framing.

## Rules

- Browser-safe only. No `node:*`, no `Bun.*`, no filesystem, no env. It must run in a browser bundle.
- Depends on `zod` only. Imports no other `@xone/*` package.
- After changing `src/config.ts`, run `bun run generate` here. It rewrites `config.schema.json`, which editors use for
  `xone.json`. Commit the result.
- Adding an event type to `src/event.ts` requires handling it in `apps/chat/modules/agent/lib/run-state.ts`. Name
  it `<domain>.<fact>`.
- A new route goes in `src/api.ts` first. The server handler and the client method read it from there.
- Schemas are the source of types: `export type Info = z.infer<typeof Info>`.

## Modules

| Module           | Owns                                                                                                           |
| ---------------- | -------------------------------------------------------------------------------------------------------------- |
| `event.ts`       | `Event.Info`, the union of everything a run reports. `Event.Input` is it without `runID`, `seq`, `time`.       |
| `run.ts`         | `Run.Info`, `Run.Status`, `Run.CreateInput`.                                                                   |
| `artifact.ts`    | `Artifact.Info`: metadata returned for a ready run artifact.                                                   |
| `session.ts`     | `Session.Info`, `Session.CreateInput`.                                                                         |
| `permission.ts`  | `Action`, `Ruleset`, `Request`, `Reply` (`once`, `always`, `reject`), `ReplyInput`, `SavedRule`.               |
| `agent.ts`       | `Agent.Mode`, `Agent.Summary`: what clients may know about an agent.                                           |
| `agent-spec.ts`  | `AgentSpec.Info`: an agent as data. `PackRef`, `McpRef`, `ToolRef`, `Limits`, `Input`, `FieldError`, `Detail`. |
| `registry.ts`    | `Registry.Item`/`Input`: reusable policies, skills, MCP servers and prompts. `Summary`, `Usage`, `Ceiling`.    |
| `catalog.ts`     | `Catalog.Pack`: a tool pack and its option schema.                                                             |
| `config.ts`      | `Config.Info`: the shape of `xone.json`.                                                                       |
| `health.ts`      | `Health.Info`.                                                                                                 |
| `error.ts`       | `ErrorBody`: the body of every non-2xx response.                                                               |
| `token-usage.ts` | `TokenUsage.Info`, `empty`, `add`.                                                                             |
| `api.ts`         | `Api.routes` (method, path, body, response, stream), `Api.path`, `Api.STREAM_EVENT`.                           |
| `client.ts`      | `Client.create`: typed fetch client. `run.events` replays then follows; aborting only stops listening.         |
| `sse.ts`         | `Sse.encode`, `Sse.heartbeat`, `Sse.parser`.                                                                   |
| `id.ts`          | `Id.create(kind)` makes every stored ID; `Id.prefixes` lists the kinds. Schemas accept nothing else.           |
| `json-schema.ts` | `JsonSchema.Info`: any JSON Schema object.                                                                     |
| `identifier.ts`  | `Identifier.ascending(prefix)`: prefixed UUIDv7. Only `id.ts` calls it.                                        |

`script/generate.ts` writes `config.schema.json`.

## Tests

`test/contracts.test.ts`: schemas, SSE framing, route paths. No server needed. `test/agent-spec.test.ts`: agent IDs
and specs. `test/registry.test.ts`: registry items and routes.
