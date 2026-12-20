# @xone/server

Bun HTTP + SSE server (Hono app served by `Bun.serve`) around `@xone/builder`. It adapts HTTP to `Builder.Info` and nothing more. Business logic belongs in
`@xone/agent` or `@xone/builder`.

## Rules

- Depends on `@xone/contracts`, `@xone/agent`, `@xone/builder` and `@xone/tools`.
- `src/main.ts` is the only place that loads bootstrap config, opens the stores, creates the builder (which loads persisted platform settings and connects registry MCP servers), calls
  `engine.recover()` (resuming orphaned runs from their checkpoints) and listens. It repeats `recover` every
  `recovery.leaseSeconds / 3`, and renews its lease separately every `recovery.leaseSeconds / 6` (`Lease.keep`), so a
  slow sweep cannot let it lapse.
  `Server.compose` binds one artifact service and live workspace/egress settings to the native core toolbox source and run HTTP handlers. `Server.listen(app,
{ port, hostname?, log? })` takes everything it needs as arguments, so tests can pass
  port 0. `main.ts` binds `XONE_HOST` (default `127.0.0.1`; containers set `0.0.0.0`).
- Each handler file returns a `Hono` sub-app that `server.ts` mounts. Handlers get the raw `Request` from
  `c.req.raw` and return bare `Response`s built by `Http`.
- Handlers read paths and schemas from `Api.routes`. Never write a path string or a body schema in a handler.
- Middleware lives in `server.ts`: first a `Host` check (`XONE_ALLOWED_HOSTS`, passed to `Server.listen` as
  `allowedHosts`; 403 `forbidden`, a defence against DNS rebinding; behind a proxy the site's rewrite sends the
  server's own name, so containers add it, e.g. `server`), then `requestId` (copied onto the response, since bare Responses drop earlier headers),
  `secureHeaders`, `bodyLimit` (1 MiB, answers 413 with a `bad_request` body; responses and SSE are not limited),
  `logger` (only when `log` is set), then the auth middleware. No CORS: the sites proxy same-origin. `notFound` and
  `onError` use `Http.error`; `Access.ForbiddenError` from `@xone/builder/access` maps to 403.
- `auth/policy.ts` is the one centralized route policy table (`public`, `authenticated`, `admin`) over `Api.routes`; an
  unclassified route is denied with 403 and every route needs an explicit policy test. `auth/middleware.ts` resolves
  `Authorization: Bearer` first, else the `xone_session` cookie, stores the actor for `Middleware.actorOf(c)`, enforces
  the policy, and checks `Origin` for unsafe cookie-authenticated calls and `POST /api/auth/login` (bearer is exempt).
  Resource ownership and admin role checks for toolbox writes stay in `@xone/builder`.
- `main.ts` creates the first admin from `XONE_BOOTSTRAP_ADMIN_EMAIL`/`XONE_BOOTSTRAP_ADMIN_PASSWORD` (optional
  `XONE_BOOTSTRAP_ADMIN_NAME`) only when no accounts exist, failing startup when missing or invalid. Per-user secrets
  and Studio model provider API keys need `XONE_SECRET_KEYS` (`id:base64key,...`) and `XONE_SECRET_KEY_ACTIVE`; setting
  either validates both strictly, while neither leaves keyring-less writes refused. `XONE_COOKIE_SECURE=1|true` marks
  session cookies `Secure`.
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

| Module                   | Owns                                                                                                                             |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `main.ts`                | Startup: config, migrations, stores, bootstrap admin/keyring env, recover orphaned runs, listen.                                 |
| `bootstrap.ts`           | First-admin bootstrap, strict secret keyring parsing and `XONE_COOKIE_SECURE` parsing.                                           |
| `server.ts`              | `Server.compose` (builder + identity), `Server.create` (Hono app, middleware, 404, 500) and `listen`.                            |
| `http.ts`                | `Http.json`, `Http.error`, `Http.empty`, `Http.body` (optional response headers).                                                |
| `auth/account.ts`        | Email normalization and the public `Auth.User` shape without password hashes.                                                    |
| `auth/password.ts`       | argon2id hashing/verification with a dummy verify for unknown accounts.                                                          |
| `auth/session.ts`        | Opaque session tokens (hashed at rest) and `xone_session` cookie helpers.                                                        |
| `auth/throttle.ts`       | In-memory sign-in throttling by normalized email, pruned and capped.                                                             |
| `auth/policy.ts`         | Central `Api.routes` access-policy matrix (`public`, `authenticated`, `admin`) and route matching.                               |
| `auth/middleware.ts`     | Bearer/cookie actor resolution, policy enforcement, unsafe-method and login `Origin` checks, actor helper.                       |
| `event-feed.ts`          | `EventFeed.response`: SSE response, heartbeat, disconnect signal.                                                                |
| `handlers/agent.ts`      | Agent create, read, update, delete and specs.                                                                                    |
| `handlers/provider.ts`   | Model provider create, read, update and delete; API keys stay write-only.                                                        |
| `handlers/auth.ts`       | Login/token/logout/me/password, cookie and bearer sessions, login throttling.                                                    |
| `handlers/user.ts`       | Admin user list/create/update/password reset, session revocation and self/last-admin protection.                                 |
| `handlers/secret.ts`     | Per-user write-only secrets: metadata list, put, remove (values never returned or logged).                                       |
| `handlers/audit.ts`      | Admin toolbox-call audit export with attachment headers and `Cache-Control: no-store`.                                           |
| `handlers/health.ts`     | `GET /api/health`.                                                                                                               |
| `handlers/registry.ts`   | Registry items (policies, guardrails, skills, MCP servers, prompts), usage, tests, categories, skill files, the ceiling setting. |
| `lease.ts`               | `Lease.keep`: renews this process's lease on its own timer, six times per lease.                                                 |
| `handlers/run.ts`        | List, create, get, events, cancel, and run-scoped artifact listings and downloads.                                               |
| `handlers/session.ts`    | List (with search, filters and paging), create, get with its runs, update and delete.                                            |
| `handlers/search.ts`     | Search conversations, agents and artifact files.                                                                                 |
| `handlers/settings.ts`   | Platform settings (`GET/PUT /api/settings`, `Settings.Info`) and Chat preferences (pinned agents).                               |
| `handlers/toolbox.ts`    | Toolbox drafts, validation, tests, reviews/submission, publication, versions, rollback, audit names and catalog.                 |
| `handlers/permission.ts` | List pending, reply, saved approvals and forgetting one.                                                                         |

## Run

`bun run dev:server` from the repo root (watch mode, reads `../../.env`). Port is `XONE_PORT`, default 3001.

## Tests

`test/server.test.ts` starts a real server on port 0 with a scripted model, and the memory store, and
drives it with the real `Client` from `@xone/contracts/client`. `test/lib/client.ts` seeds memory identity accounts,
obtains bearer tokens through `POST /api/auth/token`, returns authenticated clients and provides a cookie jar + raw
fetch helper for cookie/Origin tests. `test/auth.test.ts` covers the route policy matrix, sessions, CSRF, users,
contributor/admin toolbox review flow, per-user secrets and audit export. No mocks.
