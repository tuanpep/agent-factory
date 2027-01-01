# Processing locations

Every service that receives company data is identified by its host and has a stated location, an optional operator and
an approval. Admins edit the list in Studio under Admin, Settings, Processing locations (`processing` in platform
settings).

The product enforces what an administrator states. It cannot prove where a service processes data.

## Modes

- `observe` (the default for every install, new or upgraded): calls go through. A call to a service that is not
  approved is recorded in the configuration audit as `config.processing.observed`.
- `enforce`: the call is refused before anything is sent and recorded as `config.processing.refused`. Builders are
  offered approved model providers only, and publishing a version with another one is refused.

An audit fact holds the kind of call and the host, never content. Each kind and host is recorded once a day per server
process. A host that is not listed reads as "location not stated". A model the customer hosts is listed and approved
like any other, for example `models.internal:8080`.

## Outbound calls that carry company data

| Kind | What leaves | Where it is checked |
| -- | -- | -- |
| `model` | Agent runs, fallbacks, compaction, titles, memory extraction, scorers | `packages/agent/src/host.ts` |
| `judge` | Classifier guardrails and completion judges | `packages/builder/src/providers.ts` |
| `embedding` | Knowledge passages, memories, search queries | `knowledge-bases.ts`, `memory-semantic.ts` |
| `reranking` | Search query and passages | `knowledge-bases.ts` |
| `ocr` | Uploaded PDFs | `knowledge-bases.ts` |
| `tool` | HTTP API toolbox operations, draft tests and `http_fetch` | `toolboxes.ts`, `@xone/tools` |
| `mcp` | Registry MCP servers | `mcp-servers.ts` |
| `guardrail` | HTTP guardrails | `agent-guardrails.ts` |
| `channel` | Replies to messaging channels | `channel/http.ts` |
| `webhook` | Release webhooks | `release-webhooks.ts` |
| `push` | A2A push notifications | `apps/server/src/server.ts` |
| `telemetry` | OTLP content; run metadata is still sent | `apps/server/src/telemetry.ts` |

A new outbound call adds its kind to `Processing.KINDS` in `packages/builder/src/processing.ts` and asks the gate.

Audit delivery to an outside system does not exist yet; when it does it must ask the gate too.

Not covered, because no task, document or answer is sent: sign-in (SSO), OAuth connection token exchange, account mail
(invites and password resets) and OTLP metrics, which are counts only.

A published release records the model and the stated location of its provider at publish time.

## Assumption

The first customer's facts are not agreed (AGE-123). Nothing is approved or preset, and observe is the default until an
admin chooses.
