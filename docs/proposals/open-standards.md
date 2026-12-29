# Open standards roadmap

Research dated 2026-12-29, against `a48489a`. Status: recommendation. Built: the first version of item 2
([Serving agents over A2A](../../README.md#serving-agents-over-a2a)), the Agent Skills folders of item 3, and Standard
Webhooks and W3C Trace Context from item 5. Nothing else here is approved, built or tested.

Which open standards should Yellow Duck speak, in what order, and which should it leave alone? This covers protocols and
formats. For products and libraries, see [Open source stack](open-source-stack.md).

Evidence is marked **S** (read in the standard's own repository) or **W** (web search results, often secondary). Confirm
every **W** claim at its source before building.

## Verdict

The platform already speaks the main agent protocols. The largest gaps are at its edges: outside clients cannot sign in
or call an agent in a standard way. Close those first, then packaging, then small interoperability fixes.

| Order | Standard | What it gives us | Evidence | Size |
| --- | --- | --- | --- | --- |
| 1 | MCP authorization: RFC 9728 and Client ID Metadata Documents | MCP clients sign users in without a pasted token | S | Large |
| 2 | A2A 1.0, server side | Agents from other vendors find and call ours | S | Medium |
| 3 | Agent Skills folders, then Agent Plugins 1.0 | Portable skills, and skills plus MCP servers in one package | S, W | Small, then medium |
| 4 | OpenAPI description of our API | Generated clients, and import into other tools | S | Medium |
| 5 | Standard Webhooks, W3C Trace Context, SBOM and SLSA provenance | Three independent small jobs | S, W | Small each |

Sizes are relative guesses, not estimates.

## What we already use

| Standard | Where | Gap |
| --- | --- | --- |
| AG-UI 1.0 | `GET /api/runs/:runID/ag-ui`, `packages/contracts/src/ag-ui.ts` | A stock client can read a run but not start or resume one |
| MCP 2026-07-28 and 2025 revisions | `packages/agent/src/tool/mcp.ts`, `apps/server/src/mcp/server.ts` | No OAuth discovery; the client reads no resources |
| Agent Skills | `apps/cli/src/formats.ts` and registry import/export | Extra `metadata` is dropped; scripts are read, never run |
| OpenTelemetry GenAI over OTLP | `apps/server/src/telemetry.ts` | Conventions are still "Development", so names can change |
| OpenAPI 3.x and Overlay 1.0 | `packages/builder/src/toolbox-openapi.ts` | Import only |
| OpenUI | `packages/builder/src/openui.ts`, Chat | None that matters here |
| OAuth 2 with PKCE, OIDC, WebAuthn | `packages/builder/src/oauth.ts`, `apps/server/src/auth/` | We are a client only, never an authorization server |

## 1. MCP authorization

- The 2026-07-28 authorization spec says MCP servers MUST implement Protected Resource Metadata (RFC 9728), and that
  clients and authorization servers SHOULD support Client ID Metadata Documents. No code here serves that metadata or
  a `WWW-Authenticate` challenge, so callers of `/api/mcp` need a personal access token or an agent key.
- This needs an authorization server. [Toolbox MCP endpoints](toolbox-v2-mcp-endpoints.md) put a new one, and dynamic
  client registration, out of scope. Client ID Metadata Documents avoid the second, not the first.
- **Decided:** a small authorization server of our own, for the MCP endpoint only. The [security design](mcp-sign-in.md)
  needs approval before any code.
- Later, for enterprise customers: the Enterprise-Managed Authorization extension, listed as stable. The DPoP and
  workload identity extensions are experimental.

## 2. A2A 1.0

Serve one published agent first. Calling external A2A agents is a separate, later step.

Built: the JSON-RPC server, without the input-required, auth-required and push notification rows below.

| A2A | Yellow Duck |
| --- | --- |
| Agent Card | Published agent version |
| `contextId` | Session |
| Task | Run |
| `TASK_STATE_INPUT_REQUIRED` | `ask_user` question |
| `TASK_STATE_AUTH_REQUIRED` | Tool approval or missing connection |
| Artifact | Run artifact |
| Push notification | New: outbound webhooks today cover publishing and labels, not runs |

- `@a2a-js/sdk` 1.3.0 is Apache-2.0. Its server integration targets Express and we use Hono, so expect an adapter. Under
  the provider SDK rule in `AGENTS.md`, one file should import it.
- Reuse the access, binding and unattended-run rules of the MCP endpoint. Do not add a second policy path.
- Major cloud platforms support A2A, but a mid-2026 review calls production use early (**W**).

## 3. Skills and plugins

- **Agent Skills:** built. Import, export, the CLI and Studio's zip import keep nested files such as `scripts/`,
  `references/` and `assets/`, and extra string `metadata` is accepted and dropped. Scripts are not run:
  [Phase 5](phase5-custom-code-decision.md) still rules out custom code. See
  [Manifest formats](../../README.md#manifest-formats).
- **Agent Plugins 1.0** (**W**): a folder with `plugin.json`, `skills/` and `mcp.json`. Support import and export in the
  registry after nested skills work. Read the specification itself first; we have not.

## 4. OpenAPI for our own API

The routes and Zod shapes in `packages/contracts` are the source. Generate the document from them and test that every
`Api.routes` entry appears. Mark admin routes, and decide which routes are a public promise before publishing.

## 5. Small jobs

- **Standard Webhooks:** built. Deliveries add `webhook-id`, `webhook-timestamp` and `webhook-signature` beside the
  unchanged `X-Xone-*` headers. See [Outbound webhooks](../../README.md#outbound-webhooks).
- **W3C Trace Context:** built for inbound `traceparent` on runs started over HTTP: the run span links the caller's span.
  It is not forwarded anywhere. A2A and MCP starts do not read it yet, and a run finished after a restart loses the
  link.
- **SBOM and SLSA provenance:** `.github/workflows/deploy.yml` sets `provenance: false`. Find out why before changing it.

## Also worth doing later

- **AG-UI input:** a `POST` that takes `RunAgentInput` and `resume`. AG-UI continues in a new run while ours stays
  waiting, so the mapping needs design.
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

## Decisions needed

1. Decided: build our own authorization server for MCP. Its [security design](mcp-sign-in.md) needs approval.
2. Which published agent goes first over A2A, and who will call it?
3. Which API routes are a public promise?
4. Do we have EU users?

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
  [Agent Plugins](https://aaif.io/blog/from-skills-and-tools-to-portable-agent-plugins),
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
