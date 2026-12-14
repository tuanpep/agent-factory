# @xone/evals

A generic eval runner: tasks with checks, `live`, `record` and `replay` modes, cassettes, a results table. It knows
nothing about a product. A product plugs in through one setup function (the expense one is `@xone/expense/eval/setup`).

## Rules

- Imports `@xone/agent` only. Never import `@xone/expense` or anything from `apps/`.
- Treat messages and fixtures as opaque JSON. Comparing requests is `Cassette`'s job (`@xone/agent/model/cassette`).
- A cassette is `<task id>.json`: `{ model, fixtures }`. `fixtures` holds named product data (`rates`, `weather`, ...)
  that the product's `fixtures()` returns in `record` mode and receives back in `replay` mode.
- `replay` never asks for the live model. A request that differs from the recording, or recorded calls that go
  unused, throw and stop the eval, even when the loop turned the model error into a failed run.
- Record and replay run each task once. `live` runs it `runs` times, one after another.
- A recordable product service (rates, weather) goes through `Evaluation.service(input, name, real, adapter)`:
  real in `live`, recorded in `record`, the cassette fixture `name` in `replay`. The adapter is its `record` and
  `fixture`.
- A product needs no runner code: it gives `Evaluation.run` its tasks and a `Setup`, and a script prints and saves.

## Modules

| Module          | Owns                                                                                                                                                                                       |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `evaluation.ts` | `Task<Context>`, `Setup<Context>` (`Input` -> `Instance`), `service`, `run`, `summarize`, `print`, `save`, cassette `load`/write.                                                          |
| `script.ts`     | `Script.strict(script, run)`: runs an agent on a scripted model; more replies than scripted, or any left unused, throws. For deterministic checks of a tool or a prompt without cassettes. |

## Tests

`test/evaluation.test.ts`: a tiny product on the scripted model and the memory store. Record then replay round trip,
replay mismatch, missing cassette, runs and task filter, summary, `service` per mode, strict script.
