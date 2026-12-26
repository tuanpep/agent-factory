# Open source for the agent builder platform

Research dated 2026-12-24. Status: recommendation, nothing adopted or installed.

Licenses, versions and project status come mostly from third-party articles found by web search, not from each
project's repository. Read the `LICENSE` file and security advisories before adopting anything. Nothing below was run
against this platform.

## Verdict

Most of an agent builder already exists here: the run loop, versions, approvals, guardrails, evaluation, knowledge
bases, MCP and OTLP export. Do not adopt another builder or framework. Fill specific gaps behind the ports that exist.

| Order | Gap | Pick | How it plugs in | Effort |
| --- | --- | --- | --- | --- |
| 1 | Knowledge search scales poorly | pgvector + PostgreSQL full-text search | `knowledge-store/postgres.ts`, new migration step | Code |
| 2 | No trace UI or cost dashboards | Langfuse | Existing OTLP exporter | Config, untested |
| 3 | Weak parsing of scans and tables | Docling | Service called at upload, beside `extract.ts` | Small code |
| 4 | No reranking | bge-reranker-v2-m3 or Qwen3-Reranker | New port after rank fusion | Small code |
| 5 | No prompt injection detection | Prompt Guard 2, Presidio for wider PII | Existing `http` guardrail, small adapter service | Small code |
| When needed | Code execution | OpenSandbox, behind an MCP server | MCP toolbox source | Separate project |
| When needed | Many model providers | LiteLLM or Bifrost | Provider `baseUrl` | Config |

## 1. Knowledge search (the one real weakness found in the code)

Implemented on 2026-12-24: ranking now runs in PostgreSQL (pgvector and a token index). The text below is the finding
before the change.

`search` in `packages/builder/src/knowledge-store/postgres.ts` selects every chunk of the attached bases, parses each
embedding from JSONB, and ranks in JavaScript, on every query. Cost grows linearly with the corpus.

- Use [pgvector](https://github.com/pgvector/pgvector) (PostgreSQL License) for vectors and built-in `tsvector` for
  keywords, keeping the current rank fusion. No new service. The compose images need pgvector added.
- A vector index needs a fixed dimension, and the embedding model is configurable here. Design that first.
- ParadeDB `pg_search` adds BM25 but is reported as AGPL-3.0.
- A separate vector database is not justified yet.
- Measure retrieval quality on your own documents. [One benchmark](https://zeybek.dev/blog/hybrid-search-in-postgres-measured)
  found full-text fusion scoring below vector search alone.

## 2. Observability and evaluation

`apps/server/src/telemetry.ts` already sends GenAI spans and scores over OTLP/HTTP JSON.

- **Langfuse**: MIT core, `ee/` features (retention, audit logs, SCIM, project roles) need a key. Reported acquired by
  ClickHouse in January 2026. Self-hosting needs PostgreSQL, ClickHouse and more, so it is heavy for one server.
  Set `XONE_OTEL_TRACES_ENDPOINT` to its OTLP traces path with an `Authorization` header in `XONE_OTEL_HEADERS`.
- **Arize Phoenix**: one container, but most sources say Elastic License 2.0 (no offering it as a hosted service).
  Check that it accepts JSON OTLP first.
- Keep cases, gates and sampled scoring in Xone. They are tied to your versions.

## 3. Documents

- **Docling** (MIT): the safest license. Adds OCR and table structure; scans are refused today.
- **MinerU**: reportedly more accurate, under a custom license with revenue and user thresholds and attribution.
- **Marker**: model weights are restricted above a funding or revenue cap.

Docling is Python, so run it as its own service.

## 4. Rerankers

bge-reranker-v2-m3, Qwen3-Reranker and mxbai-rerank-v2 are reported Apache 2.0. Jina's are CC BY-NC (not for
commercial self-hosting). Serving stacks were not researched. Add reranking only after item 1 and a retrieval test.

## 5. Guardrails

- **LLM Guard** is reported archived (July 2026). Do not start on it.
- **Presidio** covers PII, not injection. Built-in `pii` and `secrets` guardrails may already be enough.
- **Prompt Guard 2 / Llama Guard** are models with Meta's own license terms; not evaluated here.
- **NeMo Guardrails** (Apache 2.0) is active but overlaps with what Xone already has.

No detector stops prompt injection reliably. Permission rules and approvals remain the control.

## Sandbox

[Phase 5](phase5-custom-code-decision.md) rejected custom code until a use case and owner exist. That still stands.
If one appears:

- **[OpenSandbox](https://github.com/opensandbox-group/OpenSandbox)** (Apache 2.0): Docker first, Kubernetes later.
- **E2B** (Apache 2.0, Firecracker): strong isolation, but you operate its control plane.
- **Kubernetes Agent Sandbox** (gVisor or Kata): if already on Kubernetes.
- **Daytona**: reported closed-source since June 2026. Avoid.

## Model gateway

The platform already has providers, fallbacks, native Anthropic and cost quotas, so a gateway adds little now.

- **LiteLLM**: MIT except `enterprise/`. PyPI releases 1.82.7 and 1.82.8 were
  [malicious](https://docs.litellm.ai/blog/security-update-march-2026), and an Enterprise-licensed proxy had a
  critical master key leak. If used, pin the official image by digest.
- **Bifrost** (Apache 2.0, Go) and **Portkey gateway** (MIT, TypeScript) are lighter alternatives.

## Other parts

| Part | Note |
| --- | --- |
| Object storage | MinIO community was archived in April 2026. Compose already uses the `pgsty/minio` fork. SeaweedFS or Garage are the fallbacks. |
| Web search and crawl | SearXNG and Firecrawl are AGPL-3.0; Crawl4AI is Apache 2.0. Add as MCP or HTTP toolboxes. |
| Browser automation | browser-use (MIT). Same isolation concerns as a sandbox. |
| Builders to learn from | Langflow (MIT), Dify (modified Apache), n8n (fair-code). Reference only. |
| Memory | Mem0, Zep/Graphiti and Letta were not researched. Xone has its own memory store. |

## Sources

- [LiteLLM security update](https://docs.litellm.ai/blog/security-update-march-2026)
- [Langfuse and Phoenix comparison](https://www.morphllm.com/comparisons/arize-phoenix-vs-langfuse)
- [Parser licenses](https://firstgiven.com/blog/docling-vs-mineru-vs-marker-pdf-parser)
- [Sandbox comparison](https://www.vaquill.ai/blog/open-source-sandboxes-for-ai-agents)
- [Guardrails overview](https://clickhouse.com/resources/engineering/llm-guardrails)
- [Postgres hybrid search](https://www.paradedb.com/blog/hybrid-search-in-postgresql-the-missing-manual)
- [Rerankers](https://futureagi.com/blog/best-rerankers-for-rag-2026/)
- [MinIO alternatives](https://wz-it.com/en/blog/minio-successor-s3-storage-comparison/)
- [Web crawlers](https://blog.gcrawlai.com/best-open-source-web-crawlers/)
- [Agent platforms](https://agpt.co/compare/best-open-source-ai-agent-platforms/)
