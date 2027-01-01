# Documentation and proposal index

Start with [Agent expansion](proposals/agent-expansion.md) for the agent capability roadmap. It compares the runtime, API and builder across eleven goals. Proposals do not authorize implementation or migration.

1. For **current behavior**, use [the repository README](../README.md) for orientation and verify against [contracts](../packages/contracts/src/api.ts), [route policy](../apps/server/src/auth/policy.ts), handlers, service/store source and tests. Where descriptions disagree, the source at the revision in use governs.
2. For **Studio design**, [Design language](proposals/studio-design-language.md) governs visual language and templates; [Form UX](proposals/studio-forms-ux.md) covers field behavior and interactions. Use the consolidation documents for Studio scope and rollout gates.
3. For **API and recovery behavior**, see [HTTP API](../README.md#http-api) and [How a run flows](../README.md#how-a-run-flows). Security decisions apply within their stated scope. The routes integrators may rely on, and the compatibility rule, are in [Public API](public-api.md), with their [OpenAPI document](openapi.json).

Other starting points: [Project profile](profile/README.md) (historical snapshot), [security notes](security/), and [use cases](usecases/).

**Open cloud deployment decisions:** Before running the API and workers on separate instances, decide how to isolate tenant data and credentials, dispatch runs across instances, and deliver events when a client reconnects to another instance. The earlier technology choices are not requirements.

| Document | Status and scope | Original date / revision |
| --- | --- | --- |
| [Agent expansion](proposals/agent-expansion.md) | Proposed agent capabilities, implementation order and acceptance criteria | `8b0e9ec` |
| [Core engine: next phase](proposals/core-next-phase.md) | Proposal: reliable context, long-running work and splitting `builder.ts` | 2026-12-30 · `5dbf94b` |
| [Studio consolidation](proposals/studio-consolidation.md) | Proposal: navigation, API and service boundaries, storage design | 2026-12-21 · `560ec13` |
| [Consolidation rollout](proposals/studio-consolidation-rollout.md) | Planning only: compatibility, rehearsal, approval, cutover and retirement | 2026-12-21 · `560ec13` |
| [Studio design language](proposals/studio-design-language.md) | Approved design reference: visual language and templates | 2026-12-19 |
| [Studio redesign](proposals/studio-redesign.md) | Approved to build: navigation and one lifecycle workbench for versioned resources | 2026-12-24 · `5dd6583` |
| [Studio forms UX](proposals/studio-forms-ux.md) | Proposed design reference: field behavior and interactions | 2026-12-17 |
| [Studio hardening](proposals/studio-hardening.md) | Findings revalidated by source; remaining hardening proposals | 2026-12-20 · `bfd14e7` → `560ec13` |
| [Cloud tool model](proposals/cloud-tool-model.md) | Decision: data-defined tools, no in-process plugins, opt-in defaults | 2026-12-17 |
| [Phase 4 auth and security](proposals/phase4-auth-security.md) | Historical security baseline: accounts, ownership, secrets and audit | 2026-12-17 · `9d58a41` (added) |
| [Phase 5 custom code](proposals/phase5-custom-code-decision.md) | Decision: no custom-code source or Yellow Duck-owned sandbox | 2026-12-17 |
| [Toolbox v2](proposals/toolbox-v2.md) | Historical proposal and open questions: versions, manifests, auth and contribution | 2026-12-19 |
| [Toolbox v2 auth security](proposals/toolbox-v2-auth-security.md) | Design decision: connections, OAuth and per-user auth | 2026-12-19 |
| [Registry v2](proposals/registry-v2.md) | Historical proposal plus decisions: releases, pins, manifests and checks | 2026-12-19 |
| [Google and GitHub sign-in](proposals/social-login.md) | Proposal: provider adapters, account linking rules and rollout | 2026-12-24 · `02497c9` |
| [Agent marketplace](proposals/marketplace.md) | Proposal: listings, admin review, snapshots, install and update notices | 2026-12-25 · `9e95977` |
| [Agent memory](proposals/agent-memory.md) | Research and proposal with current implementation notes | 2026-12 |
| [Guardrails](proposals/guardrails.md) | Research and design with current implementation notes | 2026-12-20 |
| [Knowledge and artifacts](proposals/knowledge-and-artifacts.md) | Research and design with current backend and UI scope notes | 2026-12-20 |
| [Platform gap review](proposals/platform-gap-review.md) | Historical broad comparison; retains cross-cutting follow-ups | 2026-12-19 |
| [Mastra gaps](proposals/mastra-gaps.md) | Focused research and proposals: MCP serving, providers and live scoring | 2026-12-20 · `111c95b` |
| [Open standards](proposals/open-standards.md) | Research and recommendation: which open protocols and formats to adopt, defer or skip | 2026-12-29 · `a48489a` |
