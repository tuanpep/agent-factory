# @xone/server

Bun HTTP + SSE server (Hono app served by `Bun.serve`) around `@xone/builder`. It adapts HTTP to `Builder.Info` and nothing more. Business logic belongs in
`@xone/agent` or `@xone/builder`.

## Rules

- Depends on `@xone/contracts`, `@xone/agent`, `@xone/builder`, `@xone/packs` and `@xone/tools`.
- `src/main.ts` is the only place that loads bootstrap config, opens the stores, creates the builder (which loads persisted platform settings and connects registry MCP servers), calls
  `engine.recover()` (resuming orphaned runs from their checkpoints) and listens. It repeats `recover` every
  `recovery.leaseSeconds / 3`, and renews its lease separately every `recovery.leaseSeconds / 6` (`Lease.keep`), so a
  slow sweep cannot let it lapse.
  `Server.compose` binds one artifact service to the standard files pack and run HTTP handlers. `Server.listen(app,
  { port, hostname?, log? })` takes everything it needs as arguments, so tests can pass
  port 0. `main.ts` binds `XONE_HOST` (default `127.0.0.1`; containers set `0.0.0.0`).
- Each handler file returns a `Hono` sub-app that `server.ts` mounts. Handlers get the raw `Request` from
  `c.req.raw` and return bare `Response`s built by `Http`.
- Handlers read paths and schemas from `Api.routes`. Never write a path string or a body schema in a handler.
- Middleware lives in `server.ts`: first a `Host` check (`XONE_ALLOWED_HOSTS`, passed to `Server.listen` as
  `allowedHosts`; 403 `forbidden`, a defence against DNS rebinding; behind a proxy the site's rewrite sends the
  server's own name, so containers add it, e.g. `server`), then `requestId` (copied onto the response, since bare Responses drop earlier headers),
  `secureHeaders`, `bodyLimit` (1 MiB, answers 413 with a `bad_request` body; responses and SSE are not limited) and
  `logger` (only when `log` is set). No CORS: the sites proxy same-origin. `notFound` and `onError` use
  `Http.error`.
- Validate a JSON body once with `Http.body`, which also refuses bodies not sent as `application/json` (another
  site could post `text/plain` without a preflight). Return errors with `Http.error(code, message)`. Do not build error
  bodies by hand.
- Streams go through `EventFeed.response`. Bun reports a client disconnect by cancelling the stream, not always
  through `req.signal`, so `EventFeed` wires both into one signal. Disconnecting only stops the stream. The run keeps
  going.
- Runs are started with `engine.start` and answered with `201` at once. A handler never waits for a run.
- The events stream replays with `engine.subscribe(runID, after, ...)`, honors `?after=<seq>` and `Last-Event-ID`,
  and ends after sending `run.finished`. A finished run replays and closes.
- `idleTimeout: 0` is deliberate: an approval can keep a stream quiet for minutes. `EventFeed` sends a heartbeat
  every 15 seconds.

## Modules

| Module                   | Owns                                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `main.ts`                | Startup: config, atomic PostgreSQL schema upgrades, stores, recover orphaned runs, listen.                          |
| `server.ts`              | `Server.create` (Hono app, middleware, 404, 500) and `listen`.                                                      |
| `http.ts`                | `Http.json`, `Http.error`, `Http.empty`, `Http.body`.                                                               |
| `event-feed.ts`          | `EventFeed.response`: SSE response, heartbeat, disconnect signal.                                                   |
| `handlers/agent.ts`      | Agent create, read, update, delete, and the tool pack catalog.                                                      |
| `handlers/health.ts`     | `GET /api/health`.                                                                                                  |
| `handlers/registry.ts`   | Registry items (policies, skills, MCP servers, prompts), usage, test, categories, skill files, the ceiling setting. |
| `lease.ts`               | `Lease.keep`: renews this process's lease on its own timer, six times per lease.                                    |
| `handlers/run.ts`        | List, create, get, events, cancel, and run-scoped artifact listings and downloads.                                   |
| `handlers/session.ts`    | List (with search, filters and paging), create, get with its runs, update and delete.                               |
| `handlers/search.ts`     | Search conversations, agents and artifact files.                                                                    |
| `handlers/settings.ts`   | Platform settings (`GET/PUT /api/settings`, `Settings.Info`) and Chat preferences (pinned agents).                   |
| `handlers/toolbox.ts`    | Toolbox drafts, validation, tests, publication, versions, rollback and `GET /api/catalog/tools`.                    |
| `handlers/permission.ts` | List pending, reply, saved approvals and forgetting one.                                                            |

## Run

`bun run dev:server` from the repo root (watch mode, reads `../../.env`). Port is `XONE_PORT`, default 3001.

## Tests

`test/server.test.ts` starts a real server on port 0 with a scripted model, and the memory store, and
drives it with the real `Client` from `@xone/contracts/client`. No mocks.
