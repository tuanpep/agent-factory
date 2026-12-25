# Technical architecture

The apps own HTTP and UI wiring; the contracts, execution loop, tools and configuration compilation live in packages. [confirmed: AGENTS.md:8-20; README.md:40-63]

```mermaid
flowchart LR
  Chat[Yellow Duck Chat] --> API[HTTP and event stream]
  Studio[Yellow Duck Studio] --> API
  API --> Builder[Builder and live agent registry]
  API --> Engine[Run engine]
  Builder --> Engine
  Builder --> PG[(PostgreSQL: agents and registry)]
  Builder --> S3[(Object storage: skill files)]
  Engine --> Runs[(PostgreSQL: runs and sessions)]
  Engine --> Model[Configured model provider]
  Engine --> Tools[Workspace and external tools]
```

The diagram shows the production wiring in the repository, not a verified deployment. [confirmed: apps/server/src/main.ts:16-41; packages/builder/src/builder.ts:95-115; packages/agent/src/host.ts]

| Layer | Source of truth | Evidence |
|---|---|---|
| Workspace | Bun 1.4.5, Turbo 2.11.14, shared Zod 4.6.7; workspace packages ship TypeScript source. | [confirmed: package.json:7-38; AGENTS.md:47-53] |
| Browser and server | Chat and Studio declare Next `^16.5.1` and React `^19.3.1`; server declares Hono `4.13.26`. Container stages use Bun for the server and Node 24 for the sites. | [confirmed: apps/chat/package.json:22-32; apps/studio/package.json:18-28; apps/server/package.json:16-21; Dockerfile:11-18; Dockerfile:35-52; Dockerfile:69-83] |
| Shared contracts | Route table, request shapes and client are the shared boundary; UI components and settings live in `packages/ui`. | [confirmed: packages/contracts/src/api.ts; README.md:44-53] |
| Stores | Compose declares PostgreSQL 17 and MinIO; server wires separate run, agent and registry stores plus an S3-compatible file adapter. The model and tools are adapter-backed. | [confirmed: docker-compose.yml:5-45; apps/server/src/main.ts:16-41; packages/agent/src/host.ts] |
| Tests in source | Server integration tests cover streaming, reconnect, approval, cancel and sessions. PostgreSQL contract tests are conditional on `XONE_TEST_DATABASE_URL`; browser workspaces declare Vitest. | [confirmed: apps/server/test/server.test.ts:91-263; packages/agent/test/store.test.ts:6-9; packages/builder/test/builder.test.ts:368-370; apps/chat/package.json:15; apps/studio/package.json:14] |
