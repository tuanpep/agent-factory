# @xone/server

Bun HTTP + SSE server (Hono app served by `Bun.serve`) around `@xone/builder`. It adapts HTTP to `Builder.Info` and nothing more. Business logic belongs in
`@xone/agent` or `@xone/builder`.

## Rules

- Depends on `@xone/contracts`, `@xone/agent`, `@xone/builder` and `@xone/tools`. Outbound AG-UI events are checked with
  the pinned `@ag-ui/core` schemas.
- `src/main.ts` is the only place that loads bootstrap config, opens the stores, creates the builder (which loads persisted platform settings and connects registry MCP servers), calls
  `engine.recover()` (resuming orphaned runs from their checkpoints) and listens. It repeats `recover` every
  `recovery.leaseSeconds / 3`, and renews its lease separately every `recovery.leaseSeconds / 6` (`Lease.keep`), so a
  slow sweep cannot let it lapse. It calls
  `a2aPush.check()` and `push.tick()` every second to queue and send A2A push notifications. It also keeps definitions another process changed up to date (`DefinitionSync.keep`).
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
- `auth/policy.ts` is the one centralized route policy table (`public`, `authenticated`, `recent`, `admin`,
  `admin-recent`) over `Api.routes`; an unclassified route is denied with 403 and every route needs an explicit policy
  test. `recent` requires the session to have authenticated within 10 minutes (`POST /api/auth/reauth` refreshes it);
  `admin-recent` also requires the admin role. `auth/middleware.ts` resolves `Authorization: Bearer` first (personal
  access tokens carry `xone_pat_`, enforce scopes `read`/`write`/`admin` per method and policy, and only admins may
  grant `admin`), else the session cookie (`__Host-xone_session` when Secure, `xone_session` when not, with the legacy
  `xone_session` name still read for one release), stores the actor for `Middleware.actorOf(c)`, enforces the policy,
  checks `Origin` for unsafe cookie-authenticated calls and `POST /api/auth/login` (bearer is exempt), enforces the
  10-minute `recent` window and the MFA enrollment grace gate (`403 mfa_enrollment_required` past `graceDays` without
  TOTP or a passkey, except enrollment/logout/me). `auth/password`, MFA, passkey, identity, secret, user and settings
  routes use `recent` or `admin-recent` (`401 reauth_required`). Resource ownership and admin role checks for toolbox
  writes stay in `@xone/builder`.
- `auth/oauth.ts` issues, exchanges and renews what an app gets when a person signs it in to `/api/mcp` (design:
  `docs/proposals/mcp-sign-in.md`; no route creates one yet). `auth/oauth-client.ts` says
  which apps may ask under `mcpServer.signIn`: by published metadata document, fetched with no internal-host approvals,
  or added by an admin. `exchange` and `refresh` take its `accepted` check. `auth/middleware.ts` recognizes the access token
  (`xone_oat_`) before any other credential: it works on the three `mcp.*` routes only, 403 elsewhere, and only when it
  was issued for `XONE_PUBLIC_ORIGIN` + `/api/mcp`, and on each request only while sign-in is on and the client is still
  accepted (`mcpClients`, which reads the stored settings, not this process's copy). In `mcp/server.ts` such a caller owns its sessions by grant, its
  streams close soon after the grant ends, and it approves tools one call at a time or, by default, not at all. It reads
  files with `resources/read`, only those written by runs of its own grant. `handlers/oauth-metadata.ts` serves the
  `/.well-known` sign-in documents, the only routes outside `/api`; Studio forwards each one by name.
- Auth persistence lives in `@xone/builder`: `identity-store` (accounts, sessions, personal access tokens, app sign-in
  grants, link tokens, SSO identities, MFA state and passkeys), `rate-limit` (persisted email/IP throttling), `audit-store`
  (append-only auth audit) and `mailer` (console/SMTP adapter behind `Mailer.Port`).
- `auth/oidc.ts` is the only `oauth4webapi` importer, `auth/github.ts` is the GitHub OAuth adapter, and `auth/webauthn.ts` is the only `@simplewebauthn/server` importer;
  `auth/totp.ts` uses `node:crypto`. SSO provider client secrets resolve from an admin-owned encrypted secret through the
  keyring; external identities are unique on provider + subject with `email_verified` and allowed-domain checks.
- `main.ts` creates the first admin from `XONE_BOOTSTRAP_ADMIN_EMAIL`/`XONE_BOOTSTRAP_ADMIN_PASSWORD` (optional
  `XONE_BOOTSTRAP_ADMIN_NAME`) only when no accounts exist, failing startup when missing or invalid. Per-user secrets,
  Studio model provider API keys, TOTP secrets and SSO provider client secrets need `XONE_SECRET_KEYS`
  (`id:base64key,...`) and `XONE_SECRET_KEY_ACTIVE`; setting either validates both strictly, while neither leaves
  keyring-less writes and MFA enrollment refused. Session cookies are `Secure` (and named `__Host-xone_session`) by
  default unless every `XONE_ALLOWED_HOSTS` entry is localhost, 127.0.0.1 or `[::1]`; `XONE_COOKIE_SECURE=0|false`
  opts out and `1|true` forces it. `XONE_PUBLIC_URL` sets invite/reset link origins; `XONE_MAILER=console|smtp` with
  `XONE_MAIL_FROM`, `XONE_SMTP_HOST`, `XONE_SMTP_PORT`, `XONE_SMTP_USER`, `XONE_SMTP_PASSWORD` and `XONE_SMTP_SECURE`
  configures outbound mail (unset sends none and admin routes still return copyable links).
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

| Module                     | Owns                                                                                                                                                                                                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `main.ts`                  | Startup: config, migrations, stores (including audit and rate-limit), mailer, public URL, bootstrap admin/keyring env, recover orphaned runs, listen.                                                                                                                     |
| `bootstrap.ts`             | First-admin bootstrap, strict secret keyring parsing and `XONE_COOKIE_SECURE` parsing (Secure by default unless all allowed hosts are loopback).                                                                                                                          |
| `server.ts`                | `Server.compose` (builder, identity, audit, rate limit, mailer, secret resolution), `Server.create` (Hono app, middleware, 404, 500) and `listen`; binds live settings for session lifetimes and MFA enforcement.                                                         |
| `http.ts`                  | `Http.json`, `Http.error`, `Http.empty`, `Http.body` (optional response headers).                                                                                                                                                                                         |
| `trace-context.ts`         | `TraceContext.parse`: the caller span in a `traceparent`, parsed once where a run starts over HTTP, A2A or MCP.                                                                                                                                                           |
| `auth/account.ts`          | Email normalization and the public `Auth.User` shape without password hashes.                                                                                                                                                                                             |
| `auth/password.ts`         | argon2id hashing/verification with a dummy verify for unknown accounts.                                                                                                                                                                                                   |
| `auth/session.ts`          | Opaque session tokens and SHA-256 digests, idle and absolute expiry, session metadata, and `__Host-xone_session` (Secure) / legacy `xone_session` cookie helpers.                                                                                                         |
| `auth/oauth.ts`            | Codes, access and refresh tokens and grants for apps signed in over MCP: lifetimes, PKCE and rotation.                                                                                                                                                                    |
| `auth/oauth-client.ts`     | Which clients may sign a person in: metadata documents (fetch, checks, cache) and admin-added ones.                                                                                                                                                                       |
| `auth/throttle.ts`         | Email and IP throttling over the persisted rate-limit store for login, forgot-password, invite-accept and reset-accept attempts.                                                                                                                                          |
| `auth/policy.ts`           | Central `Api.routes` access-policy matrix (`public`, `authenticated`, `recent`, `admin`, `admin-recent`) and route matching.                                                                                                                                              |
| `auth/middleware.ts`       | Bearer personal-access-token/cookie actor resolution, token scope enforcement, policy and recent-auth enforcement, MFA enrollment grace gate, unsafe-method and login `Origin` checks, actor helper.                                                                      |
| `auth/oidc.ts`             | OIDC discovery, authorization code + PKCE (S256) start and callback validation (state, nonce, issuer, audience) via `oauth4webapi`. Uses `client_secret_post` when advertised, else `client_secret_basic`.                                                                |
| `auth/github.ts`           | GitHub OAuth authorization code + PKCE (S256). GitHub does not issue ID tokens; the adapter reads the user id and a verified email from the GitHub API, skipping noreply relays.                                                                                          |
| `auth/totp.ts`             | RFC 6238 TOTP generation/verification with replay protection and single-use hashed recovery codes (`node:crypto`).                                                                                                                                                        |
| `auth/webauthn.ts`         | Passkey registration/authentication via `@simplewebauthn/server`; relying party and origins derived from `XONE_ALLOWED_HOSTS`, single-use 5-minute challenges.                                                                                                            |
| `public-origin.ts`         | `PublicOrigin`: the origin of links in MCP and A2A answers: `XONE_PUBLIC_ORIGIN`, else an allowed forwarded host, else the request.                                                                                                                                       |
| `event-feed.ts`            | `EventFeed.response`: SSE response, heartbeat, disconnect signal.                                                                                                                                                                                                         |
| `a2a/server.ts`            | A2A 1.0 Agent Card and JSON-RPC per agent; a task is a run. Questions and approvals are `INPUT_REQUIRED`, connections `AUTH_REQUIRED`; an agent key never approves. The only `@a2a-js/sdk` importer.                                                                      |
| `a2a/push.ts`              | A2A push without an open request: `check` queues what `GetTask` would show, `allowed` gates each send.                                                                                                                                                                    |
| `handlers/agent.ts`        | Agent create, read, update, delete, specs and the governance record.                                                                                                                                                                                                      |
| `handlers/autonomy.ts`     | Probation, earned autonomy, reversal reports, release costs and the agent portfolio.                                                                                                                                                                                      |
| `handlers/provider.ts`     | Model provider create, read, update and delete; API keys stay write-only.                                                                                                                                                                                                 |
| `handlers/auth.ts`         | Login (cookie or MFA challenge), logout, me, password, reauth, session list/revoke, forgot-password, invite/reset accept, TOTP MFA enroll/confirm/disable/verify, passkey register/sign-in/MFA, SSO providers/start/callback and linked identities; throttling and audit. |
| `handlers/token.ts`        | Personal access tokens: metadata list, create (raw `xone_pat_…` returned once), revoke; scope and expiry rules, audit.                                                                                                                                                    |
| `handlers/user.ts`         | Admin user list, invite and reset-link issuance, update/disable, self/last-admin protection, link mail and audit.                                                                                                                                                         |
| `handlers/api-document.ts` | `GET /api/openapi.json` for signed-in callers; `public-api.ts` builds it.                                                                                                                                                                                                 |
| `openapi-cli.ts`           | `bun run openapi write` updates `docs/openapi.json`; `check <base>` is the CI compatibility check.                                                                                                                                                                        |
| `handlers/secret.ts`       | Per-user write-only secrets: metadata list, put, remove (values never returned or logged).                                                                                                                                                                                |
| `handlers/audit.ts`        | Admin toolbox-call and auth audit exports as JSON attachments with `Cache-Control: no-store`. Also one run's audit and export, for its user or an admin.                                                                                                                  |
| `handlers/health.ts`       | `GET /api/health`.                                                                                                                                                                                                                                                        |
| `handlers/registry.ts`     | Registry items (policies, guardrails, skills, MCP servers, prompts), usage, test, categories, skill files, the ceiling setting.                                                                                                                                           |
| `lease.ts`                 | `Lease.keep`: renews this process's lease on its own timer, six times per lease.                                                                                                                                                                                          |
| `handlers/run.ts`          | List, create, get, events, cancel, and run-scoped artifact listings and downloads.                                                                                                                                                                                        |
| `handlers/session.ts`      | List (with search, filters and paging), create, get with its runs, update and delete.                                                                                                                                                                                     |
| `handlers/search.ts`       | Search conversations, agents and artifact files.                                                                                                                                                                                                                          |
| `handlers/settings.ts`     | Platform settings (`GET/PUT /api/settings`, `Settings.Info`) and Chat preferences (pinned agents).                                                                                                                                                                        |
| `handlers/toolbox.ts`      | Toolbox drafts, validation, tests, reviews/submission, publication, versions, rollback, audit names and catalog.                                                                                                                                                          |
| `handlers/approval.ts`     | Unified Admin approval queue: list, read and decide agent, toolbox and library reviews.                                                                                                                                                                                   |
| `handlers/write.ts`        | A run's write records and the one-time review of an unknown one (`Engine.reviewWrite`).                                                                                                                                                                                   |
| `handlers/channel.ts`      | Messaging channel bindings and sender mappings (admin) and the signed event route. `main.ts` calls `channels.tick()` every second.                                                                                                                                        |
| `handlers/wait.ts`         | Pending requests the caller may answer, one with its saved decision, and the accepted reply (`Engine.answer`).                                                                                                                                                            |
| `handlers/inbox.ts`        | The caller's inbox: list with paging and kind, waiting count, one item, and marking it read.                                                                                                                                                                              |
| `handlers/integration.ts`  | Integration bindings (admin) and a bound agent key's status by request ID.                                                                                                                                                                                                |
| `handlers/permission.ts`   | List pending, reply, saved approvals and forgetting one.                                                                                                                                                                                                                  |

## Run

`bun run dev:server` from the repo root (watch mode, reads `../../.env`). Port is `XONE_PORT`, default 3001.

## Tests

`test/server.test.ts` starts a real server on port 0 with a scripted model, and the memory store, and
drives it with the real `Client` from `@xone/contracts/client`. `test/lib/client.ts` seeds memory identity accounts,
signs in with a cookie session, creates a personal access token through `POST /api/tokens`, returns authenticated
clients and provides a cookie jar + raw fetch helper for cookie/Origin tests. `test/auth.test.ts` covers the route
policy matrix, sessions, CSRF, users, contributor/admin toolbox review flow, per-user secrets and audit export;
`test/auth-links.test.ts`, `test/rate-limit.test.ts`, `test/audit-auth.test.ts`, `test/mailer.test.ts` and
`test/bootstrap.test.ts` cover invites/reset links, throttling, auth audit, mail and bootstrap. `test/mfa.test.ts`,
`test/mfa-enforcement.test.ts`, `test/passkey.test.ts`, `test/sso.test.ts` and `test/identity-store.test.ts` cover
MFA, step-up, passkeys, OIDC SSO (with a local identity provider helper) and linked identities. No mocks.
