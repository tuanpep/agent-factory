# ADR 002 · Admin Console as a gated area of the Studio app

**Status:** proposed, 31 December 2026 · **Report:** §1 point 4, §6e, §6f, §7 trade-offs

## Context

Administration needs its own home. An approved design already regroups Studio's sidebar and keeps an "Admin" group inside
it (`docs/proposals/studio-redesign.md`, "Navigation"). The report goes further: a separate, role-gated area, but not a
third app.

## Decision

Add an `/admin` area inside `apps/studio` with its own menu and layout. Move Users, Members, Teams, Models, Limits,
Settings, company secrets, audit and governance reviews there. Old addresses redirect. The area appears only to admins and
approvers, and the server enforces the same rule, since hiding a menu protects nothing.

Suggested menu, kept short for a small IT team (§6f): Agents, Approvals, People, Models, Policies, Spend, Audit.

## Alternatives

| Alternative | Why not |
|---|---|
| Third app now | More deployment, sign-in and build work, slower to ship |
| Keep an Admin group in Studio's menu | Builder and admin roles stay mixed. The report asks for separation |
| Put it in Chat | Wrong audience |

## Consequences

- Faster to ship, and shared components stay shared.
- "A weaker third-product message" (§7). Keep admin code in its own folder, importing nothing from builder pages, so it
  can become an app later.
- People with two roles need an obvious switch between Studio and Admin.
- The approved redesign must be amended (07 C2).
