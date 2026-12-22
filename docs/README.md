# Documentation and proposal index

Reviewed 2026-12-21 against `560ec13` by source inspection, not runtime verification. This index records status and precedence; it does not approve implementation or migration.

1. For **current behavior**, use [the repository README](../README.md) for orientation and verify against [contracts](../packages/contracts/src/api.ts), [route policy](../apps/server/src/auth/policy.ts), handlers, service/store source and tests. Where descriptions disagree, the source at the revision in use governs.
2. For **Studio design**, [Design language](proposals/studio-design-language.md) governs visual language and templates; [Form UX](proposals/studio-forms-ux.md) is the field and interaction reference within those rules. Neither overrides contracts or permissions. The earlier console rebuild is delivery history, not a competing UI specification.
3. For **future changes**, use the paired consolidation documents for scope and rollout gates. Security decision records govern their stated designs, not unrelated proposals. Historical sketches and research explain intent; they do not establish current behavior or approve work.

Other starting points: [Project profile](profile/README.md) (historical snapshot), [security notes](security/), and [use cases](usecases/).

| Document | Status and scope | Original date / revision |
| --- | --- | --- |
| [Studio consolidation](proposals/studio-consolidation.md) | Proposal: navigation, API and service boundaries, storage design | 2026-12-21 · `560ec13` |
| [Consolidation rollout](proposals/studio-consolidation-rollout.md) | Planning only: compatibility, rehearsal, approval, cutover and retirement | 2026-12-21 · `560ec13` |
| [Studio design language](proposals/studio-design-language.md) | Approved design reference: visual language and templates | 2026-12-19 |
| [Studio forms UX](proposals/studio-forms-ux.md) | Proposed design reference: field behavior and interactions | 2026-12-17 |
| [Studio console](proposals/studio-console.md) | Historical rebuild: delivery, screen and information architecture context | 2026-12-18 · `5ad2308` |
| [Studio hardening](proposals/studio-hardening.md) | Findings revalidated by source; remaining hardening proposals | 2026-12-20 · `bfd14e7` → `560ec13` |
| [Studio tools](proposals/studio-tools.md) | Historical toolbox design; schemas supersede its sketches | 2026-12-16 · `50a51f8` |
| [Cloud tool model](proposals/cloud-tool-model.md) | Decision: data-defined tools, no in-process plugins, opt-in defaults | 2026-12-17 |
| [Phase 4 auth and security](proposals/phase4-auth-security.md) | Historical security baseline: accounts, ownership, secrets and audit | 2026-12-17 · `9d58a41` (added) |
| [Phase 5 custom code](proposals/phase5-custom-code-decision.md) | Decision: no custom-code source or Xone-owned sandbox | 2026-12-17 |
| [Toolbox v2](proposals/toolbox-v2.md) | Historical proposal and open questions: versions, manifests, auth and contribution | 2026-12-19 |
| [Toolbox v2 auth security](proposals/toolbox-v2-auth-security.md) | Design decision: connections, OAuth and per-user auth | 2026-12-19 |
| [Registry v2](proposals/registry-v2.md) | Historical proposal plus decisions: releases, pins, manifests and checks | 2026-12-19 |
| [API service](proposals/api-service.md) | Historical framework and cloud architecture research | 2026-12-14 |
| [Resumable runs](proposals/resumable-runs.md) | Historical recovery design and failure cases | 2026-12-16 · `072c13b` (last revised before audit) |
| [Agent memory](proposals/agent-memory.md) | Research and proposal with current implementation notes | 2026-12 |
| [Guardrails](proposals/guardrails.md) | Research and design with current implementation notes | 2026-12-20 |
| [Knowledge and artifacts](proposals/knowledge-and-artifacts.md) | Research and design with current backend and UI scope notes | 2026-12-20 |
| [Platform gap review](proposals/platform-gap-review.md) | Historical broad comparison; retains cross-cutting follow-ups | 2026-12-19 |
| [Mastra gaps](proposals/mastra-gaps.md) | Focused research and proposals: MCP serving, providers and live scoring | 2026-12-20 · `111c95b` |
