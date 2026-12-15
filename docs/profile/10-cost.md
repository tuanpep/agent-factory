# Cost and licensing

- Cost drivers to measure are model usage, database and object storage, app hosting, support, and any external MCP services; the repository shows these components, not what anyone pays for them. [assumed: deployment wiring and model and tool integrations]
- The engine tracks token usage and can stop further work on a token budget. The history records removal of monetary pricing and cost budgets, so a token limit is not a spend cap. [confirmed: packages/agent/src/loop.ts:199-227; packages/contracts/src/agent-spec.ts:30-33; git b4ef3c6]
- The tracked-file search found no top-level license file; distribution rights and third-party review still need an owner. [confirmed: run git ls-files for LICENSE paths, 2026-12-15] [unknown: Q-009]
- Provider billing, average usage, hosting spend and maintenance effort are not verified. [unknown: Q-008]
