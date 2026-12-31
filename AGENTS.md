# Yellow Duck

Bun + Turborepo monorepo. Layout, run lifecycle and HTTP API: README.md. Per-package rules: `packages/<name>/AGENTS.md`,
`apps/server/AGENTS.md`, `apps/chat/AGENTS.md`, `apps/studio/AGENTS.md`, `apps/landing/AGENTS.md`.

The product is **Yellow Duck** (Yellow Duck Chat, Yellow Duck Studio). `xone` stays only in technical identifiers that
deployments and integrations depend on: `@xone/*` packages, `XONE_*` variables, cookies, `xone_pat_` tokens, `X-Xone-*`
headers, the `xone` CLI, and image and volume names. Never show it to people as the product name.

## Rules

- Dependencies point one way: `contracts <- agent <- tools <- builder <- apps`.
  `apps/chat` and `apps/studio`
  see only `@xone/contracts` and `@xone/ui`, which imports nothing internal; `apps/landing` sees only `@xone/ui`. `@xone/agent` never imports `tools` or
  `builder`. `@xone/contracts` imports nothing internal.
  `tools` knows nothing about any product: it holds core built-in tools behind a native toolbox source; all product
  and service tools are Studio toolboxes (HTTP API operations or registry MCP servers).
- Each provider SDK is imported by exactly one adapter file: `openai` by `packages/agent/src/model/openai.ts`,
  `@anthropic-ai/sdk` by `packages/agent/src/model/anthropic.ts`, `@modelcontextprotocol/sdk` by
  `packages/agent/src/tool/mcp.ts` (client) and `apps/server/src/mcp/server.ts` (streamable HTTP server),
  `@a2a-js/sdk` by `apps/server/src/a2a/server.ts` (and its client by that endpoint's test),
  `oauth4webapi` by `apps/server/src/auth/oidc.ts`, and `@simplewebauthn/server` by
  `apps/server/src/auth/webauthn.ts`. Everything else uses the `Model` and `Tool` ports.
- Passkeys are WebAuthn credentials with single-use server-side challenges (5 minutes). RP ID and expected origins
  come from `XONE_ALLOWED_HOSTS` through app config, never from the request; passkeys count as a phishing-resistant
  factor for second-factor and passwordless sign-in.
- SSO routes are public: `GET /api/auth/sso/providers` lists provider names (and a Google or GitHub brand),
  `POST /api/auth/sso/start` requires an allowed `Origin` like login and builds the callback URI from it, and
  `GET /api/auth/sso/callback` is a top-level redirect from the identity provider so it needs no `Origin` and relies on
  a single-use server-side state transaction (OIDC also checks nonce) bound to a short-lived `HttpOnly` `SameSite=Lax`
  correlation cookie set at start. Provider client secrets
  are `Settings.Info` references resolved from an admin-owned encrypted secret
  through the secret keyring; values are never stored in settings. External identities are unique on provider +
  subject; email linking requires `email_verified` and an allowed domain.
- Mail goes through the `Mailer.Port` (`@xone/builder/mailer`); the console adapter logs only that a mail was sent,
  never addresses, subject, bodies or links. TOTP secrets are sealed with the same keyring as per-user secrets.
- Agents are data created through the API (`AgentSpec`), stored by `@xone/builder`. Never define one in code or files.
  If an agent needs an engine change, the engine is missing a feature.
- Packages do not read the environment at import time and do not start servers. Apps load config and start things.
- `apps/` is thin wiring and I/O. Logic that two apps could share belongs in a package.
- A call Chat newly makes also goes into `apps/chat/lib/api-access.ts`, or Chat answers it with 404.
- A change to what the server sends starts in `packages/contracts` (the shape in `src/*.ts`, the route in
  `src/api.ts`), so server, client and both sites agree. Adding an event type also needs handling in
  `packages/contracts/src/run-timeline.ts`.
- The API requires a session: cookie `__Host-xone_session` when Secure (`xone_session` when not, and the legacy
  `xone_session` name is still read for one release) for the sites, or a personal access token (`xone_pat_…`) from
  `/api/tokens` for clients. Personal access tokens carry scopes `read`, `write`, `admin` (`GET`/`HEAD` need `read`,
  unsafe methods need `write`, admin-policy routes need `admin`; only admins may grant `admin`).
  `apps/server/src/auth/policy.ts` classifies every `Api.routes` entry (`public`/`authenticated`/`recent`/`admin`/
  `admin-recent`; default deny); `recent` requires authentication within 10 minutes (`POST /api/auth/reauth`) and
  `admin-recent` also requires the admin role. New routes must be added there. Resource ownership/role checks live in
  `@xone/builder/src/access.ts`. The middleware also enforces the MFA enrollment grace gate
  (`403 mfa_enrollment_required`) and step-up (`401 reauth_required`). The server and both sites still refuse any
  `Host` not in `XONE_ALLOWED_HOSTS` (default localhost, 127.0.0.1, [::1]); only apps read that variable, and `Hosts`
  in `@xone/contracts/hosts` decides. Cookie writes, login and browser SSO/passkey/MFA starts require an allowed
  `Origin`.
- Every ID we make is a prefixed UUIDv7 from `Id.create(kind)`; a new kind adds its prefix to `Id.prefixes`.
  They sort by creation, and lists rely on that.
- Behavior settings live in persisted platform settings (`Settings.Info`, admin `GET/PUT /api/settings`), not a
  file, including auth settings `session`, `rateLimit`, `sso.providers` and `mfa`. Bootstrap secrets live in `.env`;
  per-user toolbox secrets are encrypted at rest through the write-only `GET/PUT/DELETE /api/secrets` API using the
  `XONE_SECRET_KEYS`/`XONE_SECRET_KEY_ACTIVE` keyring; TOTP secrets and SSO provider client secrets use the same
  keyring. Only admin/legacy toolboxes may resolve environment names (MCP headers also need `registry.allowEnv`);
  contributors resolve only their own secrets, and known secret values must be redacted from tests, records, events,
  notes and exports.
  Secret values are never returned. Auth audit facts are append-only and never carry passwords, tokens or digests.

## Checks

- Run `bun run check` and `bun run test` from the root before finishing.
- During focused work, run `bun typecheck` / `bun test` from the package directory. Never run `bun test` from the
  root: `bunfig.toml` points it at a folder that does not exist on purpose.
- `typecheck` uses `bun check`; `typecheck:tsc` uses the TypeScript compiler. When they disagree, tsc is right.

## Style Guide

Adapted from opencode's guide.

- Validate unknown values once at the boundary that owns them (HTTP body, bootstrap env, tool arguments, model
  reply), then pass typed values inward. Do not revalidate.
- Keep things in one function unless reused or the helper names a real concept. Put the happy path first and
  supporting helpers below it.
- Prefer `const`, early returns and ternaries over `let`, `else` and reassignment.
- Avoid `try`/`catch` where a `.catch()` on a promise is clearer. Avoid `any`.
- Prefer Bun APIs (`Bun.file`, `Bun.write`, `Bun.serve`).
- Prefer functional array methods over loops, except where order and `await` matter (tool calls, eval runs).
- Rely on inference; annotate exports and public interfaces.
- No semicolons, 120 columns (`bun run format`). `apps/chat`, `apps/studio` and `packages/ui` keep their own template style.

### Modules and imports

- Each module exports itself as a namespace on its first line: `export * as Permission from "./permission"`.
  Consumers import the namespace and qualify members: `import { Permission } from "@xone/agent/permission"`, then
  `Permission.create(...)`.
- Packages export `"./*": "./src/*.ts"`. Import the module path (`@xone/contracts/event`), not a barrel.
  Adapters sit in a folder next to their port: `@xone/agent/model/openai`, `@xone/agent/store/postgres`.
- Never alias imports and never use `import * as`. When two modules own the same name (`Permission` in contracts and
  agent), import the contracts one as a type with a qualified alias only if both are needed in one file.
- Workspace packages ship TypeScript source; nothing is built before it is imported.

### Events

- Event types are `<domain>.<fact>` in past tense or state: `tool.called`, `permission.replied`, `run.finished`.
- Events record facts only. Derive views by folding them (`packages/contracts/src/run-timeline.ts`).
- Every event has a per-run `seq` starting at 1. The store assigns it.

## UI

- `apps/chat`, `apps/studio` and `packages/ui` build screens with the Mantine installed here (9.9.x), through
  `@xone/ui` for anything they share. Read the `mantine` MCP tools before writing component code:
  `tools.mantine.search_docs` finds the page, `tools.mantine.get_item_props` and `tools.mantine.get_api` give the
  exact props and signatures, `tools.mantine.get_item_doc` returns one section. Its docs match the installed
  version; memory does not.
- The server is the root devDependency `@mantine/mcp-server`, configured in `.opencode/opencode.json`, so a fresh
  checkout only needs `bun install`.

## Testing

- Avoid mocks. Use the real thing with a small adapter: the scripted model (`@xone/agent/model/scripted`), the memory store, and a real server on port 0 driven by the real `Client`.
- The store contract suites run against the memory and the PostgreSQL adapters (the latter when
  `XONE_TEST_DATABASE_URL` is set). A new adapter joins its suite.
- A schema change is a new step at the end of the adapter's `STEPS`. Never edit a step that has shipped.
- Test the implementation; do not copy logic into tests.
- A test that reads a file outside its package and its dependencies lists it under `inputs` in the package's
  `turbo.json`, or `--affected` skips it when only that file changes.
- Tests live in `<package>/test/`. Use `await using` with `tmpProject()` for anything that touches files.

## Commits

Before committing or releasing, exclude employer and customer names, domains, credentials, internal URLs and
nonpublic material from files, commit metadata, PR text and release notes. Use the public repository identity.
Enable the [release guard](docs/security/release-guard.md) in local clones and Factory worktrees.

Conventional commits: `type(scope): summary`, types `feat`, `fix`, `docs`, `chore`, `refactor`, `test`; scope is one
package or app name (`contracts`, `agent`, `tools`, `builder`, `ui`, `server`, `chat`, `studio`) or omitted.

## Issue tracking

Work is tracked in Linear, team `AGE`. Do not track work in Markdown task lists or in beads (`bd`); the `.beads/`
folder and `bd` references in older documents are history.

- Before starting, read the issue, its comments and what blocks it. Do not start an issue that is blocked.
- Set the issue to In Progress when you start, and to Done only when every acceptance criterion is met. If something is
  left for a person, say so in a comment and leave the issue open.
- File work you discover as its own issue, linked to the one you were on. Search first, to avoid duplicates.
- Name the issue in the commit body: `Refs AGE-90`.
- Keep customer names, secrets and other private details out of issues.
- Without access to Linear, report the needed change at handoff instead of tracking it elsewhere.

The redesign in `docs/redesign/` is the "Company-controlled agents" project, with one milestone per phase. The documents
hold the design; the issues hold the status.

Do not commit or push unless the user or the orchestrator asks. At handoff, report changed files, checks run and issue
status.
