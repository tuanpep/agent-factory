# Phase 4: authentication, ownership, per-user credentials and audit

Status: historical Phase 4 security baseline, replacing the original trusted-local-only boundary. For current
cookie names, PAT scopes, MFA, route policy and secrets use [Authentication](../../README.md#authentication-roles-and-secrets)
and [policy](../../apps/server/src/auth/policy.ts). The endpoint and cookie details below describe Phase 4.

## Accounts, sessions and bootstrap

- Local accounts live in the `identity` PostgreSQL scope: `account` (unique case-insensitive email, role, argon2id
  password hash, disabled flag) and `auth_session` (SHA-256 digest of an opaque 32-byte session token, user, expiry).
  Accounts are only `admin` or `contributor`.
- Browser sign-in is `POST /api/auth/login`, which sets the `xone_session` cookie: `HttpOnly; Path=/; SameSite=Lax;
  Max-Age=604800`, plus `Secure` when `XONE_COOKIE_SECURE=1`/`true`. The browser login response never contains the
  session token. Login rotates any previous cookie session.
- Non-browser clients use `POST /api/auth/token` and send `Authorization: Bearer <token>`; that route does not set a
  cookie. The typed `Client` accepts `token` in its options.
- Chat has its own `/login` page and redirects API calls that answer 401 to `/login` (except login/me); it shares the
  same `xone_session` cookie with Studio when both sites are on the same host.
- `POST /api/auth/logout` revokes the current session. Disabling an account or resetting its password revokes all of its
  sessions. Changing a password verifies the old password, revokes all sessions and clears the cookie, so the user signs
  in again with the new password.
- The first admin is created at startup only when no accounts exist, from `XONE_BOOTSTRAP_ADMIN_EMAIL`,
  `XONE_BOOTSTRAP_ADMIN_PASSWORD` (at least 12 characters) and optional `XONE_BOOTSTRAP_ADMIN_NAME` (default `Admin`).
  Existing accounts are never overwritten and passwords are never logged. Missing bootstrap settings with an empty
  account table fail startup with a clear message; there is no public first-run setup route.
- Login failures use a generic message, verify against a dummy hash for unknown emails, and are throttled in memory by
  normalized email (client-supplied forwarding headers are ignored), with expired entries pruned and the map capped.
  This throttle is per server process, not a distributed rate limiter.
- CSRF is enforced on the server, not only in the Next.js proxy: unsafe methods (`POST`, `PUT`, `PATCH`, `DELETE`)
  authenticated by cookie require an allowed `Origin` host under the same `XONE_ALLOWED_HOSTS` rules as `Host`.
  `POST /api/auth/login` is origin-checked too. Bearer-authenticated calls are exempt because they do not rely on ambient
  credentials. The existing `Host` check remains first as a DNS-rebinding defense.

## Route policy and roles

`apps/server/src/auth/policy.ts` classifies every route in `Api.routes` as `public`, `authenticated` or `admin`; an
unclassified API route is denied. `HEAD` requests match the `GET` route's policy, so Hono's HEAD-to-GET dispatch cannot
skip authentication. A test iterates every route and fails if one is missing from the matrix.

- `public`: `health.get`, `auth.login`, `auth.token`.
- `admin`: user management, user password reset, agent create/update/delete, registry create/update/remove/test, MCP
  review accept and skill file upload/remove, settings update and ceiling update, toolbox direct publish/rollback/approve/
  reject, review queue, and the audit export.
- `authenticated`: everything else, including catalog reads, agent/registry/toolbox reads, self secrets, self password
  change, run/session/search/permission routes, Chat preferences, and toolbox create/update/validate/test/import/submit.

Resource-level checks live in `@xone/builder/src/access.ts`, not only in handlers:

- A toolbox records its `ownerID` (legacy rows have `NULL`). The owner or an admin may update, delete, test or import it.
- Any authenticated user may create a toolbox; the creator becomes its owner.
- A contributor can edit and test their own draft and submit it for review. Contributors cannot publish, roll back,
  approve or reject.
- Direct publish is allowed only for an admin acting on a legacy (ownerless) or their own toolbox. A contributor-owned
  toolbox is published only through admin approval of its pending review.
- Rollback publishes immediately, so it is admin-only and follows the same direct-publish ownership rule.
- Runs, sessions, search, saved approvals and permissions remain shared among authenticated users. This phase adds
  accounts and toolbox ownership, not per-user run isolation; do not treat it as a cloud multi-tenant boundary.

## Contribution and review workflow

Published toolbox versions remain immutable. Review state is a separate `toolbox_review` record, not a status mutation
of `toolbox_version`:

1. `POST /api/toolboxes/:id/submit` (owner or admin) creates a `pending` review bound to the current immutable draft
   `(version, hash)` with optimistic expected versions. Submitting supersedes an earlier pending review for that toolbox.
2. Saving a draft (`update` or `import`) supersedes any pending review for the old draft, so an admin cannot approve
   content that has since changed.
3. `POST /api/toolboxes/:id/reviews/:reviewID/approve` (admin) checks expected head versions, requires the review to be
   pending and still matching the stored draft version and hash, re-validates the spec, and checks that every credential
   reference exists for the version owner. It then publishes a new immutable version (new version number, snapshots,
   `publishedAt`) and marks the review `approved` with the reviewer, `publishedVersion` and `decidedAt`. Approval and
   publication are atomic in the Postgres adapter.
4. `POST /api/toolboxes/:id/reviews/:reviewID/reject` (admin) marks a pending review `rejected` with reviewer, note and
   decision time; it does not mutate the draft or published versions.
5. `GET /api/toolboxes/:id/reviews` lists a toolbox's reviews. `GET /api/toolbox-reviews` (admin) is the pending/all review
   queue. Toolbox summaries/details expose owner, latest review state and review record; Studio shows submit/approve/reject
   controls by role and hides direct publish from contributors.

Optimistic conflicts use the existing typed 409 `Toolbox.Conflict` response with the latest detail. A stale review cannot
publish changed content. Existing agent pins and run recovery keep using the published immutable version and its
definition hashes.

## Per-user credentials and selected secret backend

Selected backend: **AES-256-GCM encrypted database secrets**, stored in the `secret` PostgreSQL scope as
`user_secret(owner_id, name, key_id, alg, nonce, ciphertext, created_at, updated_at)`. Environment references remain only
for admin-owned/legacy toolboxes and the existing MCP `registry.allowEnv` behavior.

- The keyring is supplied by the app, never read by `@xone/builder`: `XONE_SECRET_KEYS` is a comma-separated list of
  `id:base64key` entries (each key must decode to 32 bytes) and `XONE_SECRET_KEY_ACTIVE` names the key new writes use. If
  either variable is set, malformed configuration fails startup; if neither is set, secret writes are refused with a clear
  error and environment-backed admin/legacy toolboxes keep working. Plaintext is never stored as a fallback.
- Each write uses a fresh 12-byte random nonce, 128-bit GCM tag, and AAD `xone:secret:v1:<ownerID>:<name>`, so a ciphertext
  cannot be moved between owners or names. The stored row carries the key ID, algorithm, nonce and ciphertext only.
- Secret values must be 8-8192 characters, non-whitespace-only and free of control characters, so a contributor cannot
  poison redaction with a trivial string.
- Secret API routes are self-only and write-only: `GET /api/secrets` returns metadata (`name`, `updatedAt`),
  `PUT /api/secrets/:name` takes `{ value }` and returns metadata, `DELETE /api/secrets/:name` removes it. Responses,
  metadata, prompts, tool definitions, test records, events, review notes and audit exports never contain a secret value.
- Credential resolution is scoped to the toolbox version's owner. Draft tests use the draft owner; published/compiled
  tools use the published version's recorded `ownerID`/`envFallback`. If an owner has a secret with that name it is used
  first. Only toolboxes marked `envFallback` (admin-created or legacy ownerless rows) may fall back to environment lookup,
  and the server's live `isAdminOwner` check must still see the owner as an admin (a demoted admin loses env fallback on
  their toolboxes); contributor-owned toolboxes never resolve environment names, so a contributor cannot reference
  `OPERATOR_SECRET` or a secret by name and send it to an author-controlled host. Copying another user's toolbox
  spec cannot resolve that user's secrets.
- Approval requires each referenced credential to resolve for the version owner; missing secrets produce field errors and
  no publication. Disabling or deleting a secret fails future calls closed; it never falls back to another user's secret or
  environment.
- Redaction is scoped, not global. Environment fallback values (allowlisted `registry.allowEnv` names plus env names
  referenced by toolboxes with effective admin/legacy fallback) plus only the credentials referenced by that owner's
  toolbox spec are used for toolbox test previews/results/records, version details, MCP definitions and review notes.
  Run store writes, checkpoints and live streamed deltas use environment fallback values plus the credentials referenced
  by the toolbox versions pinned by that run; sessions without a run context use environment fallback values only. The
  audit export redacts each call with its pinned toolbox version's values. `redactValue` never rewrites object keys. A
  contributor's secret values therefore cannot corrupt other users' events, specs or exports, and a contributor spec
  referencing an env name does not add that env value to redaction. Auth and secret request bodies are never logged.
- Rotation: add a new key to `XONE_SECRET_KEYS` and set it active, re-save the affected secrets (each write uses the active
  key), then remove the old key only after no `user_secret` row references its `key_id`. There is no key-rotation UI in this
  phase.

Honest threat model: encryption protects database files, backups and SQL read access that does not also have the keyring
from reading secret values. It does not protect a compromised server process (which decrypts secrets for tool execution and
redaction), an attacker holding both the database and the keyring, or rollback/replay of an older ciphertext row. The
single-tenant process keeps decrypted values in memory for synchronous tool execution and redaction; this is not a
process-isolation boundary. The decrypted secret cache is loaded at startup and updated by local writes only: deleting or
rotating a secret on one process does not invalidate another running process's cache until a local write or restart, so
multi-process revocation needs a shared invalidation mechanism (or restart).

## Audit export

`GET /api/audit/toolbox-calls` is admin-only and returns a JSON attachment (`Content-Disposition`, `Cache-Control:
no-store`) of `Audit.Export`: `{ generatedAt, items, truncated }`. Each call item contains the fields from the stored
`tool.finished` event that carries a toolbox `pin`: `runID`, `seq`, `time`, `callID`, `tool`, `toolboxID`,
`toolboxVersion`, `definitionHash`, `targets` (permission resources), `approval` (`allowed`/`denied`/`rejected`/`none`),
`outcome` (`ok`/`error`) and `durationMs`. Tool output, arguments and task text are never included.

Filters are `from`, `to`, `toolboxID`, `runID` and `limit` (default 1000, max 10000), with `truncated` telling whether
more matched. All exported strings pass through the same known-secret redaction before return. Publication and review
decisions are durable in `toolbox_review` and visible through the toolbox review routes; a separate publication audit
index and a production-scale audit store are future work.

## Migrations and tests

- New PostgreSQL migrations: `identity` scope (`account`, `auth_session`), `secret` scope (`user_secret`), and a new
  appended `toolbox` step (`owner_id`/`env_fallback` columns on `toolbox` and `toolbox_version`, `toolbox_review` table
  with one pending review per toolbox). Legacy toolbox rows get `owner_id NULL` and `env_fallback true`.
- Server tests cover the route-policy table (including HEAD following the GET policy), unauthenticated/role/ownership
  denials, token/cookie login, Origin CSRF, session rotation/revocation, password change/reset, user management, login
  throttle hardening, demoted-admin env-fallback refusal, rollback refusal on contributor-owned toolboxes, review
  submit/approve/reject/supersede and stale conflicts, write-only per-owner secrets and env-fallback refusal, redaction in
  results/versions/audit, and admin-only audit export. Builder and contracts tests cover schemas, ID kinds,
  identity/secret stores, AES-GCM AAD/roundtrip, secret-value validation, scoped redaction/cross-user isolation/per-run
  pins/object-key preservation, ownership and audit mapping. Chat unit tests cover safe login redirects and 401 handling.
  PostgreSQL suites run when `XONE_TEST_DATABASE_URL` is set; the memory adapters always run.

## Known limitations / follow-ups

- Runs, sessions, approvals and artifacts remain visible to all authenticated users; per-run ownership is not part of
  phase 4. Toolbox execution uses the published version owner's credentials, not the run starter's identity; per-actor
  credential selection during a run would require threading actor identity through the engine and run records.
- The login throttle and last-admin/user checks are in-memory and single-process. A distributed deployment needs a shared
  limiter and transactional user invariants.
- The decrypted per-user secret cache is process-local (see threat model): deletion/rotation on one process does not
  invalidate another running process until a local write or restart.
- No UI for secret key rotation or user self-registration; admins manage users, and bootstrap is env-only.
- No `viewer` role; adding one needs a third policy column and route matrix update.
- Old proposals and the 2026-12-15 profile survey still describe the pre-auth state as historical context.
