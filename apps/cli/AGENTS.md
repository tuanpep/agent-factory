# @xone/cli

The `xone` command-line client for toolbox and registry/agent manifests. It keeps manifests in git and pushes them
from CI. It is thin wiring over `@xone/contracts`: `Client` handles every typed route, and `src/transport.ts` follows
the `Api.routes.toolbox.importManifest` / `export` route table for the two toolbox manifest calls `Client` does not
expose yet. Registry and agent manifests use the typed `Client` methods (`registry|agent.export|import|versions`).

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
- `agent test` runs every saved case of the newest published version (`--version`, or `--draft`) through
  `client.agentTest`, scripted unless `--model agent`. `--gate` runs them through `agent.compareReleases` instead and
  also fails on the release policy's blockers; an agent without a policy or without cases exits 1, never silently
  passes. `--json` omits run manifests.
- `validate` without `--server` runs local schema and builder validation, resolving relative OpenAPI documents next to
  the manifest. `--server` also validates the stored draft for `--id` or the manifest's toolbox name.
- `xone skill|prompt|policy|agent validate|diff|push|pull` reads the portable formats: a skill folder with
  `SKILL.md` and files beside it or in subfolders (or the exported zip), a prompt Markdown file with YAML frontmatter, and
  policy/agent YAML with their `apiVersion`. `diff` compares against the latest published version (or `--version`)
  and ignores round-trip metadata (`version`, `xone-id`, and `lock` unless `--lock`). `push` imports a draft and never
  publishes; `--expected-draft-revision` guards it, and `agent --locked` verifies the lock. `pull` exports the draft
  or a named version; a skill writes a folder (or `.zip` when `--out` ends in `.zip`), prompt writes Markdown,
  policy/agent write YAML, and `--format json|yaml|md|zip` overrides.
- `xone <kind> promote <name-or-id>` and `xone promote <kind> <name-or-id>` publish the server draft by saving it with
  the admin update route (the same rights as Studio) and optional `--changelog`. A contributor token gets the
  server's 403. `--id` targets an ID directly; names resolve case-insensitively and are refused when ambiguous.
- `xone plugin preview|apply <folder>` imports an Agent Plugin through `client.plugin`: `apply` writes drafts (only
  the named item keys, when given). `plugin.ts` sends only what the server reads, refuses links and leaves out `.git`.
  Text from a package or the server goes through `Plugin.printable` before it reaches the terminal.
- `xone plugin export <item>... --name --out` writes published skills and HTTP MCP servers (`client.plugin.export`)
  as a plugin folder. The folder must be new or empty (there is no overwrite flag), server paths are checked before
  anything is written, every omission is printed, and it exits 1 when a listed item is not in the package at all.
- Errors and validation failures write to stderr and exit non-zero; `--json` writes structured success/validation
  results to stdout. Usage errors exit 2.

## Modules

| Module           | Owns                                                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------------------- |
| `main.ts`        | Entrypoint: passes `process.argv.slice(2)` to `Cli.run` and sets the exit code.                                     |
| `cli.ts`         | Argument parsing, command handlers, output formatting, `USAGE`.                                                     |
| `connection.ts`  | Server origin, bearer token from env or sign-in with a token, and the typed `Client`.                               |
| `transport.ts`   | Manifest import/export through the contracts route table and typed error bodies.                                    |
| `manifest.ts`    | Reads YAML/JSON toolbox manifests and adjacent OpenAPI documents; schema parse and raw lookup.                      |
| `formats.ts`     | Parses skill/prompt/policy/agent files and exports (zip, Markdown, YAML), strict validation and diff normalization. |
| `plugin.ts`      | Reads an Agent Plugin folder into an upload, writes an exported one and formats both reports.                       |
| `validate.ts`    | Local validation with `@xone/builder/toolbox-manifest` and error formatting.                                        |
| `diff.ts`        | Pure structural diff between published and local manifests; formatting paths.                                       |
| `test-report.ts` | Agent test entries, counts and the text summary: trials, conversations and the gate.                                |
| `test-case.ts`   | Pure evaluation of one saved test case against a `Toolbox.TestResult` (skips unconfirmed tests).                    |
| `errors.ts`      | Usage and CLI errors and message extraction.                                                                        |

## Tests

`bun test` inside `apps/cli` starts the real server on port 0 with memory stores (via the server's test harness) and
runs `Cli.run` in-process against it and a local HTTP upstream (`runCli`), because one process per command made the
suite time out in CI. `main.test.ts` runs the entrypoint in a subprocess (`spawnCli`). The suite covers the toolbox
commands plus skill/prompt/policy/agent validate, diff, push, pull, promote, locks, admin rights and agent tests with
release gates. Pure tests cover the diff and test evaluator. No mocks.
