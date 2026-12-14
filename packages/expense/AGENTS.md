# @xone/expense

The product: the travel expense assistant built on `@xone/agent`. It owns exchange rates, its agent
definition and prompt, its toolset, and its eval tasks. Config loading and the generic wiring (`Host`) live in
`@xone/agent`; this package only hands `Host` its agents and tools. Generic file/notes/time tools come from
`@xone/tools`; the eval runner comes from `@xone/evals`.

## Rules

- Depends on `@xone/agent`, `@xone/tools`, `@xone/evals` and `@xone/contracts`. Never import from `apps/`.
- Every model-supplied path goes through `Workspace.resolve` (`@xone/tools/workspace`). It refuses anything outside the workspace
  (`../.env`, absolute paths). A new file tool must call it before touching the disk.
- Tools declare `resources` (the file names a call touches) so the permission policy can match them.
- Tool errors the model can act on are `Tool.Error`. Never invent rates or numbers in a tool.
- Rates go through the `Rates.Provider` port. Production uses `Rates.frankfurter()`; tests and replay use
  `Rates.fixture(recording)`.
- Do not read `process.env` here. Apps load config (`Config.load` from `@xone/agent/config`) and pass it in.
- Cassettes must be re-recorded when the system prompt, a tool name, a tool description or its parameters change.
  Replay compares requests with the recording and fails on a difference. Run
  `bun run eval -- --record` (needs `OPENAI_API_KEY`), then `bun run eval -- --replay`, and commit
  `packages/expense/cassettes/`.

## Modules

| Module             | Owns                                                                                                                                                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rates.ts`         | `Rates.Provider` port; adapters `frankfurter`, `record` (wraps a provider), `fixture` (from a recording).                                                                                                                       |
| `tools.ts`         | `Tools.all({ workspaceDir, rates, weather })`: its own `convert_currency`, plus `@xone/tools` weather, files, time and notes.                                                                                                   |
| `agents.ts`        | `Agents.all({ maxSteps })`: the `expense` agent (`Agent.define`).                                                                                                                                                               |
| `prompt.ts`        | `Prompt.SYSTEM`.                                                                                                                                                                                                                |
| `expense.ts`       | The entry point apps import. `Expense.product(config, overrides)`: the expense `Host.Product`. `create` and `load` pass it to `Host.create` / `Host.load`. Overrides: `Host.Overrides` plus `rates`, `weather`, `workspaceDir`. |
| `eval/tasks.ts`    | The eval tasks (`Evaluation.Task`). Each `check(result, context)` judges the result, not the wording.                                                                                                                           |
| `eval/expenses.ts` | `Expenses` ground truth, computed from `expenses.csv` with the same rates.                                                                                                                                                      |
| `eval/setup.ts`    | `EvalSetup.create(config, live?)`: plugs the assistant into `@xone/evals`; rates and weather go through `Evaluation.service`; `CASSETTE_DIR`.                                                                                   |
| `script/eval.ts`   | `bun run eval` from the root: `Evaluation.run`, `print` and `save` from `@xone/evals`, results in `.xone/evals/`.                                                                                                               |

`cassettes/` holds one JSON file per task: `{ model, fixtures: { rates, weather } }`.

## Evals

- `live`: real model and rates, `--runs` times per task.
- `record`: real model once per task, saved to a cassette.
- `replay`: cassettes only. No key, no network. Same result every time.
- Each eval copies `workspace/` to a temp folder, runs with the memory store and `{ "*": "allow" }` rules, and
  removes the copy.

## Tests

`test/`: `expense`, `tools`, `evaluation`. Generic wiring is tested in `@xone/agent` (`host`, `config`). `test/lib/project.ts` has `tmpProject()` (a temp project with a small
`expenses.csv`) and fixture `rates`. Use `await using` for temp projects.
