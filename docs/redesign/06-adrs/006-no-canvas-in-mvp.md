# ADR 006 · No visual canvas in the MVP

**Status:** proposed, 31 December 2026 · **Report:** §1 point 8, §6b, §6e, "Features where the market is split"

## Context

Buyers may ask for a drag-and-drop builder because some competitors have one. The report found one major vendor
withdrawing its canvas. Yellow Duck agents choose their own steps, and an existing design rejected a canvas for that
reason (`docs/proposals/studio-redesign.md`, "What comparable products do").

## Decision

Lead with describing the agent in words plus the structured editor. Build no canvas in the MVP or Next. A **view** of
fixed processes may come Later; it would show a definition, not become a second way to define one.

**Built (AGE-132):** the view of fixed processes now exists. The fixed processes are composite tools, drawn in Studio on a
toolbox's operations, versions and change requests. It is display only: it reads `Toolbox.Composite` and has no control
that changes one.

## Alternatives

| Alternative | Why not |
|---|---|
| Full canvas now | Large cost, split market, and it delays regulated controls |
| Embed a third-party workflow tool | A second runtime outside permissions, audit and approval |

## Consequences

- Focus stays on accountability and tests.
- Some process-automation deals are lost (§7). Record why each was lost, and revisit with that evidence.
