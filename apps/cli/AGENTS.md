# @xone/cli

The `xone` command-line client for toolbox manifests. It keeps manifests in git and pushes them from CI. It is
thin wiring over `@xone/contracts`: `Client` handles every typed route, and `src/transport.ts` follows the
`Api.routes.toolbox.importManifest` / `export` route table for the two manifest calls `Client` does not expose yet.

## Rules

- Depends only on `@xone/contracts` and `@xone/builder` (local manifest validation uses the same conversion as server
  import). Never import from another app outside tests.
- Reads the environment at run time in `Connection.connect`; never at import time and never starts a server.
- A bearer token comes from `XONE_TOKEN`, or by signing in with `XONE_EMAIL` + `XONE_PASSWORD` and creating a personal access token.
  `--url` overrides `XONE_SERVER_URL`, which defaults to `http://localhost:${XONE_PORT || 3001}`. Never print tokens.
- `push` imports as a draft and never publishes; `--submit` submits that exact returned draft version for review.
  The target toolbox is `--id`, or the unique server toolbox with the manifest's `name`.
- `diff` compares the local manifest with the exported published version and ignores `version`. It exits 1 on
  differences; `--json` prints `{ toolboxID, publishedVersion, differences }`.
- `pull` exports the draft, or `--version`, as YAML by default (JSON when `--out` ends in `.json` or `--format json`).
- `test` runs the manifest's saved `tests` through `client.toolbox.test` and never confirms a write or destructive
  case: those are reported as skipped. Status classes like `2xx` (and non-2xx codes parsed from the server's failure)
  are checked; exact 2xx codes and `matchesOutputSchema` cannot be verified from the current `TestResult`.
- `validate` without `--server` runs local schema and builder validation, resolving relative OpenAPI documents next to
  the manifest. `--server` also validates the stored draft for `--id` or the manifest's toolbox name.
- Errors and validation failures write to stderr and exit non-zero; `--json` writes structured success/validation
  results to stdout. Usage errors exit 2.

## Modules

| Module          | Owns                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------ |
| `main.ts`       | Entrypoint: passes `process.argv.slice(2)` to `Cli.run` and sets the exit code.                  |
| `cli.ts`        | Argument parsing, command handlers, output formatting, `USAGE`.                                  |
| `connection.ts` | Server origin, bearer token from env or sign-in with a token, and the typed `Client`.             |
| `transport.ts`  | Manifest import/export through the contracts route table and typed error bodies.                 |
| `manifest.ts`   | Reads YAML/JSON manifests and adjacent OpenAPI documents; schema parse and raw name lookup.      |
| `validate.ts`   | Local validation with `@xone/builder/toolbox-manifest` and error formatting.                     |
| `diff.ts`       | Pure structural diff between published and local manifests; formatting paths.                    |
| `test-case.ts`  | Pure evaluation of one saved test case against a `Toolbox.TestResult` (skips unconfirmed tests). |
| `errors.ts`     | Usage and CLI errors and message extraction.                                                     |

## Tests

`bun test` inside `apps/cli` starts the real server on port 0 with memory stores (via the server's test harness) and
runs the CLI entrypoint in a subprocess against it and a local HTTP upstream. Pure tests cover the diff and test
evaluator. No mocks.
