# Open standards roadmap

Research dated 2026-12-29, against `a48489a`. Versions and the [status of each item](#status) were checked again on
2026-12-29, against `dcaa041`. Status: recommendation; only the [MCP sign-in design](mcp-sign-in.md) is approved. Work
is tracked in the Linear project "Open standards".

Which open standards should Yellow Duck speak, in what order, and which should it leave alone? This covers protocols and
formats. For products and libraries, see [Open source stack](open-source-stack.md).

Evidence is marked **S** (read in the standard's own repository) or **W** (web search results, often secondary). Confirm
every **W** claim at its source before building.

## Status

**Built** is in the code. **Planned** is on the roadmap and not built. **Trigger only** waits for the named need.

| Item | Status |
| --- | --- |
| A2A 1.0 server: Agent Card, send, stream, get, list, cancel and subscribe | Built, off until an admin turns it on |
| A2A `input-required` for `ask_user` questions | Built |
| Agent Skills folders with nested files | Built; scripts are not run |
| Standard Webhooks signatures | Built |
| W3C Trace Context: inbound `traceparent` on runs started over HTTP, A2A and MCP | Built |
| MCP sign-in (AGE-32; then AGE-40, 48, 49, 56, 57, 60) | Planned; design approved |
| A2A approvals and account connections (`auth-required`) | Built |
| A2A push notifications | Built |
| Calling external A2A agents | Planned, later |
| Agent Plugins 1.1.0 import and export | Planned |
| OpenAPI description of our API | Planned |
| Forwarding `traceparent` | Planned |
| SBOM and SLSA provenance on release images | Built; unsigned |
| AG-UI input | Built |
| MCP Apps | Planned, later |
| SCIM, SAML, AuthZEN, OCSF, CloudEvents, AsyncAPI, AI Catalog, MCP Registry, Arazzo, Problem Details, OWASP agentic list | [Trigger only](#when-a-customer-or-feature-needs-it) |

## Verdict

The platform already speaks the main agent protocols. The largest gaps are at its edges: outside clients cannot sign in
or call an agent in a standard way. Close those first, then packaging, then small interoperability fixes.

| Order | Standard | What it gives us | Evidence | Size |
| --- | --- | --- | --- | --- |
| 1 | MCP authorization: RFC 9728 and Client ID Metadata Documents | MCP clients sign users in without a pasted token | S | Large |
| 2 | A2A 1.0, server side | Agents from other vendors find and call ours | S | Medium |
| 3 | Agent Skills folders, then Agent Plugins 1.1.0 | Portable skills, and skills plus MCP servers in one package | S | Small, then medium |
| 4 | OpenAPI description of our API | Generated clients, and import into other tools | S | Medium |
| 5 | Standard Webhooks, W3C Trace Context, SBOM and SLSA provenance | Three independent small jobs | S, W | Small each |

Sizes are relative guesses, not estimates.

## What we already use

| Standard | Where | Gap |
| --- | --- | --- |
| AG-UI 1.0 | `GET /api/runs/:runID/ag-ui`, `packages/contracts/src/ag-ui.ts` | No client-side tools, state or context; text input only; `POST /api/agents/:agentID/ag-ui` starts and resumes |
| MCP 2026-07-28 and 2025 revisions | `packages/agent/src/tool/mcp.ts`, `apps/server/src/mcp/server.ts` | No OAuth discovery; the client reads no resources |
| Agent Skills | `apps/cli/src/formats.ts` and registry import/export | Extra `metadata` is dropped; scripts are read, never run |
| OpenTelemetry GenAI over OTLP | `apps/server/src/telemetry.ts` | Conventions are still "Development", so names can change |
| OpenAPI 3.x and Overlay 1.0 | `packages/builder/src/toolbox-openapi.ts` | Import only; newer Overlay versions (1.1.0, 1.2.0) are refused |
| OpenUI | `packages/builder/src/openui.ts`, Chat | None that matters here |
| OAuth 2 with PKCE, OIDC, WebAuthn | `packages/builder/src/oauth.ts`, `apps/server/src/auth/` | We are a client only, never an authorization server |

## 1. MCP authorization

- The 2026-07-28 authorization spec says MCP servers MUST implement Protected Resource Metadata (RFC 9728), and that
  clients and authorization servers SHOULD support Client ID Metadata Documents. No code here serves that metadata or
  a `WWW-Authenticate` challenge, so callers of `/api/mcp` need a personal access token or an agent key.
- This needs an authorization server. [Toolbox MCP endpoints](toolbox-v2-mcp-endpoints.md) put a new one, and dynamic
  client registration, out of scope. Client ID Metadata Documents avoid the second, not the first.
- `/.well-known/*` does not reach the server today: Studio forwards only `/api/*`. MCP sign-in needs its metadata
  documents there, so Studio must forward them, with the same `Host` check as `/api`, and their routes must be in
  `Api.routes`. See [the security design](mcp-sign-in.md#parts-and-addresses).
- **Decided** on 2026-12-29 (AGE-32): our own OAuth authorization server, small and for the MCP endpoint only. The
  [security design](mcp-sign-in.md) is approved.
- Later, for enterprise customers: the Enterprise-Managed Authorization extension, listed as stable. The DPoP and
  workload identity extensions are experimental.

## 2. A2A 1.0

Serve one published agent first. Calling external A2A agents is a separate, later step.

Built: the JSON-RPC server, with input-required, auth-required and push notifications. The protocol
version is `1.0`; the latest specification release is the patch 1.0.1.

| A2A | Yellow Duck |
| --- | --- |
| Agent Card | Published agent version |
| `contextId` | Session |
| Task | Run |
| `TASK_STATE_INPUT_REQUIRED` | `ask_user` question or tool approval |
| `TASK_STATE_AUTH_REQUIRED` | Missing account connection |
| Artifact | Run artifact |
| Push notification | Its own stored delivery queue |

- Push notifications have their own stored delivery queue. It is not built on the existing
  [outbound webhooks](../../README.md#outbound-webhooks): those are best effort, are not retried and carry no run
  events, only publishing and label moves.
- `@a2a-js/sdk` 1.3.0 is Apache-2.0. Its server integration targets Express and we use Hono, so expect an adapter. Under
  the provider SDK rule in `AGENTS.md`, one file should import it.
- Reuse the access, binding and unattended-run rules of the MCP endpoint. Do not add a second policy path.
- Major cloud platforms support A2A, but a mid-2026 review calls production use early (**W**).

## 3. Skills and plugins

- **Agent Skills:** built. Import, export, the CLI and Studio's zip import keep nested files such as `scripts/`,
  `references/` and `assets/`, and extra string `metadata` is accepted and dropped. Scripts are not run:
  [Phase 5](phase5-custom-code-decision.md) still rules out custom code. See
  [Manifest formats](../../README.md#manifest-formats).
- **Agent Plugins 1.1.0** (published): a folder with `plugin.json` and any of `skills/`, `mcp.json` and `hooks.json`.
  Support import and export in the registry.
  - `hooks.json` is new in 1.1.0. Its entries run commands on agent events. Yellow Duck does not run package code, so
    hooks are reported and skipped, and so are `stdio` servers in `mcp.json`. The rest of the package still loads.
  - The specification allows this: a client need not support every component type, ignores those it does not, and
    skips a server whose transport it does not support, which it should report.
  - The `$schema` of `mcp.json` and `hooks.json` must name the same version as that of `plugin.json`.

## 4. OpenAPI for our own API

The routes and Zod shapes in `packages/contracts` are the source. Generate the document from them and test that every
`Api.routes` entry appears. Mark admin routes, and decide which routes are a public promise before publishing (AGE-34).
The latest published OpenAPI version is 3.2.1.

## 5. Small jobs

- **Standard Webhooks:** built. Deliveries add `webhook-id`, `webhook-timestamp` and `webhook-signature` beside the
  unchanged `X-Xone-*` headers. See [Outbound webhooks](../../README.md#outbound-webhooks).
- **W3C Trace Context:** built for inbound `traceparent` on runs started over HTTP, A2A and MCP: the run span links the
  caller's span, also when the run finishes after a restart. It is not forwarded anywhere.
- **SBOM and SLSA provenance:** built for release images; the attestations are not signed. `provenance: false` dated from
  the first version of the Deploy workflow with no recorded reason. See
  [Release images](../../README.md#release-images-sbom-and-provenance).

## Also worth doing later

- **MCP Apps:** interactive tool UI in a sandboxed frame. Our MCP client must read resources first.

## When a customer or feature needs it

| Standard | Trigger |
| --- | --- |
| SCIM, SAML | An enterprise customer asks for provisioning or SAML sign-in |
| AuthZEN 1.0 (final) | A customer brings its own policy engine |
| OCSF | Sending audit records to a security tool; it has AI agent fields |
| CloudEvents, AsyncAPI | We publish run events to other systems |
| AI Catalog 0.9 (release candidate) | A2A is live and agents need to be found by domain |
| MCP Registry `server.json` | Importing servers from a registry; the API is not yet v1 |
| Arazzo 1.1 | [Composite tools](composite-tools.md), which already follow its shape |
| Problem Details (RFC 9457) | A new API version; changing errors now breaks clients |
| OWASP Top 10 for Agentic Applications | The next security review, as a checklist |

## Not now

| Standard | Why |
| --- | --- |
| A2UI | Overlaps with OpenUI. Its React package needs Zod 3 and we use Zod 4 |
| Open Responses | Standardizes model APIs, which our adapters cover. Only useful to offer agents through that API |
| Agent Client Protocol | Connects coding agents to editors |
| IBM Agent Communication Protocol | Merged into A2A |
| Open Agent Spec, OASF | No clear winner for portable agent definitions |
| MCP Events | Sources disagree on whether it is final. Check again |
| Open Knowledge Format, memory formats | Early, and no settled memory standard was found |
| SCIM for agents | An individual draft that may have expired |
| WebMCP, Web Bot Auth | Only if agents browse the web |
| x402, AP2, UCP, Agentic Commerce Protocol | Only if agents buy things |

No settled format for sharing agent test sets was found. CNCF Serverless Workflow and ISO 42001 were not researched.

## Legal question

EU AI Act Article 50 transparency rules are reported to apply from 2026-08-02, with a grace period for marking output from
older systems that ended 2026-12-02 (**W**). A narrow search found no AI-generated label in Chat's English messages. Ask a
lawyer whether this applies to us. C2PA is the main open standard for marking generated files.

## Decisions

Tracked in the Linear project "Open standards".

| Decision | Issue | State |
| --- | --- | --- |
| Who authorizes MCP clients? | AGE-32 | Decided 2026-12-29: our own OAuth authorization server ([security design](mcp-sign-in.md)) |
| Which agent is offered over A2A first, and who calls it? | AGE-33 | Open |
| Which API routes are a public promise? | AGE-34 | Open |
| Does the product have EU users? | AGE-35 | Open |

## Versions checked

Checked on 2026-12-29. agent-plugins.org, modelcontextprotocol.io, docs.ag-ui.com, openid.net, spec.openapis.org and
aaif.io could not be reached, so GitHub copies were read instead where one exists.

| Standard | Version | Read at |
| --- | --- | --- |
| MCP | 2026-07-28 | [Releases](https://github.com/modelcontextprotocol/modelcontextprotocol/releases) |
| A2A | Protocol 1.0, release 1.0.1 | [Releases](https://github.com/a2aproject/A2A/releases) |
| AG-UI | 1.0 | [Repository](https://github.com/ag-ui-protocol/ag-ui) |
| Agent Plugins | 1.1.0, published | [Specification](https://github.com/agentplugins/agent-plugins-spec/blob/main/spec/1.1.0.md) |
| Agent Skills | No version number | [Specification](https://github.com/agentskills/agentskills/blob/main/docs/specification.mdx) |
| Standard Webhooks | 1.0.0 | [Specification](https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md) |
| W3C Trace Context | Level 1 is the Recommendation | [Repository](https://github.com/w3c/trace-context) |
| OpenTelemetry GenAI | Still "Development" | [Model](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/model/gen-ai/spans.yaml) |
| OpenAPI, Overlay | 3.2.1, 1.2.0 | [OpenAPI](https://github.com/OAI/OpenAPI-Specification/releases), [Overlay](https://github.com/OAI/Overlay-Specification/releases) |
| Arazzo | 1.1.0 | [Releases](https://github.com/OAI/Arazzo-Specification/releases) |
| AI Catalog | 0.9, release candidate | [Repository](https://github.com/Agent-Card/ai-catalog) |
| MCP Registry API | v0.1, not yet v1 | [Repository](https://github.com/modelcontextprotocol/registry) |
| AuthZEN Authorization API | 1.0 final (**W**: search result only) | [Announcement](https://openid.net/authorization-api-1-0-final-specification-approved/) |

## Sources

- MCP: [authorization](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2026-07-28/basic/authorization/index.mdx),
  [auth extensions](https://github.com/modelcontextprotocol/ext-auth), [Apps](https://github.com/modelcontextprotocol/ext-apps),
  [registry status](https://modelcontextprotocol.io/community/working-groups/registry),
  [Events](https://solace.com/blog/mcp-events-what-stands-behind-them/)
- A2A: [specification](https://github.com/a2aproject/A2A/blob/main/docs/specification.md),
  [JavaScript SDK](https://github.com/a2aproject/a2a-js),
  [adoption review](https://agentndx.ai/blog/a2a-protocol-adoption-mid-2026/)
- [AG-UI](https://github.com/ag-ui-protocol/ag-ui), [A2UI](https://github.com/google/A2UI),
  [Open Responses](https://github.com/openresponses/openresponses), [Agent Client Protocol](https://zed.dev/acp),
  [IBM ACP](https://www.ibm.com/think/topics/agent-communication-protocol)
- [Agent Skills](https://github.com/agentskills/agentskills/blob/main/docs/specification.mdx),
  [Agent Plugins](https://github.com/agentplugins/agent-plugins-spec),
  [AI Catalog](https://github.com/Agent-Card/ai-catalog), [Open Agent Spec](https://github.com/oracle/agent-spec),
  [Open Knowledge Format](https://github.com/GoogleCloudPlatform/knowledge-catalog/blob/main/okf/SPEC.md),
  [agent memory](https://dev.to/gosen/there-is-no-agent-memory-format-standard-i-counted-what-my-agent-remembers-instead-4b38)
- [Standard Webhooks](https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md),
  [CloudEvents](https://github.com/cloudevents/spec), [Arazzo](https://spec.openapis.org/arazzo/v1.1.0),
  [OpenTelemetry GenAI](https://github.com/open-telemetry/semantic-conventions-genai)
- [AuthZEN](https://openid.net/authorization-api-1-0-final-specification-approved/),
  [SCIM for agents](https://datatracker.ietf.org/doc/draft-wzdk-scim-agent-resource/),
  [OCSF](https://github.com/ocsf/ocsf-schema/blob/main/CHANGELOG.md),
  [OWASP agentic top 10](https://genai.owasp.org/2025/12/09/owasp-top-10-for-agentic-applications-the-benchmark-for-agentic-security-in-the-age-of-autonomous-ai/)
- [WebMCP](https://github.com/webmachinelearning/webmcp), [Web Bot Auth](https://datatracker.ietf.org/wg/webbotauth/),
  [commerce protocols](https://aaif.io/blog/there-is-no-one-agentic-commerce-protocol),
  [Article 50](https://artificialintelligenceact.eu/transparency-rules-article-50/)
