# xone CLI

Keep toolbox, skill, prompt, policy and agent manifests in git and validate, diff, push, pull or promote them from a
terminal or CI. The database stays the store; a manifest is portable input/output for `ToolboxManifest.Info`
(`xone.dev/toolbox/v1`), Agent Skills folders (`SKILL.md`), prompt Markdown, and policy/agent YAML (`apiVersion:
xone.dev/policy/v1` / `xone.dev/agent/v1`).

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

# Registry items and agents: keep the folder/file in git, push drafts, promote explicitly
bun run xone skill validate skills/leave-policy
bun run xone skill push skills/leave-policy --expected-draft-revision 2
bun run xone prompt diff prompts/system-rules.md
bun run xone policy pull spend-approval --version 1 --out spend-approval.yaml
bun run xone agent push agents/travel-planner.yaml --locked
bun run xone promote agent travel-planner --changelog "Release travel planner"
bun run xone agent test travel-planner --gate --json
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

## Registry and agent manifests

`xone skill|prompt|policy|agent <command>` reads the portable formats from proposal 4.8:

- **skill**: a folder named after the item with `SKILL.md` and its attached files beside it or in subfolders, or the
  exported `.zip` (or a `SKILL.md` alone). Symbolic links are refused and `.git` is skipped. Frontmatter has `name`, `description` and
  optional `metadata.{category,version,xone-id}` (other string keys are dropped); the body is everything after the
  closing `---`.
- **prompt**: one Markdown file with the same frontmatter mapping and a non-empty body.
- **policy**: YAML/JSON with `apiVersion: xone.dev/policy/v1`, head fields, `rules` and `noRemember`.
- **agent**: YAML/JSON with `apiVersion: xone.dev/agent/v1`, head fields, refs by `name` plus `label` or `version`, and
  optional `lock`.

Every object is strict: unknown keys are refused. `validate <manifest>` checks locally and writes field errors at
their paths (`--json` prints `{ local: { ok, errors } }`). `diff <manifest>` resolves the item by `--id` or manifest
name, exports the latest published version (or `--version <n>`), ignores `version`/`xone-id` (and `lock` unless
`--lock`), and exits 1 on differences. `push <manifest>` validates and imports a draft through the real `Client`; it
never publishes. `--expected-draft-revision <n>` is the server's optimistic guard, and `agent push --locked` asks
the server to verify every lock entry. A new agent also takes `--owner`, `--backup` and `--purpose`. In enforce mode
the owner and purpose are required; in observe mode a missing owner defaults to the signed-in person. `pull <name-or-id>` exports the draft or `--version`; a skill writes a folder
when `--out` is a path (or the zip bytes when it ends in `.zip`), prompt writes Markdown, policy/agent write YAML, and
`--format json|yaml|md|zip` selects another form. Agent exports accept `--lock`.

`xone <kind> promote <name-or-id>` (or `xone promote <kind> <name-or-id>`, or `xone promote <id>` when the ID prefix
names the kind) publishes the current server draft through the admin update route with an optional
`--changelog <text>`. It needs the same admin rights as Studio, so a contributor token is refused with 403. Names
resolve case-insensitively and are refused when more than one matches; `--id` targets an ID directly.

## Agent Plugins

`xone plugin preview <folder>` reads an [Agent Plugin](https://github.com/agentplugins/agent-plugins-spec) folder
and prints what importing it would do: each skill, MCP server and hook as `create`, `update`, `unchanged`, `conflict`
or `skipped` with the reason, the headers that need a secret, and drafts edited here since the last import. It saves
nothing.

`xone plugin apply <folder> [<item-key>...]` writes drafts and never publishes. Without keys (such as `skill:refunds`
or `mcp:orders`) it writes everything to create or update except edited drafts; naming a key overwrites that one too.
It exits 1 when an item is in conflict, or a named item is skipped. Writing a skill needs a sign-in within the last 10
minutes: unset `XONE_TOKEN` and set `XONE_EMAIL` and `XONE_PASSWORD`, or use a token created just now.

Only `plugin.json`, `mcp.json`, `hooks.json` and the folders under `skills/` are sent, without `.git`. Symbolic links
among them are refused, and the size and file limits are checked before files are read.

`xone plugin export <item>... --name <plugin-name> --out <folder>` writes published skills and HTTP MCP servers as an
Agent Plugin folder, with optional `--version` and `--description` for `plugin.json`. An item is an ID, `skill:<name>` or
`mcp:<toolbox-name>`, each optionally `@<version>` (the newest published one otherwise). It prints what was included and
everything left out with why, such as credentials. The folder must be new or empty; nothing is overwritten. It exits 1
when a listed item is not in the package at all, and writes nothing when none is.

## Agent tests

`xone agent test <name-or-id>` runs the agent's saved test cases against its newest published version (or
`--version <n>`, or `--draft`) and prints one line per case, with the pass rate of repeated trials and the turns of a
conversation, then the totals. `--model agent` uses the agent's configured model instead of the scripted one.

`--gate` checks the agent's release policy for `--label` (default `production`): the server compares the version with
what the label points to, stores the report, and any blocker fails the command. It needs a published version and a
policy. `--json` prints `{ agentID, target, model, passed, summary, gate, cases }`.

It exits 0 only when every case passed and the gate, if asked for, was met. No saved cases, or `--gate` without a
policy, exit 1. Running tests needs an admin token.

## Notes

- `auth` and `tests` are part of the v1 manifest schema, but the current server does not store them in a toolbox spec;
  `validate` and `push` report that limitation with field paths. `test` reads saved cases from the local manifest file.
- The typed `Client` in `@xone/contracts` has no manifest methods yet; `src/transport.ts` uses the same route table
  (`Api.routes.toolbox.importManifest` / `export`), bearer token and `ErrorBody` mapping for those two calls.
