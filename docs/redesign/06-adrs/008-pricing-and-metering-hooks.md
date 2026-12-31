# ADR 008 · Metering hooks, not billing

**Status:** proposed, 31 December 2026 · **Report:** §5.3 "Pricing", §5.4, §6e, §6f, §7 "Pricing suggestion"

## Context

The suggestion is a Chat seat, Studio and basic governance included, and metered shared or background work with hard
limits. It is unvalidated. Token usage and estimated cost are recorded per run (`packages/contracts/src/run.ts:368`,
`packages/contracts/src/run-audit.ts:25-39`), and grouping stops at user, agent and model
(`packages/contracts/src/usage.ts:9`).

## Decision

Build facts, not a billing system.

1. Each run fact carries a **work class**: `interactive` (a person present), `background` (schedule, webhook, key) or
   `test`, plus agent scope, team and cost.
2. An **active seat** is a person who used Chat in the month, counted from the same facts.
3. Budgets have hard limits, checked between steps as quotas are now (`packages/agent/src/loop.ts:1879-1900`).
4. No price per agent, and no "salary" (§6e).
5. Features are grouped so basic and advanced governance could be sold separately, but no license check is built yet.

## Alternatives

| Alternative | Why not |
|---|---|
| Full billing now | Price is unproven; self-hosting may prevent usage billing |
| Price per agent | §5.3 and §6e advise against it |
| Count nothing until prices are set | No history to set prices from |

## Consequences

- Pricing can change without a data change.
- For self-hosted customers, usage leaves the site only through a report they export. The product must not phone home.
- Cost is an estimate from configured prices, never an invoice.
