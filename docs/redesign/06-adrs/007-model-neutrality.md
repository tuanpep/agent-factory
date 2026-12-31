# ADR 007 · Stay model-neutral, with approval by location

**Status:** proposed; needs your confirmation (07 Q5) · **Report:** §1 point 10, §5.4, §6g, "Single LLM or model-agnostic"

## Context

Two provider kinds are supported: OpenAI-compatible and Anthropic (`packages/contracts/src/provider.ts`). Each SDK is
imported by one adapter (`AGENTS.md`). A provider record has no location, and only provider switching knows named
destinations (`packages/contracts/src/provider-switch.ts:57-62`).

## Decision

Stay neutral. **Admin allows, Studio selects, Chat hides.** Each provider states where it processes data and who runs it,
and needs approval before use. A customer-hosted, OpenAI-compatible model is a supported first-class choice. Embedding,
reranking, OCR, judging and memory extraction follow the same rule. A release records its model and location, and moving
to another model is a new version with new tests.

## Alternatives

| Alternative | Why not |
|---|---|
| One vendor | Simpler, but gives up a clear difference and a residency answer |
| Free choice for every user | Breaks approval and residency |
| Automatic routing across all models | Hard to prove which model handled which data |

## Consequences

- Less lock-in for buyers.
- More testing per model, and vendor-only features arrive later (§7).
- The stated location is the administrator's declaration. The product can enforce it but cannot prove it.
