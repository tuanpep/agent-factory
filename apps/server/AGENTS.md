# @xone/server

Bun HTTP + SSE server around the expense assistant. It adapts HTTP to `Host.Info` (`@xone/agent/host`) and nothing more; only `main.ts` names the product. Business logic
belongs in `@xone/agent` or `@xone/expense`.

## Rules

- Depends on `@xone/contracts`, `@xone/agent` and `@xone/expense`.
- `src/main.ts` is the only place that loads config, connects MCP servers, creates the assistant, calls
  `engine.recover()` (resuming orphaned runs from their checkpoints) and listens.
  `Server.listen(assistant, { port })` takes everything it needs as arguments, so tests can pass port 0.
- Handlers read paths and schemas from `Api.routes`. Never write a path string or a body schema in a handler.
- Validate a JSON body once with `Http.body`. Return errors with `Http.error(code, message)`. Do not build error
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

| Module                   | Owns                                                              |
| ------------------------ | ----------------------------------------------------------------- |
| `main.ts`                | Startup: config, assistant, recover orphaned runs, listen.        |
| `server.ts`              | `Server.listen`: `Bun.serve` with the route tables, 404 and 500.  |
| `http.ts`                | `Http.json`, `Http.error`, `Http.empty`, `Http.body`.             |
| `event-feed.ts`          | `EventFeed.response`: SSE response, heartbeat, disconnect signal. |
| `handlers/health.ts`     | `GET /api/health`.                                                |
| `handlers/chat.ts`       | `POST` and `DELETE /api/chat`.                                    |
| `handlers/run.ts`        | List, create, get, events, cancel.                                |
| `handlers/permission.ts` | List pending, reply.                                              |

## Run

`bun run dev:server` from the repo root (watch mode, reads `../../.env`). Port is `XONE_PORT`, default 3001.

## Tests

`test/server.test.ts` starts a real server on port 0 with a scripted model, fixture rates and the memory store, and
drives it with the real `Client` from `@xone/contracts/client`. No mocks.
