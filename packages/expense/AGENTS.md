# @xone/expense

The product: the travel expense assistant built on `@xone/agent`. It owns config loading, exchange rates, weather,
its agent definition and prompt, the wiring, and its eval tasks. Generic file/notes/time tools come from
`@xone/tools`; the eval runner comes from `@xone/evals`.

## Rules

- Depends on `@xone/agent`, `@xone/tools`, `@xone/evals` and `@xone/contracts`. Never import from `apps/`.
- Every model-supplied path goes through `Workspace.resolve` (`@xone/tools/workspace`). It refuses anything outside the workspace
  (`../.env`, absolute paths). A new file tool must call it before touching the disk.
- Tools declare `resources` (the file names a call touches) so the permission policy can match them.
- Tool errors the model can act on are `Tool.Error`. Never invent rates or numbers in a tool.
- Rates go through the `Rates.Provider` port. Production uses `Rates.frankfurter()`; tests and replay use
  `Rates.fixture(recording)`.
- `Config.load` reads `xone.json` (walking up from the working directory, or `$XONE_CONFIG`) and the environment.
  It is the only place the environment is read. Call it from apps, not at import time.
- Cassettes must be re-recorded when the system prompt, a tool name, a tool description or its parameters change.
  Replay compares requests with the recording and fails on a difference. Run
  `bun run eval -- --record` (needs `OPENAI_API_KEY`), then `bun run eval -- --replay`, and commit
  `packages/expense/cassettes/`.

## Modules

| Module             | Owns                                                                                                                                                                                                                                                             |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `config.ts`        | `Config.load`: `xone.json` plus env into `Config.Resolved` (paths, key, port, model).                                                                                                                                                                            |
| `rates.ts`         | `Rates.Provider` port; adapters `frankfurter`, `record` (wraps a provider), `fixture` (from a recording).                                                                                                                                                        |
| `weather.ts`       | `Weather.Provider` port; adapters `openMeteo` (no key), `record`, `fixture` (from a recording).                                                                                                                                                                  |
| `tools.ts`         | `Tools.all({ workspaceDir, rates, weather })`: its own `convert_currency`, `get_weather`, plus `@xone/tools` files, time and notes.                                                                                                                              |
| `agents.ts`        | `Agents.all({ maxSteps })`: the `expense` agent (`Agent.define`).                                                                                                                                                                                                |
| `prompt.ts`        | `Prompt.SYSTEM`.                                                                                                                                                                                                                                                 |
| `assistant.ts`     | `Assistant.create(config, overrides)` (sync, used by evals) and `Assistant.load` (async: adds file agents, instructions, skills). Overrides: `model`, `rates`, `weather`, `store`, `workspaceDir`, `ruleset`, `tools`, `agents`, `promptPrefix`, `promptSuffix`. |
| `eval/tasks.ts`    | The eval tasks (`Evaluation.Task`). Each `check(result, context)` judges the result, not the wording.                                                                                                                                                            |
| `eval/expenses.ts` | `Expenses` ground truth, computed from `expenses.csv` with the same rates.                                                                                                                                                                                       |
| `eval/setup.ts`    | `EvalSetup.create(config, live?)`: plugs the assistant, rates and weather into `@xone/evals`; `CASSETTE_DIR`.                                                                                                                                                    |
| `script/eval.ts`   | `bun run eval` from the root: `Evaluation.run`, `print` and `save` from `@xone/evals`, results in `.xone/evals/`.                                                                                                                                                |

`cassettes/` holds one JSON file per task: `{ model, fixtures: { rates, weather } }`.

## Evals

- `live`: real model and rates, `--runs` times per task.
- `record`: real model once per task, saved to a cassette.
- `replay`: cassettes only. No key, no network. Same result every time.
- Each eval copies `workspace/` to a temp folder, runs with the memory store and `{ "*": "allow" }` rules, and
  removes the copy.

## Tests

`test/`: `config`, `tools`, `evaluation`. `test/lib/project.ts` has `tmpProject()` (a temp project with a small
`expenses.csv`) and fixture `rates`. Use `await using` for temp projects.
