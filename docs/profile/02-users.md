# Users and access

| Role in the workflow | What they do | Evidence |
|---|---|---|
| Chat user | Select agents, create or reopen sessions, submit tasks, follow runs, and cancel them. | [confirmed: apps/chat/modules/agent/lib/use-agent-runs.ts:85-103; apps/chat/modules/agent/lib/use-agent-runs.ts:115-174] |
| Tool-call reviewer | Reply to approval requests and manage saved approvals through Chat; the API does not check a reviewer identity. | [confirmed: apps/chat/modules/agent/lib/use-agent-runs.ts:175-200; apps/server/src/handlers/permission.ts:7-25] |
| Agent builder | Use Studio to configure agents, shared registry items, and the permission ceiling. | [confirmed: apps/studio/modules/agents/agent-editor.tsx:61-105; apps/studio/modules/registry/item-editor.tsx:57-89; apps/studio/modules/ceiling/ceiling-page.tsx:12-39] |
| Deployment operator | Supplies behavior config, provider and storage settings, and allowed hosts. | [confirmed: apps/server/src/main.ts:16-39; apps/server/src/main.ts:60-67; packages/agent/src/config.ts:39-58] |

- These are workflow roles, not enforced accounts: Chat narrows the API surface, but Studio and the direct API have no login. [confirmed: README.md:65-72; apps/chat/lib/api-access.ts:3-27; apps/studio/proxy.ts:8-25; apps/server/src/server.ts:34-62]
- The real users, approval owners, and required separation of duties need confirmation. [unknown: Q-001 Q-003]
