# Product capabilities

| User goal | Implemented surface | Evidence |
|---|---|---|
| Run and inspect tasks | Chat starts standalone or session runs, follows the trace, shows errors, and offers cancellation. | [confirmed: apps/chat/modules/agent/lib/use-agent-runs.ts:44-70; apps/chat/modules/agent/lib/use-agent-runs.ts:115-174] |
| Build agents without changing code | Studio saves agent definitions with prompts, tools and references; the builder publishes definitions that compile. | [confirmed: apps/studio/modules/agents/agent-editor.tsx:61-105; packages/builder/src/builder.ts:265-286; packages/builder/src/builder.ts:369-378] |
| Reuse configuration | The registry stores policies, skills, MCP server definitions, and prompt blocks; Studio manages their usage and the ceiling. | [confirmed: packages/contracts/src/registry.ts; apps/server/src/handlers/registry.ts:11-47; apps/studio/modules/registry/item-editor.tsx:109-138] |
| Work with resources | Standard packs cover workspace files, notes, time and HTTP; startup can add tools from operator-configured MCP servers. | [confirmed: packages/tools/src/packs.ts; apps/server/src/main.ts:20-41] |
| Attach reference material | Existing skills accept uploads; users can retrieve the original or inspect the extracted text, and agents read the text with the skill tool. | [confirmed: apps/studio/modules/registry/skill-files.tsx:26-104; packages/agent/src/tool/skill.ts:29-70] |

- Do not use the flight example's “Status today” table as a current feature matrix: it lists registry policy, MCP and skills as missing, but the current registry and ceiling routes implement those platform pieces. [confirmed: docs/usecases/flight-booking.md:157-169; apps/server/src/handlers/registry.ts:11-47; apps/server/src/handlers/registry.ts:83-89; packages/contracts/src/registry.ts]
- The builder guide says unusable definitions are always refused. That describes agent saves, but a registry edit can save and leave a dependent agent broken; Studio shows its compile errors. [confirmed: packages/builder/AGENTS.md:15-16; packages/builder/src/builder.ts:265-292; packages/builder/src/builder.ts:324-335; packages/builder/src/builder.ts:369-378; apps/studio/modules/agents/agent-editor.tsx:132-141]
- Which proposal items are still planned, and which features users actually rely on, need confirmation. [unknown: Q-002 Q-010]
