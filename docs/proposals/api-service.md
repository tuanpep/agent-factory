# Decision: the API service framework, for a cloud agent platform

Status: historical proposal, researched 2026-12-14. It followed two removed designs for the agent builder and its
PostgreSQL storage; their names below refer to those historical records. At `560ec13`, the [server](../../apps/server/src/server.ts)
uses Hono, the [hand-written contracts](../../packages/contracts/src/api.ts) and Xone auth. oRPC, Better Auth,
pg-boss and PostgreSQL `LISTEN`/`NOTIFY` event fan-out are proposals here, not the implementation. See the
[README](../../README.md) for the current auth, dispatch and storage model.

## Original recommendation

| Concern               | Pick                                                                          | Replaces                                                                             |
| --------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| HTTP host             | **Hono** on Bun                                                               | `Bun.serve({ routes })` and `apps/server/src/http.ts`                                |
| API contract + client | **oRPC** (`@orpc/contract`, `@orpc/openapi`, `@orpc/client`), mounted in Hono | The hand-written route table in `contracts/src/api.ts` and `contracts/src/client.ts` |
| Auth                  | **Better Auth** (organizations, API keys) on the same Postgres                | The single admin token of `agent-builder.md`                                         |
| Run dispatch          | **pg-boss** (Postgres queue, supports Bun)                                    | Runs started inside the API process                                                  |
| Live event fan-out    | **Postgres `LISTEN`/`NOTIFY`** through `Bun.SQL`                              | In-process listeners only                                                            |

Durable execution stays our own: the engine already checkpoints after every step and resumes orphans. An external
workflow engine (Temporal, Restate, Inngest, Trigger.dev) is not adopted now; see "Not picked".

## What "full cloud" asks of the API

These are the requirements the pick was judged on. Several of them contradict the "one admin, local server"
decision in `agent-builder.md`; that decision has to change with this one (see "Consequences").

1. **Many tenants.** Users, organizations, roles, and API keys for programmatic callers. Every row belongs to an
   organization.
2. **Long-lived runs.** A run lasts minutes to hours and waits up to `permissionTimeoutSeconds` for a person. So it
   runs on long-lived containers (Fly, Render, Cloud Run with min instances, Kubernetes), not on edge functions or
   request-scoped serverless.
3. **Many instances.** The API is stateless behind a load balancer. The process that serves a browser's event stream
   is usually not the process running that run.
4. **Streaming with resume.** Server-sent events, `Last-Event-ID`, replay then follow: today's behavior, across
   instances.
5. **Contract-first, shared with the web app.** `apps/web` sees only `@xone/contracts` (project rule). The contract
   has to live there, not be inferred from server code.
6. **A public API.** Customers call agents from their own systems, so an OpenAPI document and stable REST paths
   matter, not only a TypeScript client.
7. **Bun, Postgres, Zod 4.** What the repo already runs on. No second runtime.
8. **Middleware a cloud service needs**: CORS, secure headers, request IDs, rate limits, body limits, timeouts,
   structured logs, tracing. Today `Bun.serve` routes have no middleware layer at all.

## Why this pick

### Hono for the HTTP host

- Built on web-standard `Request`/`Response`, like today's handlers, so the move is mostly mechanical. Runs on Bun
  natively and on Node if a host ever needs it.
- The middleware above ships with it (`cors`, `secureHeaders`, `requestId`, `bodyLimit`, `timeout`, `logger`), and
  rate limiting and OpenTelemetry exist as middleware packages.
- `streamSSE` covers event streams, but here oRPC's event iterator does that job (below); Hono just hosts it.
- Better Auth mounts as one Hono route (`app.on(["GET", "POST"], "/api/auth/*", …)`).
- The most widely used of the modern TypeScript web frameworks, with a stable 4.x line. The comparisons consulted call
  it the default choice for new TypeScript APIs; throughput claims between Hono and Elysia disagree from source to
  source and are not a reason either way.

### oRPC for the contract, the client and OpenAPI

- **Contract-first.** `@orpc/contract` defines each procedure's input, output and route (`method`, `path`) with Zod.
  It is browser-safe, so it lives in `@xone/contracts`, and `apps/web` keeps depending on contracts only. The server
  implements the contract and the type checker fails if an implementation drifts. That is exactly what
  `contracts/src/api.ts` does by hand today.
- **OpenAPI from the same contract.** `@orpc/openapi` serves REST paths and generates the OpenAPI document, so the
  public API and the web app use one definition. tRPC is procedure-first and treats OpenAPI as an add-on.
- **Streaming with resume built in.** A procedure can return an event iterator (an async generator). Each event can
  carry an `id` (`withEventMeta`), and on reconnect the handler receives `lastEventId`. That maps one to one onto
  today's `seq` and `?after=`.
- **Stable.** oRPC 1.0 shipped with a stable public API. It accepts any Standard Schema library, so Zod 4 works as is.
- Mounted inside Hono, so the middleware, auth and the OpenAPI handler share one app.

### Better Auth for users, organizations and API keys

- Runs inside our server against our Postgres: no external identity service, no per-user billing.
- The **organization** plugin gives orgs, members, roles and invitations; the **API key** plugin gives keys owned by
  an organization, with permissions checked through the organization's roles. That is the shape a cloud agent
  platform needs for "call this agent from CI".
- Sessions for the web app, keys for machines; both resolve to `{ userID?, orgID, role }` in one Hono middleware, and
  every oRPC procedure receives it as context.

### pg-boss and `LISTEN`/`NOTIFY` for running across instances

- `POST /runs` writes the run row and enqueues a `run.start` job **in the same transaction**. Worker processes take
  jobs with `SKIP LOCKED`, so exactly one runs each. pg-boss lists Bun as a supported runtime and keeps the stack at
  one database (no Redis).
- Recovery becomes a job too: the heartbeat sweep (`agent-builder-storage.md`, "Instances and orphaned runs")
  enqueues `run.resume` for each orphan instead of resuming it inline.
- Permission replies, cancel and other commands for a running run go to the owning worker over `NOTIFY run_<id>`.
- **Event fan-out**: the worker's publish queue (from the storage design) does `INSERT` then `NOTIFY events, '<runID>:<seq>'`
  in one transaction, so the notification is delivered only on commit. An API instance streaming that run listens,
  and on each notification reads events after its last `seq` from the table. A lost notification costs nothing:
  the next one, or a periodic re-read every few seconds, catches up from the table. `Bun.SQL` supports `listen` and
  `notify` and re-subscribes after a reconnect, so no extra driver is needed for this.

This corrects `agent-builder-storage.md`, which avoided `LISTEN`/`NOTIFY` because its support in `Bun.SQL` was
unverified; it is supported.

## Not picked

| Option                                     | Why not                                                                                                                                                                                                                                                                                            |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep `Bun.serve` routes                    | No middleware layer, no OpenAPI, auth and rate limits would be hand-written. Fine for a local tool, not for a cloud service                                                                                                                                                                        |
| Elysia                                     | Strong types, but end-to-end types (Eden) come from the server's code, so the web app would depend on the server, which breaks the contracts rule. Bun-first, smaller ecosystem, and a 2.0 line in flux                                                                                            |
| Fastify                                    | Node-first; we run Bun. JSON Schema validation would duplicate the Zod schemas                                                                                                                                                                                                                     |
| tRPC                                       | Procedure-first (the contract lives in server code) and OpenAPI is an add-on                                                                                                                                                                                                                       |
| Hono RPC alone                             | Types are inferred from the server app, same problem as Elysia; contract-first support is partial                                                                                                                                                                                                  |
| NestJS                                     | Decorators and classes; fights the repo's style (namespaces, plain functions, no DI container)                                                                                                                                                                                                     |
| Encore.ts                                  | Its own runtime and infrastructure model; too much lock-in for one service                                                                                                                                                                                                                         |
| Temporal / Restate / Inngest / Trigger.dev | The engine already has durable steps (checkpoint per step, resume). Adopting one means rewriting the loop around its model and running or paying for another system. Revisit if runs need features the engine lacks: timers spanning days, fan-out of thousands of child runs, cross-service sagas |

## Layout after the change

```text
contracts  <-  agent  <-  tools, evals  <-  assistant
                                        <-  builder
              (builder, assistant)  <-  apps/server  (role: api | worker)
contracts  <-  apps/web
```

- **`@xone/contracts`**: oRPC contracts per area (`contract/run.ts`, `contract/agent.ts`, …) using the existing Zod
  shapes, plus `client.ts` built with `@orpc/client` and the OpenAPI link. Depends on `@orpc/contract` and
  `@orpc/client` only, both browser-safe. Event and run shapes stay as they are.
- **`apps/server`**: one image, two roles chosen by `XONE_ROLE`.
  - `api`: Hono app with middleware, Better Auth at `/api/auth/*`, the oRPC handler for `/api/*`, the OpenAPI
    document at `/api/openapi.json`. No engine loop runs here.
  - `worker`: pg-boss consumers that start and resume runs with the engine, heartbeat, and listen for commands.
  - Both roles stay thin: procedures call `@xone/builder` use cases, as decided in the storage design.
- **`@xone/builder`**: unchanged in scope; its use cases take `{ orgID, userID }` and every query filters on
  `org_id`.
- **`apps/web`**: the `/api` proxy stops injecting an admin token and forwards cookies; the console uses the oRPC
  client and event iterators.

Local development keeps one process: `XONE_ROLE=all` runs both roles, so `bun run dev` still works with just
Postgres in Docker.

## Consequences for the earlier proposals

These follow from "full cloud" and need their own design work; they are listed so they are not forgotten.

- **`agent-builder.md`, "One admin, on a local server"** is replaced by organizations, members and roles. The admin
  token, the `127.0.0.1` bind and the `Host`/`Origin` checks give way to sessions, API keys, CORS and CSRF
  protection.
- **Every config and run table gains `org_id`** (in `agent-builder-storage.md`), with unique names per organization
  and every index led by `org_id`. Postgres row-level security is worth considering as a second guard.
- **MCP servers started as commands** run code on our machines. In the cloud they must run in a sandbox (a container
  per organization) or be limited to URL-based MCP servers at first.
- **The `files` tool and the workspace folder** need per-organization storage (object storage or a volume per
  sandbox) instead of the server's disk.
- **Secrets** need a key per organization, or envelope encryption with a cloud KMS, instead of one
  `XONE_SECRET_KEY`.
- **The egress guard** matters more: agents must not reach the cloud metadata endpoint (`169.254.169.254`) or the
  internal network.

## Plan

1. Hono host around today's handlers, with middleware; no contract change. Small and safe.
2. Move the contract to oRPC, area by area, with the client; generate the OpenAPI document. Server tests keep
   driving a real server on port 0 through the real client.
3. Better Auth with organizations and API keys; `org_id` through the storage design.
4. Split `api` and `worker` roles with pg-boss and `LISTEN`/`NOTIFY`; keep `XONE_ROLE=all` for development.

## To verify before step 2

- The oRPC Hono integration and its Bun behavior with long-lived event iterators (`idleTimeout: 0` today), and that
  `Last-Event-ID` reaches the handler through Hono.
- Better Auth's Postgres adapter options (it may need the `pg` driver or Kysely rather than `Bun.SQL`). If so, the
  auth tables get their own pool; they are separate tables anyway.
- pg-boss under Bun with our Postgres 17 in compose.

## Sources

- [Hono vs Elysia vs Fastify, APIScout 2026](https://apiscout.dev/guides/elysia-vs-hono-vs-fastify-typescript-apis-2026)
- [Hono vs Express vs Fastify vs Elysia 2026, PkgPulse](https://www.pkgpulse.com/guides/hono-vs-express-vs-fastify-vs-elysia-2026)
- [Best Hono alternatives, Encore](https://encore.dev/articles/hono-alternatives)
- [oRPC vs tRPC vs Hono, oRPC docs](https://orpc.dev/docs/comparison)
- [oRPC vs tRPC v11 vs Hono RPC, PkgPulse](https://www.pkgpulse.com/guides/orpc-vs-trpc-vs-hono-rpc-type-safe-apis-2026)
- [oRPC v1, InfoQ](https://infoq.com/news/2025/12/orpc-v1-typesafe/) and [v1 announcement](https://orpc.unnoq.com/blog/v1-announcement)
- [oRPC event iterator](https://orpc.unnoq.com/docs/event-iterator)
- [Better Auth API key plugin, advanced](https://better-auth.com/docs/plugins/api-key/advanced)
- [pg-boss README](https://github.com/timgit/pg-boss)
- [Bun SQL docs](https://bun.com/docs/api/sql) and [`SQL.listen`](https://bun.com/reference/globals/bun/SQL/listen)
- [Temporal vs Inngest vs Trigger.dev vs Restate for agents](https://agentpedia.codes/blog/temporal-vs-inngest-vs-trigger-dev-vs-restate-agents-2026)
- [Durable execution platforms for AI agents, Render](https://render.com/articles/best-durable-workflow-platforms-for-ai-agents-and-llm-workloads)
