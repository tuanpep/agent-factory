# Resumable runs

Status: implemented (all four gaps), then moved from SQLite to PostgreSQL; the SQLite notes below are history. Scope: `packages/agent` (loop, engine, store), `packages/contracts` (one event, one config key),
`apps/chat` (fold), `apps/server` (startup).

## What exists

Resume is already built, and it is on by default (`RESUME_ORPHANED_RUNS` in `apps/server/src/main.ts`).

- The loop saves a `Loop.Checkpoint` after every step that does not fail (messages, counters, usage). It is one row per
  run, overwritten each time.
- At startup, `Engine.recover({ resume: true })` finds runs still marked `running` whose owner's lease has expired (see gap 1: ownership was a pid at first).
  If an orphan has a checkpoint and is not a subagent run, it is adopted and continued. Every other orphan is closed
  as `interrupted`.
- The resumed run keeps its step count, so `maxSteps` still covers the whole run. Clients reconnect with `?after=` and
  follow the same run ID.

The README still says a dead process means `interrupted`. That is only true for runs with no checkpoint and for
subagent runs.

## Gaps

### 1. Orphans are never found in Docker (bug, fixed: ownership is a lease)

The text below is the original diagnosis. `owner` is now a `proc_` ID with a lease, as described under the fix.

Originally `owner` was `process.pid`, and a run counts as an orphan when `process.kill(owner, 0)` fails. The server container
runs `CMD ["bun", ...]` in exec form with no `init`, so Bun is PID 1 in every container. After the container
restarts, the new process is PID 1 again. The check then succeeds against itself, and the dead runs look alive.

What happens:

- Those runs stay `running` forever.
- Their SSE streams never end.
- Their session can never take a follow-up, because `start` throws `ConflictError` while the previous run is
  `running`.

PIDs are also reused outside containers, just less often.

**Fix: an owner ID and a heartbeat, instead of a pid.**

- `owner` becomes a string, `Identifier.ascending("proc")`, created once per `Engine.create`.
- The store gets a lease: `heartbeat(owner, now)` updates a `process(owner, seen_at)` row. The server renews it on its own
  timer (`apps/server/src/lease.ts`, six times per lease), not only in the recovery sweep.
- `orphans(now, leaseMs)` returns runs that are `running` and whose owner's `seen_at` is older than `leaseMs`, or
  that have no owner row.
- `recover` no longer takes `isAlive`. Tests pass a clock instead.

This also allows more than one server process on a shared SQLite file, which the store comment already allows. It is
a schema change. SQLite has no migrations, so delete `.xone/xone.db`, as documented. Both stores join the existing
contract suite with a lease test.

### 2. A crash mid-step repeats work

The checkpoint is taken only after a whole step: one model reply plus every tool result. If the process dies
partway through a step, the checkpoint is from the step before. Resuming then:

- calls the model again for a reply that was already paid for, and
- runs again every tool call that had already finished. Some of these change things: `append_note` appends twice,
  and `write_file` can overwrite a file the user changed in between.

`interrupted()` in `loop.ts` was written for the mid-step case, but with checkpoints only at step boundaries it
never runs during a resume.

**Fix: checkpoint at the two points where the state changes.**

- After `generate` pushes the reply. The history then ends with tool calls that have no results yet.
- After each `finish` pushes a tool result.

On resume, `interrupted()` now does what it was written for: it answers only the calls that were genuinely running,
with `INTERRUPTED`. Calls that finished keep their real results. The model is not called again for that step.

Cost: one more `UPDATE` per tool call, writing the whole message list as JSON. That is fine at this size. If
histories grow large, change the checkpoint to an append-only message log. The port stays the same.

Read-only calls that run in parallel push their results in call order. A crash in the middle of a batch can lose a
result that had finished but was not pushed yet. Running a read-only call again is harmless, so that is acceptable.

### 3. The trace keeps stale "waiting" and "running" items

Calls that were running when the process died have `tool.called` and maybe `permission.asked` in the event log, but
no `tool.finished` or `permission.replied`. `toolState` in `run-state.ts` shows them as `running` or `waiting`
forever, and `pendingApprovals` keeps counting them. The approval itself is gone, because pending requests are held
in process memory.

**Fix: record the resume as a fact.**

- New event `run.resumed { fromStep: number, interruptedCalls: string[] }`. Add it in `packages/contracts/src/event.ts`
  and fold it in `run-state.ts`.
- `recover` publishes it before launching the loop. This replaces the current "the engine adds none" rule.
- The loop then publishes `tool.finished` (`output: INTERRUPTED`, `isError: true`) for each call it answers in
  `interrupted()`. Those calls get their results like any others.
- The fold marks a pending permission on an interrupted call as expired (`timedOut: true`, the same view as an
  `ask` that timed out). It shows a "Resumed after restart" marker at `fromStep`.

### 4. A run that crashes the process restarts the crash

If a step kills the process (out of memory, a native crash in a tool), every restart resumes the run into the same
crash. The server never comes up healthy.

**Fix: cap resumes.**

- Count the `run.resumed` events in the run's log. This is derived from facts, so no new column is needed.
- Once the count reaches `recovery.maxResumes`, close the run as `interrupted` with a message saying so.
- Move the on/off switch out of the `RESUME_ORPHANED_RUNS` constant and into `xone.json`, because behavior settings
  go there:

```jsonc
"recovery": { "resume": true, "maxResumes": 3, "leaseSeconds": 30 }
```

After changing `packages/contracts/src/config.ts`, run `bun run generate`.

## Kept as is

- **Subagent runs are not resumed.** The parent's `task` call gets `INTERRUPTED` and the parent's model decides
  whether to delegate again. Resuming the child and connecting it back to the parent's open call needs the
  delegation state (`depths`, `children`, `rulesets`) to be stored. That is worth doing only once delegation trees
  get deep or expensive.
- **The agent spec is read at resume time.** If someone edits the agent between the crash and the restart, the run
  continues with the new prompt and tools on the old history. A removed tool turns into a parse error the model can
  recover from. To pin specs, store the spec version on `Run.Info`. Not needed yet.
- **No external workflow engine.** The event log plus the checkpoint is the durable state. Temporal or Restate become
  worth it only for runs that span several services, or sleep for days waiting on outside events.

## Order and tests

| #   | Change                              | Tests                                                                                                                                                                                                                                    |
| --- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Owner ID + heartbeat lease          | Store contract suite (memory and SQLite): fresh lease is not orphaned, stale lease is, missing owner row is.                                                                                                                             |
| 2   | Checkpoints after reply and results | Loop test: scripted model with two calls, take the checkpoint after the first result, resume from it in a new engine on the same store. The first tool runs once, the model is called once more, and the second call gets `INTERRUPTED`. |
| 3   | `run.resumed` + closing events      | `run-state.test.ts`: a pending approval followed by `run.resumed` is no longer counted by `pendingApprovals`.                                                                                                                            |
| 4   | Resume cap + `recovery` config      | Engine test: an orphan with `maxResumes` earlier `run.resumed` events is closed as `interrupted`.                                                                                                                                        |

To simulate a crash, create a second `Engine` on the same store with a different owner and an expired lease, then
call `recover`. No process has to be killed. Use `await using tmpProject()` for the SQLite cases.

Do 1 first: it is the only one that breaks things today. 2 and 3 should ship together, because finer checkpoints
leave more open calls on screen until the fold handles them.
