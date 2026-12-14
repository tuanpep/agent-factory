# @xone/cli

Terminal app around the assistant, in process: no server needed. It adapts argv and a terminal to `Assistant` and
nothing more. Business logic belongs in `@xone/agent` or `@xone/expense`.

## Rules

- Depends on `@xone/contracts`, `@xone/agent` and `@xone/expense`.
- `src/main.ts` is the only place that loads config, connects MCP servers (only for `run`, closed on exit), creates
  the assistant, reads stdin and handles signals. Everything else takes its input and output as arguments.
- `Run.execute` takes `write` and `ask` as adapters, so tests drive a real run without a terminal. It returns the
  exit code: 0 for `completed`, 1 for anything else.
- `Printer` is pure: an event in, text out. The only state is whether a streamed answer is mid-line. Colors are
  plain ANSI codes, off when stdout is not a TTY or `NO_COLOR` is set.
- `--json` writes one event per line and never prompts: an ask counts as rejected unless `--yes` approves it.
- Ctrl-C cancels the run through `engine.cancel`; a second Ctrl-C exits with 130.
- Permission prompt answers: `y` once, `a` always, `n` or empty rejects, any other text rejects with that text as
  feedback to the model.

## Modules

| Module       | Owns                                                                     |
| ------------ | ------------------------------------------------------------------------ |
| `main.ts`    | Wiring: config, MCP, assistant, commands, stdin prompt, SIGINT.          |
| `args.ts`    | `Args.parse`: command, `--agent`, `--json`, `--yes`, positional words.   |
| `printer.ts` | `Printer.create`: event to text; `table`, `runsTable`, `shortArguments`. |
| `run.ts`     | `Run.execute`: start, print, answer permissions; `chat`; `replay`.       |

## Commands

`xone agents`, `xone chat [--agent name]` (one session, one run per line, `/exit` or EOF to leave), `xone run [--agent name] [--json] [--yes] "task"`, `xone runs`, `xone events <runID> [--json]`.
From the repo root: `bun run xone -- run "task"`.

## Tests

`test/` runs real assistants on the scripted model, the memory store and fixture rates, with an injected writer
and prompt answerer. No mocks. `test/lib/project.ts` has `tmpAssistant(script, ruleset)`; use `await using`.
