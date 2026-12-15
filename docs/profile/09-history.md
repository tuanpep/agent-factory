# History through 2026-12-15

- The first commit in the visible history, dated December 14, introduced the project structure and a CLI. The same day saw package reorganization, Docker setup, and a Hono server refactor. [confirmed: git 08a68bf; git 1877367; git fd6389a; git 0341c83]
- The December 14 history also records the removal of model pricing and monetary cost budgets, the addition of builder shapes, and the registry. [confirmed: git b4ef3c6; git 0e7daf7; git 1162377]
- The December 15 snapshot splits the web experience into Chat and Studio and persists runs in PostgreSQL. [confirmed: git 61d758d]
- The visible branch history contains 12 commits; `apps/server/src/main.ts`, the server integration test and the root README each occur in six commits in the file-change survey. This is churn in a small snapshot, not a measure of importance or contributor performance. [confirmed: run git rev-list --count HEAD and git log --format= --name-only, 2026-12-15]
- The API-service decision records rationale for Hono and proposes cloud authentication and distributed execution work; the currently mounted API still uses the in-process engine. [confirmed: docs/proposals/api-service.md:41-91; apps/server/src/server.ts:34-62; apps/server/src/handlers/run.ts:13-28]
