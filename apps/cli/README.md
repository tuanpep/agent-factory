# xone CLI

Keep toolbox manifests in git and validate, diff, push, pull or test them from a terminal or CI. The database stays
the store; a manifest is portable input/output for `ToolboxManifest.Info` (`xone.dev/toolbox/v1`).

```bash
# Against a local server with `bun run dev` or `bun run dev:server`
export XONE_SERVER_URL=http://localhost:3001
export XONE_TOKEN=...                    # personal access token from POST /api/tokens
# or let the CLI obtain one:
export XONE_EMAIL=admin@example.com
export XONE_PASSWORD=change-this-password

bun run xone toolbox validate orders.yaml
bun run xone toolbox diff orders.yaml
bun run xone toolbox push orders.yaml --submit --note "Sync orders manifest"
bun run xone toolbox pull orders --out orders.yaml
bun run xone toolbox test orders.yaml --id tbx_...
```

`bun run xone` from the repo root runs `apps/cli/src/main.ts`; from `apps/cli` use `bun run start -- ...` or put the
`xone` bin on your path with `bun link`.

## Options and environment

| Name                          | What it does                                                                                              |
| ----------------------------- | --------------------------------------------------------------------------------------------------------- |
| `--url <url>`                 | Server origin. Defaults to `XONE_SERVER_URL`, then `http://localhost:${XONE_PORT                          |     | 3001}`. |
| `XONE_TOKEN`                  | Bearer token sent on every API call.                                                                      |
| `XONE_EMAIL`, `XONE_PASSWORD` | When `XONE_TOKEN` is unset, sign in and create a personal access token.                                   |
| `--json`                      | Print structured results to stdout for `validate`, `diff`, `push` and `test`.                             |
| `--id <toolbox-id>`           | Target a specific toolbox instead of resolving the manifest's `name` (or the positional name for `pull`). |

Tokens are read at run time and never printed. Usage errors exit `2`; validation, API, diff and test failures exit `1`
and print to stderr. `push` uses `--expected-draft-version <n>` for an optimistic draft check; a stale draft answers the
server's `409 conflict`.

## Commands

- **`validate [manifest] [--server] [--id <id>]`** — Without `--server`, reads the YAML or JSON manifest, resolves
  OpenAPI documents referenced by relative `sources[].document` paths, and runs the same validation and conversion as
  server import. With `--server`, also calls `POST /api/toolboxes/:id/validate` on the stored draft for `--id` or the
  manifest's toolbox name. A manifest alone is optional when validating a server draft by `--id`.
- **`diff <manifest> [--id <id>]`** — Exports the toolbox's published version and prints structural differences against
  the local manifest (`+ path: value`, `- path: value`, `~ path: before -> after`). `version` is ignored because the
  server computes it. Exits `1` when anything differs or there is no published version; `--json` prints the array.
- **`push <manifest> [--id <id>] [--expected-draft-version <n>] [--submit] [--note <text>]`** — Validates locally, finds
  the target by `--id` or the unique toolbox with the manifest's `name` (creating one when absent), and imports the
  manifest as a draft through `POST /api/toolboxes/import`. It never publishes. `--submit` submits the returned draft
  version for review; `--note` accompanies that submission.
- **`pull <toolbox> [--id <id>] [--version <n>] [--format yaml|json] [--out <file>]`** — Exports the latest draft, or a
  named version, through `GET /api/toolboxes/:id/export`. Prints YAML by default (JSON when `--format json` or the
  `--out` file ends in `.json`); `--out` writes the file relative to the current directory.
- **`test <manifest> [--id <id>]`** — Runs the manifest's saved `tests` through `POST /api/toolboxes/:id/test` against
  the target draft. Only read-only cases execute; write and destructive cases come back with `confirmationRequired`
  and are reported as `SKIP` without confirming. `expect.status` checks status classes such as `2xx` (and the status of
  a non-2xx failure). The current server test result does not report an exact 2xx code or output schema, so exact 2xx
  numbers and `matchesOutputSchema` are reported as failures rather than assumed.

## Notes

- `auth` and `tests` are part of the v1 manifest schema, but the current server does not store them in a toolbox spec;
  `validate` and `push` report that limitation with field paths. `test` reads saved cases from the local manifest file.
- The typed `Client` in `@xone/contracts` has no manifest methods yet; `src/transport.ts` uses the same route table
  (`Api.routes.toolbox.importManifest` / `export`), bearer token and `ErrorBody` mapping for those two calls.
