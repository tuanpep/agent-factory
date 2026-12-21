# IT help desk pilot: Factory Auto plan

Beads epic: `agent-playground-b7w`. The Beads issues are the source of truth for scope, dependencies, and status. This document is a snapshot of the plan on 2026-12-21.

Build an opt-in demo that searches synthetic IT guidance and creates a ticket in a local sandbox only after human approval. Use the existing Studio APIs. Do not connect to live systems, use real data or secrets, or modify existing agents.

| Wave | Beads issue and scope | File claim |
| --- | --- | --- |
| 1 | `agent-playground-b7w.1`: Seed synthetic guidance through the Studio API. Verify repeat seeding and keyword retrieval with citations `HD-01` through `HD-04`. | `demo/helpdesk-knowledge.ts`, `apps/server/test/helpdesk-knowledge.test.ts` |
| 1 | `agent-playground-b7w.2`: Run a loopback-only ticket sandbox and publish a restricted toolbox. Verify create, lookup, invalid input, unknown tickets, and the approval requirement for writes. | `demo/helpdesk-tickets.ts`, `apps/server/test/helpdesk-tickets.test.ts` |
| 2 | `agent-playground-b7w.3`: Provision a separate demo agent and verify the complete flow offline. | `demo/helpdesk.ts`, `demo/README.md`, `apps/server/test/helpdesk-flow.test.ts` |

Wave 1 can run in parallel. Wave 2 starts after both Wave 1 changes merge. Its end-to-end test must show cited retrieval, no ticket on denial, exactly one synthetic ticket on approval, successful ticket lookup, and a run audit record. Factory checks the integrated result with `bun run check` before merging.
