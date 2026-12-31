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
  `turbo.json`. CI runs only affected packages on pull requests into `dev`, and would skip the test otherwise.
- Tests live in `<package>/test/`. Use `await using` with `tmpProject()` for anything that touches files.

## Commits

Before committing or releasing, exclude employer and customer names, domains, credentials, internal URLs and
nonpublic material from files, commit metadata, PR text and release notes. Use the public repository identity.
Enable the [release guard](docs/security/release-guard.md) in local clones and Factory worktrees.

Conventional commits: `type(scope): summary`, types `feat`, `fix`, `docs`, `chore`, `refactor`, `test`; scope is one
package or app name (`contracts`, `agent`, `tools`, `builder`, `ui`, `server`, `chat`, `studio`) or omitted.

<!-- BEGIN BEADS INTEGRATION v:1 profile:full hash:bacef91e -->

## Issue Tracking with bd (beads)

**IMPORTANT**: This project uses **bd (beads)** for ALL issue tracking. Do NOT use markdown TODOs, task lists, or other tracking methods.

### Why bd?

- Dependency-aware: Track blockers and relationships between issues
- Git-friendly: Dolt-powered version control with native sync
- Agent-optimized: JSON output, ready work detection, discovered-from links
- Prevents duplicate tracking systems and confusion

### Quick Start

**Check for ready work:**

```bash
bd ready --json
```

**Create new issues:**

```bash
bd create "Issue title" --description="Detailed context" -t bug|feature|task -p 0-4 --json
bd create "Issue title" --description="What this issue is about" -p 1 --deps discovered-from:bd-123 --json
```

**Claim and update:**

```bash
bd update <id> --claim --json
bd update bd-42 --priority 1 --json
```

**Complete work:**

```bash
bd close bd-42 --reason "Completed" --json
```

### Issue Types

- `bug` - Something broken
- `feature` - New functionality
- `task` - Work item (tests, docs, refactoring)
- `epic` - Large feature with subtasks
- `chore` - Maintenance (dependencies, tooling)

### Priorities

- `0` - Critical (security, data loss, broken builds)
- `1` - High (major features, important bugs)
- `2` - Medium (default, nice-to-have)
- `3` - Low (polish, optimization)
- `4` - Backlog (future ideas)

### Workflow for AI Agents

1. **Check ready work**: `bd ready` shows unblocked issues
2. **Claim your task atomically**: `bd update <id> --claim`
3. **Work on it**: Implement, test, document
4. **Discover new work?** Create linked issue:
   - `bd create "Found bug" --description="Details about what was found" -p 1 --deps discovered-from:<parent-id>`
5. **Complete**: `bd close <id> --reason "Done"`

### Quality

- Use `--acceptance` and `--design` fields when creating issues
- Use `--validate` to check description completeness

### Lifecycle

- `bd defer <id>` / `bd supersede <id>` for issue management
- `bd stale` / `bd orphans` / `bd lint` for hygiene
- `bd human <id>` to flag for human decisions
- `bd formula list` / `bd mol pour <name>` for structured workflows

### Sync

bd stores issue history in Dolt:

- Each write auto-commits to Dolt history
- Use `bd dolt push`/`bd dolt pull` for remote sync
- Do not treat `.beads/issues.jsonl` as the sync protocol

**Architecture in one line:** issues live in a local Dolt DB; sync uses `refs/dolt/data` on your git remote; `.beads/issues.jsonl` is a passive export. See https://github.com/gastownhall/beads/blob/main/docs/core-concepts/sync-concepts.md for details and anti-patterns.

### Important Rules

- ✅ Use bd for ALL task tracking
- ✅ Always use `--json` flag for programmatic use
- ✅ Link discovered work with `discovered-from` dependencies
- ✅ Check `bd ready` before asking "what should I work on?"
- ❌ Do NOT create markdown TODO lists
- ❌ Do NOT use external issue trackers
- ❌ Do NOT duplicate tracking systems

For more details, see README.md and https://github.com/gastownhall/beads/blob/main/docs/getting-started/quickstart.md.

## Agent Context Profiles

The managed Beads block is task-tracking guidance, not permission to override repository, user, or orchestrator instructions.

- **Conservative (default)**: Use `bd` for task tracking. Do not run git commits, git pushes, or Dolt remote sync unless explicitly asked. At handoff, report changed files, validation, and suggested next commands.
- **Minimal**: Keep tool instruction files as pointers to `bd prime`; use the same conservative git policy unless active instructions say otherwise.
- **Team-maintainer**: Only when the repository explicitly opts in, agents may close beads, run quality gates, commit, and push as part of session close. A current "do not commit" or "do not push" instruction still wins.

## Session Completion

This protocol applies when ending a Beads implementation workflow. It is subordinate to explicit user, repository, and orchestrator instructions.

1. **File issues for remaining work** - Create beads for anything that needs follow-up
2. **Run quality gates** (if code changed) - Tests, linters, builds
3. **Update issue status** - Close finished work, update in-progress items
4. **Handle git/sync by active profile**:
   ```bash
   # Conservative/minimal/default: report status and proposed commands; wait for approval.
   git status

   # Team-maintainer opt-in only, unless current instructions forbid it:
   git pull --rebase
   bd dolt push
   git push
   git status
   ```
5. **Hand off** - Summarize changes, validation, issue status, and any blocked sync/commit/push step

**Critical rules:**

- Explicit user or orchestrator instructions override this Beads block.
- Do not commit or push without clear authority from the active profile or the current user request.
- If a required sync or push is blocked, stop and report the exact command and error.

<!-- END BEADS INTEGRATION -->
