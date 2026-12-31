# ADR 003 · Agent identity and credentials

**Status:** accepted, 31 December 2026 · **Report:** §1 point 7, §5.3, §6c, "Features where the market is split"

## Context

Runs act as a person or a service account (`packages/builder/src/admission.ts:207`). Credentials are personal or shared
(`packages/contracts/src/connection.ts:9-11`). A shared credential cannot tell two agents apart, and cannot be withdrawn
from only one.

## Decision

1. Each shared agent gets **one principal**: an account of kind `agent` that cannot sign in, built on today's service
   accounts (`apps/server/src/handlers/user.ts:256-275`).
2. A connection can be held by a principal (scope `agent`). Only that agent can use it.
3. **Personal agents act as their creator.** Shared agents act as themselves in background work. When a person is present,
   each tool states "my access" or "agent access".
4. Every run stores both the person it was for and the principal that acted.
5. A principal never approves anything. Its owner or backup answers for it.
6. Existing agents keep acting as the user until their owner changes that.

## Alternatives

| Alternative | Why not |
|---|---|
| Keep shared connections only | No accountability per agent, and no clean shutdown |
| Always act as the user | Background work would die with its creator, or use too much access |
| Always act as the agent | An employee could reach data through the agent that they cannot reach themselves |
| An identity in the customer's directory per agent | Useful, but depends on each provider. Can be added on this model later |

## Consequences

- Suspending an agent also stops its credentials.
- **New risk:** agent access can show a person more than they could see alone. The profile card says so, and Admin
  approves each agent connection.
- Connections must be authorized again when an agent switches.
- The answering rule must change in two places (`packages/agent/src/engine.ts:2465-2468`,
  `packages/builder/src/run-host.ts:65-69`).
