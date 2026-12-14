# @xone/builder

Configuration managed through the API: agents, and the registry items they reuse (policies, skills, MCP servers,
prompt blocks). `Builder.create(config, { agents, registry, packs, env })` connects the registry's MCP servers,
compiles the stored agents into a live registry, and wires the engine to it. Any save recompiles every agent.

## Rules

- Depends on `@xone/contracts`, `@xone/agent` and `@xone/tools`. Never import from `apps/`.
- Do not read `process.env`. Apps pass config and the database URL in.
- Only `agent-store/postgres.ts` and `registry-store/postgres.ts` build SQL. A new adapter joins the store contract
  tests.
- An item in use (by an agent, or as the ceiling) cannot be deleted. An MCP server must connect before it is stored;
  `${env:NAME}` in its settings is filled from `env`, so secrets never reach the store.
- Every write compiles first: a definition that cannot run is refused and stored nowhere.

## Tests

`bun test` uses the memory store. Set `XONE_TEST_DATABASE_URL` to also run the store tests against PostgreSQL.
