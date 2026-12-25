# Yellow Duck project profile

Snapshot: 2026-12-15, commit `61d758d`, clean source tree before this profile. [confirmed: git 61d758d; run git status --short before profiling, 2026-12-15]

**Yellow Duck is a configurable agent platform:** Yellow Duck Studio is where people define agents and shared tools or policies; Yellow Duck Chat is where people give agents tasks, follow progress and approve actions. The intended customers and actual deployments are not established in the repository. [confirmed: README.md:1-4; apps/studio/modules/agents/agent-editor.tsx:61-105; apps/chat/modules/agent/lib/use-agent-runs.ts:115-200] [unknown: Q-001 Q-005]

- **How it works:** The server starts runs independently of HTTP requests, stores progress in PostgreSQL and streams it to Chat. It can recover eligible runs from checkpoints. Skill attachments are stored separately as objects. [confirmed: apps/server/src/handlers/run.ts:13-39; apps/server/src/main.ts:21-47; packages/agent/src/engine.ts:445-480; packages/builder/src/builder.ts:198-219]
- **Getting started:** A fresh install has no agents; create a runnable agent in Studio before submitting a task in Chat. [confirmed: README.md:65-68; packages/builder/src/builder.ts:95-113; packages/agent/src/engine.ts:239-246]
- **Trust boundary:** The API has no login. Studio and the direct API expose administration; even Chat exposes shared run history, cancellation and approvals without user ownership checks. Decide who may do each before sharing any surface. [confirmed: README.md:65-72; apps/chat/lib/api-access.ts:3-27; apps/server/src/handlers/run.ts:13-42; apps/server/src/handlers/permission.ts:10-24] [unknown: Q-003]
- **Operational risk:** Recovery can continue a run without proving that every interrupted tool's side effect happened only once. PostgreSQL data, skill objects and workspace files also need an agreed backup and restore strategy. [confirmed: packages/agent/src/loop.ts:136-165; packages/agent/src/loop.ts:384-402; docker-compose.yml:72-81; docker-compose.yml:125-127] [unknown: Q-006]
- **Documentation drift:** The flight example lists registry policies, MCP servers and skills as missing even though current code implements those platform features. The server guide states a 1 MiB body limit without noting the 25 MiB upload exception. [confirmed: docs/usecases/flight-booking.md:157-169; apps/server/src/handlers/registry.ts:11-62; apps/server/src/handlers/registry.ts:83-89; apps/server/AGENTS.md:20-22; apps/server/src/server.ts:20-28; packages/contracts/src/registry.ts:41]
- **Coverage:** This was a static, source-based review of five principal flows, not a full code audit or deployment check. It did not exercise live providers, production configuration, application tests, or backup/restore; it did not inspect secret files or attempt a full UI or dependency audit. [confirmed: run project-profile read-only survey, 2026-12-15]

## Read next

- **Understand the product:** [Business](01-business.md) · [Users and access](02-users.md) · [Capabilities](03-product.md)
- **Understand or change the system:** [Core flows](04-core-logic.md) · [Architecture](05-technical.md) · [Operations](06-operations.md) · [Security](07-security.md)
- **Make decisions:** [People and process](08-people-process.md) · [History](09-history.md) · [Cost](10-cost.md) · [Risks and roadmap](11-risks-roadmap.md) · [Open questions](open-questions.md)
