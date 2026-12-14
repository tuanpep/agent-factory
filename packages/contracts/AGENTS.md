# @xone/contracts

Everything the browser and the server agree on: Zod schemas, the route table and a typed client. No behavior beyond
parsing and framing.

## Rules

- Browser-safe only. No `node:*`, no `Bun.*`, no filesystem, no env. It must run in a browser bundle.
- Depends on `zod` only. Imports no other `@xone/*` package.
- After changing `src/config.ts`, run `bun run generate` here. It rewrites `config.schema.json`, which editors use for
  `xone.json`. Commit the result.
- Adding an event type to `src/event.ts` requires handling it in `apps/web/modules/agent/lib/run-state.ts`. Name
  it `<domain>.<fact>`.
- A new route goes in `src/api.ts` first. The server handler and the client method read it from there.
- Schemas are the source of types: `export type Info = z.infer<typeof Info>`.

## Modules

| Module           | Owns                                                                                                                                                                                                                                     |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `event.ts`       | `Event.Info`, the discriminated union of everything a run reports. `Event.Input` is it without `runID`, `seq`, `time`.                                                                                                                   |
| `run.ts`         | `Run.Info`, `Run.Status` (`completed`, `max_steps`, `aborted`, `failed`, `interrupted`), `Run.CreateInput`.                                                                                                                              |
| `permission.ts`  | `Action`, `Ruleset`, `Request`, `Reply` (`once`, `always`, `reject`), `ReplyInput`.                                                                                                                                                      |
| `chat.ts`        | `Chat.Input`, `Chat.Reply`.                                                                                                                                                                                                              |
| `config.ts`      | `Config.Info`: the shape of `xone.json`.                                                                                                                                                                                                 |
| `health.ts`      | `Health.Info`.                                                                                                                                                                                                                           |
| `error.ts`       | `ErrorBody`: the body of every non-2xx response.                                                                                                                                                                                         |
| `token-usage.ts` | `TokenUsage.Info`, `empty`, `add`.                                                                                                                                                                                                       |
| `api.ts`         | `Api.routes` (method, path, body, response, stream), `Api.path`, `Api.STREAM_EVENT`.                                                                                                                                                     |
| `client.ts`      | `Client.create`: typed fetch client. `run.events` replays then follows; aborting only stops listening.                                                                                                                                   |
| `sse.ts`         | `Sse.encode`, `Sse.heartbeat`, `Sse.parser`.                                                                                                                                                                                             |
| `id.ts`          | `Id.Agent`, `Provider`, `McpServer`, `HttpTool`, `Skill`, `Instruction`, `Change`, `TestCase`, `EvalRun`: ID schemas by prefix (`agt_`, `prv_`, `mcp_`, `htl_`, `skl_`, `inb_`, `chg_`, `tst_`, `evr_`); `Id.Config`, `Id.create(kind)`. |
| `json-schema.ts` | `JsonSchema.Info` (any JSON Schema), `Strict` and `StrictObject`: the strict-mode subset an agent output may use.                                                                                                                        |
| `settings.ts`    | `Settings.Info`: platform settings and policy ceiling (versioned; model and default agent are references).                                                                                                                               |
| `secret.ts`      | `Secret.Name`, `Ref` (`{ secret }`), `names` and `TEMPLATE` for `${secret:NAME}`, `Info` (metadata only, never a value).                                                                                                                 |
| `provider.ts`    | `Provider.Info`, `Input` (write-only `apiKey`), `ModelRef`, test and fetch-models results.                                                                                                                                               |
| `mcp-server.ts`  | `McpServer.Info` (stdio or http transport), `Input`, live `Status`.                                                                                                                                                                      |
| `http-tool.ts`   | `HttpTool.Info`, `Input`, `TryInput`, `TryResult`.                                                                                                                                                                                       |
| `library.ts`     | `Library.Skill` and `Library.Instruction` with their inputs.                                                                                                                                                                             |
| `agent-spec.ts`  | `AgentSpec.Info`: an agent as data. `ToolRef`, `HookRef`, `Limits`, `Output`, `Input`, `FieldError`, `Validation`.                                                                                                                       |
| `change.ts`      | `Change.Entry`, `Version`, `Etag` (`If-Match`), `Conflict` (409 body), `RevertInput`.                                                                                                                                                    |
| `catalog.ts`     | `Catalog.Tool`, `Pack`, `Model`, `Hook`, `Template`: what the builder forms pick from.                                                                                                                                                   |
| `test-case.ts`   | `TestCase.Info`, `Check`, `Result`, `EvalRun`, `RunInput`.                                                                                                                                                                               |
| `setup.ts`       | `Setup.Info`: what a fresh install is missing.                                                                                                                                                                                           |
| `identifier.ts`  | `Identifier.ascending(prefix)`: sortable IDs such as `run_...`.                                                                                                                                                                          |

`script/generate.ts` writes `config.schema.json`.

## Tests

`test/contracts.test.ts`: schemas, SSE framing, route paths. No server needed. `test/builder.test.ts`: the agent builder
shapes (IDs, secrets, settings, providers, agent specs, strict JSON Schema).
