# ADR 001 · Split surfaces by blast radius

**Status:** proposed, 31 December 2026 · **Report:** §1 points 1–2, §5.1, §5.2

## Context

Studio holds building and administration in one menu
(`apps/studio/app/(workspace)/_components/shell-nav.ts:46-140`). Chat can use agents but not create them. Many roles meet
in Studio, and a manager who only supervises an agent has no home.

## Decision

Place every feature by the five ordered questions in §5.2, about reach and risk, not about how skilled the person is.

- **Chat** is for work done with a person's own access, and for supervising agents.
- **Studio** is for anything shared, with its own identity, or writing to company systems.
- **Admin Console** is for rules beyond one team, and for the final approval of shared agents.

Team leads stay in Chat. All three use the same server API and the same agent record.

## Alternatives

| Alternative | Why not |
|---|---|
| Split by skill: simple in Chat, advanced in Studio | A simple agent with a shared credential is still risky (§1 point 1) |
| One app with modes | Employees would carry builder and admin complexity |
| All creation in Studio | Leaves the report's biggest product gap open (§1 point 2) |

## Consequences

- One rule settles new features and disputes. 02 applies it to all 54 existing features.
- Some features span surfaces and need one shared record (ADR 004).
- Personal creation in Chat waits until identity, retention and evidence exist (§6g).
