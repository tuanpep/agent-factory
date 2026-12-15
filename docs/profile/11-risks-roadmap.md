# Risks and roadmap

Impact and likelihood are qualitative estimates, not incident statistics.

| Rank | Risk | Impact / likelihood | Next decision | Evidence |
|---|---|---|---|---|
| 1 | Sharing Studio or the direct API exposes administration without account checks; sharing Chat alone still exposes shared run and approval operations. | High / conditional on non-local exposure | Establish the deployment and authorization boundary before sharing any surface. | [confirmed: README.md:65-72; apps/chat/lib/api-access.ts:3-27; apps/server/src/handlers/run.ts:13-42; apps/server/src/handlers/permission.ts:10-24] [assumed: impact depends on deployment exposure] |
| 2 | A tool side effect may finish before its result is checkpointed; a resumed model may request the same action again. | High for non-idempotent tools / conditional on a crash in that window | Agree on idempotency and compensation requirements for consequential tools. | [confirmed: packages/agent/src/loop.ts:136-165; packages/agent/src/loop.ts:384-402] [assumed: a side effect may succeed without its checkpoint] |
| 3 | A registry edit can make a dependent agent non-runnable; resumed runs resolve the current agent definition rather than pinning an exact revision. | Medium to high / conditional on live edits | Decide whether validation gates or version pins are needed. | [confirmed: packages/builder/src/builder.ts:289-335; packages/builder/src/builder.ts:369-378; packages/agent/src/engine.ts:450-464] [assumed: impact depends on agent and change] |
| 4 | Skill metadata and objects are written or removed in sequence across stores; partial failure can leave orphaned or inconsistent data. | Medium / conditional on a store failure | Decide on reconciliation and restore coverage. | [confirmed: packages/builder/src/builder.ts:198-240] [assumed: separate writes can fail independently] |

- Treat proposal phases, the cloud API decision, and the flight-booking MVP as design inputs, not delivery promises. Which work is still planned and who owns it are open. [confirmed: docs/proposals/agent-builder.md:313-330; docs/proposals/api-service.md:151-165; docs/usecases/flight-booking.md:144-152] [unknown: Q-010]
