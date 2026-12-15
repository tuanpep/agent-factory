# @xone/builder

Configuration managed through the API: agents, and the registry items they reuse (policies, skills, MCP servers,
prompt blocks). `Builder.create(config, { agents, registry, packs, env })` connects the registry's MCP servers,
compiles the stored agents into a live registry, and wires the engine to it. Any save recompiles every agent.

## Rules

- Depends on `@xone/contracts`, `@xone/agent` and `@xone/tools`. Never import from `apps/`.
- Do not read `process.env`. Apps pass config and the database URL in.
- PostgreSQL code stays in the adapters: `agent-store/postgres.ts`, `registry-store/postgres.ts`, and
  `artifact-store/postgres.ts`. A new adapter joins the store contract tests.
- `artifacts.ts` owns generated file writes, scoped reads and cleanup. `artifact-store.ts` owns the metadata port;
  `file-store/s3.ts` stores the bytes. Artifact cleanup never touches skill attachments or ready files.
- An item in use (by an agent, or as the ceiling) cannot be deleted. An MCP server must connect before it is stored;
  `${env:NAME}` in header values is filled from `env`, only for names in `xone.json` `registry.allowEnv` (never in a URL),
  so secrets never reach the store. The registry never starts a command: a stored stdio server is recorded as an error.
- Every write compiles first: a definition that cannot run is refused and stored nowhere.

## Tests

`bun test` uses the memory store. Set `XONE_TEST_DATABASE_URL` to also run the store tests against PostgreSQL.
