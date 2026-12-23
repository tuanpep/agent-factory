import { test } from "bun:test"

/**
 * The store redacts what `secretValuesForPins` returns for a run, but the engine only redacts `redactionValues()`
 * before it checks a structured result against its schema. A value that only the first holds (a connection's token,
 * say) passes the check and is replaced afterwards, so the stored result can break its own schema.
 *
 * The change, in `builder.ts` where `Host.create` is given its options:
 *
 *   - knownSecrets: () => redactionValues(),
 *   + knownSecrets: (runID) => [...(runSecrets.get(runID) ?? []), ...redactionValues()],
 *
 * To assert: publish an HTTP toolbox whose operation takes a personal connection, connect it for the requester with
 * the synthetic token `synthetic-connection-token-000`, and give the agent that toolbox and an output schema
 * `{ code: string, pattern: "^synthetic-" }`. The scripted model submits `{ code: <the token> }`. The run ends
 * `failed` with "redacting it broke the output schema", `Run.Info.output` is absent, and neither the events, the
 * checkpoint nor the stored messages hold the token. Without the change the run completes with `{ code: "***" }`.
 */
test.todo(
  "builder.ts passes knownSecrets: (runID) => [...(runSecrets.get(runID) ?? []), ...redactionValues()] to the engine",
)
