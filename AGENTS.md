# Agent playground

Bun + Turborepo monorepo. Layout, run lifecycle and HTTP API: README.md. Per-package rules: `packages/<name>/AGENTS.md`,
`apps/server/AGENTS.md`, `apps/web/AGENTS.md`.

## Rules

- Dependencies point one way: `contracts <- agent <- (tools, evals) <- expense <- apps`. `apps/web` sees only
  `@xone/contracts`. `@xone/agent` never imports `tools`, `evals` or a product. `@xone/contracts` imports nothing
  internal. `tools` and `evals` know nothing about any product.
- Each provider SDK is imported by exactly one adapter file: `openai` by `packages/agent/src/model/openai.ts`,
  `@anthropic-ai/sdk` by `model/anthropic.ts`, `@modelcontextprotocol/sdk` by `tool/mcp.ts`. Everything else uses
  the `Model` and `Tool` ports.
- A new agent is a definition (`Agent.define`: prompt, tools, rules, model, limits), not new wiring. If adding one
  needs an engine change, the engine is missing a feature.
- Packages do not read the environment at import time and do not start servers. Apps load config and start things.
- `apps/` is thin wiring and I/O. Logic that two apps could share belongs in a package.
- A change to what the server sends starts in `packages/contracts` (the shape in `src/*.ts`, the route in
  `src/api.ts`), so server, client and web agree. Adding an event type also needs handling in
  `apps/web/modules/agent/lib/run-state.ts`.
- Behavior settings go in `xone.json` (schema: `packages/contracts/src/config.ts`; run `bun run generate` in
  `packages/contracts` after changing it). Secrets go in `.env` only.

## Checks

- Run `bun run check` and `bun run test` from the root before finishing.
- During focused work, run `bun typecheck` / `bun test` from the package directory. Never run `bun test` from the
  root: `bunfig.toml` points it at a folder that does not exist on purpose.
- `typecheck` uses `bun check`; `typecheck:tsc` uses the TypeScript compiler. When they disagree, tsc is right.
- After changing a prompt or a tool, re-record the eval cassettes (see `packages/expense/AGENTS.md`).

## Style Guide

Adapted from opencode's guide.

- Validate unknown values once at the boundary that owns them (HTTP body, config file, tool arguments, model
  reply), then pass typed values inward. Do not revalidate.
- Keep things in one function unless reused or the helper names a real concept. Put the happy path first and
  supporting helpers below it.
- Prefer `const`, early returns and ternaries over `let`, `else` and reassignment.
- Avoid `try`/`catch` where a `.catch()` on a promise is clearer. Avoid `any`.
- Prefer Bun APIs (`Bun.file`, `Bun.write`, `Bun.serve`).
- Prefer functional array methods over loops, except where order and `await` matter (tool calls, eval runs).
- Rely on inference; annotate exports and public interfaces.
- No semicolons, 120 columns (`bun run format`). `apps/web` keeps its own template style.

### Modules and imports

- Each module exports itself as a namespace on its first line: `export * as Permission from "./permission"`.
  Consumers import the namespace and qualify members: `import { Permission } from "@xone/agent/permission"`, then
  `Permission.create(...)`.
- Packages export `"./*": "./src/*.ts"`. Import the module path (`@xone/contracts/event`), not a barrel.
  Adapters sit in a folder next to their port: `@xone/agent/model/openai`, `@xone/agent/store/sqlite`.
- Never alias imports and never use `import * as`. When two modules own the same name (`Permission` in contracts and
  agent), import the contracts one as a type with a qualified alias only if both are needed in one file.
- Workspace packages ship TypeScript source; nothing is built before it is imported.

### Events

- Event types are `<domain>.<fact>` in past tense or state: `tool.called`, `permission.replied`, `run.finished`.
- Events record facts only. Derive views by folding them (`apps/web/modules/agent/lib/run-state.ts`).
- Every event has a per-run `seq` starting at 1. The store assigns it.

## Testing

- Avoid mocks. Use the real thing with a small adapter: the scripted model (`@xone/agent/model/scripted`), fixture
  rates (`Rates.fixture`), the memory store, and a real server on port 0 driven by the real `Client`.
- The store contract suite runs against both the memory and the SQLite adapter. A new adapter joins that suite.
- Evals are deterministic and offline with cassettes: `bun run eval -- --replay`.
- Test the implementation; do not copy logic into tests.
- Tests live in `<package>/test/`. Use `await using` with `tmpProject()` for anything that touches files.

## Commits

Conventional commits: `type(scope): summary`, types `feat`, `fix`, `docs`, `chore`, `refactor`, `test`; scope is one
package or app name (`contracts`, `agent`, `expense`, `server`, `web`) or omitted.
