export * as Evaluation from "./evaluation"

import path from "node:path"

import { Cassette } from "@xone/agent/model/cassette"
import type { Model } from "@xone/agent/model"
import type { Store } from "@xone/agent/store"

/**
 * - `live`: the real model and real product services, every time.
 * - `record`: the real model once per task, saved to a cassette with the product fixtures it used.
 * - `replay`: the cassettes only: no key, no network, same result every time. Use it in CI.
 */
export type Mode = "live" | "record" | "replay"

export interface Verdict {
  pass: boolean
  /** Why it failed. Empty on a pass. */
  reason: string
}

export interface Task<Context = undefined> {
  id: string
  /** The prompt given to the agent. */
  task: string
  /** Which agent runs it. The product's `run` decides what this means. Default: the product's default agent. */
  agent?: string
  /** Judges the result, not the wording. */
  check(result: Store.Outcome, context: Context): Promise<Verdict> | Verdict
}

/** Named product data saved next to the model exchanges (rates, weather, ...). Must be JSON. */
export type Fixtures = Record<string, unknown>

export interface Input {
  mode: Mode
  task: Task<never>
  /** The fixtures from the cassette. Empty unless `mode` is `replay`. */
  fixtures: Fixtures
  /**
   * The model the product must give its engine. `live` is only called when the mode needs the real model, so replay
   * works without a key. Live returns it as is, record wraps it, replay ignores it and answers from the cassette.
   */
  model(live: () => Model.Info): Model.Info
}

/** One product run of one task. The product builds a fresh engine per task, so runs never share state. */
export interface Instance<Context> {
  run(task: Task<Context>): Promise<{ result: Store.Outcome; context: Context }>
  /** Called in `record` mode after the run. What to save in the cassette. */
  fixtures?(): Fixtures
  /** Called after the check, pass or fail, for temp folders and the like. */
  dispose?(): Promise<void>
}

export type Setup<Context> = (input: Input) => Promise<Instance<Context>>

/** A product service that can be recorded into a cassette and answered from it, such as exchange rates. */
export interface Recordable<Provider, Recording> {
  record(provider: Provider): { provider: Provider; recording: Recording }
  fixture(recording: Recording): Provider
}

/**
 * The provider a task uses in this mode: the real one (`live`), the real one recorded (`record`), or the fixture the
 * cassette saved under `name` (`replay`). `recording` is set in `record` mode only: what `fixtures()` saves as `name`.
 */
export function service<Provider, Recording>(
  input: Input,
  name: string,
  real: Provider,
  adapter: Recordable<Provider, Recording>,
): { provider: Provider; recording?: () => Recording } {
  if (input.mode === "replay") return { provider: adapter.fixture(input.fixtures[name] as Recording) }
  if (input.mode === "live") return { provider: real }
  const recorded = adapter.record(real)
  return { provider: recorded.provider, recording: () => recorded.recording }
}

export interface Options<Context> {
  mode: Mode
  tasks: Task<Context>[]
  setup: Setup<Context>
  /** Live runs per task. Record and replay run once: a cassette holds one run. */
  runs?: number
  /** Run only the task with this id. */
  task?: string
  /** One `<id>.json` per task. */
  cassetteDir: string
}

export interface Row {
  task: string
  run: number
  pass: boolean
  steps: number
  toolCalls: number
  toolErrors: number
  tokens: number
  reason: string
}

export interface CassetteFile {
  model: Cassette.Data
  fixtures: Fixtures
}

export async function run<Context>(options: Options<Context>): Promise<Row[]> {
  const selected = options.tasks.filter((task) => !options.task || task.id === options.task)
  if (options.task && selected.length === 0) {
    throw new Error(`Unknown task '${options.task}'. Tasks: ${options.tasks.map((task) => task.id).join(", ")}`)
  }
  const runs = options.mode === "live" ? (options.runs ?? 1) : 1
  const attempts = selected.flatMap((task) => Array.from({ length: runs }, (_, index) => ({ task, run: index + 1 })))
  const rows: Row[] = []
  // Sequential: parallel runs would share rate limits and make token counts harder to compare.
  for (const attempt of attempts) rows.push(await once(options, attempt.task, attempt.run))
  return rows
}

async function once<Context>(options: Options<Context>, task: Task<Context>, run: number): Promise<Row> {
  const file = path.join(options.cassetteDir, `${task.id}.json`)
  const cassette = options.mode === "replay" ? await load(file, task.id) : undefined
  const watch = {
    recorded: undefined as ReturnType<typeof Cassette.record> | undefined,
    replayed: undefined as Replayed | undefined,
  }

  const instance = await options.setup({
    mode: options.mode,
    task: task as Task<never>,
    fixtures: cassette?.fixtures ?? {},
    model(live) {
      if (cassette) {
        watch.replayed = replayed(cassette.model)
        return watch.replayed.model
      }
      if (options.mode === "live") return live()
      watch.recorded = Cassette.record(live())
      return watch.recorded.model
    },
  })

  const outcome = await instance.run(task).then(
    (done) => ({ done }),
    (error: unknown) => ({ error }),
  )
  if ("error" in outcome) {
    await instance.dispose?.()
    throw outcome.error
  }
  const { result, context } = outcome.done
  const verdict = await Promise.resolve(task.check(result, context)).finally(() => instance.dispose?.())

  // The loop turns model errors into a failed run. A replay that differs from the recording must stop the eval.
  if (watch.replayed) watch.replayed.verify(task.id)
  if (watch.recorded) {
    await Bun.write(
      file,
      JSON.stringify(
        { model: watch.recorded.data, fixtures: instance.fixtures?.() ?? {} } satisfies CassetteFile,
        null,
        2,
      ) + "\n",
    )
  }
  return {
    task: task.id,
    run,
    pass: verdict.pass,
    steps: result.steps,
    toolCalls: result.toolCalls,
    toolErrors: result.toolErrors,
    tokens: result.usage.total,
    reason: verdict.pass ? "" : verdict.reason,
  }
}

async function load(file: string, id: string): Promise<CassetteFile> {
  const found = await Bun.file(file)
    .json()
    .catch(() => undefined)
  if (!found) throw new Error(`No cassette at ${file}. Record it first: bun run eval -- --record --task ${id}`)
  return found as CassetteFile
}

interface Replayed {
  model: Model.Info
  verify(id: string): void
}

/** Replays a cassette and remembers a mismatch, so it fails the eval even if the loop swallowed the error. */
function replayed(data: Cassette.Data): Replayed {
  const inner = Cassette.replay(data)
  const state = { calls: 0, error: undefined as unknown }
  return {
    model: {
      id: inner.id,
      async generate(request) {
        state.calls++
        return inner.generate(request).catch((error: unknown) => {
          state.error ??= error
          throw error
        })
      },
    },
    verify(id) {
      if (state.error) throw new Error(`Replay of '${id}' failed: ${message(state.error)}`)
      if (state.calls < data.exchanges.length) {
        throw new Error(
          `Replay of '${id}' used ${state.calls} of ${data.exchanges.length} recorded calls. Record it again.`,
        )
      }
    },
  }
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

export interface Summary {
  passed: number
  total: number
  percent: number
  steps: number
  toolCalls: number
  toolErrors: number
  tokens: number
}

export function summarize(rows: Row[]): Summary {
  const sum = (pick: (row: Row) => number) => rows.reduce((total, row) => total + pick(row), 0)
  const passed = rows.filter((row) => row.pass).length
  return {
    passed,
    total: rows.length,
    percent: Math.round((passed / Math.max(rows.length, 1)) * 100),
    steps: sum((row) => row.steps),
    toolCalls: sum((row) => row.toolCalls),
    toolErrors: sum((row) => row.toolErrors),
    tokens: sum((row) => row.tokens),
  }
}

/** Prints the table and a summary line. */
export function print(mode: Mode, rows: Row[]) {
  console.table(rows)
  const total = summarize(rows)
  console.log(`${mode} · pass rate ${total.passed}/${total.total} (${total.percent}%)`)
  console.log(
    `Steps: ${total.steps} · tool calls: ${total.toolCalls} · tool errors: ${total.toolErrors} · tokens: ${total.tokens}`,
  )
}

/** Writes `<dir>/<timestamp>-<mode>.json` and returns its path. `meta` is stored next to the rows (model id, ...). */
export async function save(dir: string, mode: Mode, rows: Row[], meta: Record<string, unknown> = {}) {
  const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}-${mode}.json`)
  await Bun.write(file, JSON.stringify({ ...meta, mode, summary: summarize(rows), rows }, null, 2))
  return file
}
