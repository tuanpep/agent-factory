# Design: a centralized toolbox for reusable agent tools

Status: historical design; phases 1–4 were implemented, and phase 5 evaluated with a no-provider decision record
([phase5-custom-code-decision.md](phase5-custom-code-decision.md)). Researched on 2026-12-16, checked against `50a51f8`;
this document records the design and earlier rationale. Later additions include MCP definition review, persisted
platform settings and live MCP configuration reconciliation. Code-defined packs named in the original design were
later replaced by the `native` toolbox source (core tools from `packages/tools`); MCP servers remain separate registry
refs selected on an agent (see [README](../../README.md)). Phase 4's authentication roles, ownership/review workflow,
encrypted per-user credentials and audit export are recorded in [phase4-auth-security.md](phase4-auth-security.md).

At `560ec13`, the [toolbox schema](../../packages/contracts/src/toolbox.ts) and [route contracts](../../packages/contracts/src/api.ts)
supersede the configuration and endpoint sketches below. The schema includes API, OpenAPI, native and MCP sources;
legacy registry MCP refs are not the model for new agent writes.

This proposal replaces the earlier "define agent tools in Studio" design. It keeps the useful part of that proposal, a
data-defined HTTP executor, but places it inside a versioned toolbox catalog that can also contain native core tools
and MCP tools.

## Decision needed

Approve phase 1 of a centralized toolbox with these boundaries:

- Studio edits toolbox drafts; it does not execute tools in the browser.
- `@xone/builder` stores, validates, tests and publishes toolbox versions.
- `@xone/tools` executes HTTP operations through the existing `Tool.Info` port.
- `@xone/agent` compiles selected toolbox versions into concrete tool instances; its run loop does not change.
- Agents and runs pin immutable toolbox versions.
- Only trusted local operators may use this feature until Studio authentication and roles exist. (Phase 4 replaces this boundary
  with local accounts, roles and ownership; see [phase4-auth-security.md](phase4-auth-security.md).)

The first implementation should expose one read-only API toolbox in a sandbox or public environment. It should not add a
gateway, arbitrary code execution, OpenAPI auto-publishing, or tool search.

## Problem

Xone already has three ways to provide tools, but none is a good reusable control plane for ordinary REST integrations:

| Source | Current path | Cost |
| --- | --- | --- |
| Native core tool | New `packages/tools` module behind a `native` toolbox source | Review and deploy in code for each core capability |
| Remote MCP server | Configure a hosted server in Studio | A separate service for one simple API call |
| Built-in `http_fetch` | Agent tool | GET only, no service credentials, arbitrary URL retrieval |

The common requirement is narrower: give several agents a small, named set of operations against a known service. The
operation should use a centrally managed credential, pass through the same permission gate as every other tool, and appear
in the same run history.

The earlier proposal solved the execution shape but treated an API item as the long-term registry abstraction. That leaves
three gaps:

1. A service definition is not the same thing as an agent-facing bundle of selected tools.
2. Mutable shared definitions can change the behavior of published agents and resumed runs.
3. MCP and native tools need the same provenance, version and review information if Studio presents them together.

## Goals

- Let an operator define and reuse HTTP API operations without a code deploy.
- Let an agent select all or part of a toolbox.
- Normalize native core tools, HTTP operations and MCP tools into the existing `Tool.Info` runtime port.
- Keep permissions, approvals, execution order and run events in `@xone/agent`.
- Keep secrets out of prompts, agent specs, run records and exports.
- Make published tool behavior reproducible and rollbackable.
- Reject unsafe URL construction and uncontrolled egress before phase 1 ships.
- Give Studio field-level validation, test results and dependency visibility.

## Non-goals

Phase 1 will not provide:

- arbitrary code execution or a Xone-owned sandbox;
- a second agent runtime or an MCP gateway service;
- model-supplied full URLs or hostnames for API calls;
- automatic publication of imported OpenAPI operations;
- runtime semantic tool search;
- per-user credentials or multi-user ownership;
- approval of internal destinations by a toolbox author;
- a guarantee that a pinned MCP definition describes unchanged server-side behavior.

## Proposed model

The toolbox is a control-plane object. It describes reusable capabilities and their dependencies. It does not replace the
engine's execution or permission model.

```mermaid
flowchart LR
  studio["Studio<br/>edit draft"] --> validate["Builder<br/>validate and test"]
  validate --> publish["Builder<br/>publish immutable version"]
  publish --> agent["Agent revision<br/>select toolbox tools"]
  agent --> compile["AgentSpec.compile<br/>resolve concrete tools"]
  compile --> run["Agent run<br/>parse → permission → execute"]

  native["Native core tools"] --> compile
  api["HTTP/API source"] --> validate
  mcp["MCP source"] --> validate
```

The key boundary is that Studio and the builder manage definitions, while the existing engine remains the only place that
runs an agent tool call.

### Toolbox, source and tool

Use these concepts even if phase 1 stores only one API source per toolbox:

```ts
type ToolboxSourceRef =
  | { type: "native"; tools?: string[]; allowHosts?: string[] }
  | { type: "api"; api: string; operations?: string[] }

type ToolboxSpec = {
  name: string
  description: string
  category: string
  sources: ToolboxSourceRef[]
  tools?: string[]
}
```

An API source groups operations that share a base origin, credential bindings and egress policy. A toolbox selects the
operations that an agent may see. This preserves the earlier proposal's useful grouping without making `api` the only
reusable unit.

### HTTP operation

Phase 1 supports a deliberately restricted operation shape:

```json
{
  "name": "get_order",
  "description": "Look up one order by its ID.",
  "method": "GET",
  "path": "/orders/{id}",
  "parameters": {
    "type": "object",
    "additionalProperties": false,
    "required": ["id"],
    "properties": { "id": { "type": "string", "description": "Order ID" } }
  },
  "fixed": { "query": { "expand": "items" } },
  "response": { "select": ["id", "status", "items"], "maxBytes": 20000 },
  "risk": "read"
}
```

The API source supplies `baseUrl`, credential references and operator-controlled host policy. The model supplies only
structured operation arguments. It never supplies a full URL, an authority, or arbitrary header names.

Each operation becomes a tool named `<prefix>_<operation>`. The prefix is immutable because permission rules key on tool
names. Names must be unique across the compiled agent, including native core, API and MCP tools. A collision is a
compile error, not a last-write-wins choice.

### Runtime normalization

All sources become the existing `Tool.Info` shape. The runtime object must not lose source identity. The catalog and
compiled pins retain:

```ts
type ToolPin = {
  toolboxID?: string
  toolboxVersion?: number
  sourceID: string
  toolName: string
  definitionHash: string
}
```

The engine still receives `Tool.Info`. The builder uses `ToolPin` for compilation, diagnostics, audit and recovery.

## Versioning and publication

Toolbox drafts must not be mutable runtime dependencies. A run started from an agent revision must keep using the same
toolbox version even if Studio edits the draft later.

```text
draft → validate → test → publish version → select from agent draft → publish agent revision → run
```

Every toolbox version contains the complete normalized source configuration, a content hash and the test status known at
publication. Publishing creates a new version. Revert creates another version pointing to prior content; it does not
rewrite history.

An agent revision stores the toolbox ID, version, selected tool names and definition hashes. A run stores the resulting
pins with its agent revision and settings version. Recovery recompiles those pins and refuses the run with field errors if
a dependency is missing, disabled or no longer compatible.

MCP definitions follow the same rule at the interface level. When the discovered name, description, input schema, output
schema or annotations change, the full definition hash changes and the tool requires review before a new toolbox version
can be published. This catches interface-level rug pulls; it cannot prove that unchanged MCP metadata represents unchanged
server behavior.

## Package ownership

| Layer | Owns | Does not own |
| --- | --- | --- |
| `@xone/contracts` | Toolbox, API operation, source, version, pin, catalog and route schemas | Execution, persistence, secrets, DNS, MCP connections |
| `@xone/agent` | `AgentSpec.compile`, `Tool.Info`, parse/permission/execute ordering, approvals, run events | Builder, Studio, product tools, configuration tables |
| `@xone/tools` | HTTP executor, request mapping, response shaping, egress checks, native core tool modules | Which agent selects a tool, persistence, Studio policy |
| `@xone/builder` | Config store, toolbox versions, secrets, catalog, MCP connections, validation, tests, publication | HTTP handlers, browser UI, network binding |
| `apps/server` | Bootstrap, auth boundary, host/origin checks, thin handlers | Agent/tool business rules |
| `apps/studio` | Forms, pickers, test and publication UI | Secret values, execution logic |

This follows the repository dependency rule: contracts are browser-safe; agent imports only contracts; tools import agent;
builder composes tools and catalogs; apps provide wiring and I/O.

## Security requirements

Phase 1 must include the following controls. They are part of the design, not follow-up hardening.

### Egress and URL construction

- Allow only `http` and `https`.
- Keep the host and base path in the saved API source. Do not accept a model-supplied full URL.
- Encode every path parameter as one path segment.
- Reject `.` and `..`, slash-containing path values and traversal after URL construction.
- Validate the final origin and path prefix.
- Check every redirect hop, with a finite redirect limit.
- Do not let an author-created allowlist bypass internal-address checks. Internal destinations require an operator-managed
  approval record.
- Resolve and classify all A and AAAA records. The current `Egress.check` documents a DNS rebinding gap because `fetch`
  resolves again; phase 1 must either use a pinned connection adapter or add network isolation that makes this gap
  non-exploitable for the deployment.

The need for path encoding is concrete. FastMCP disclosed a high-severity authenticated SSRF/path traversal issue where
unencoded path parameters escaped the intended API prefix and retained authorization headers
([GHSA-vv7q-7jx5-f767](https://github.com/PrefectHQ/fastmcp/security/advisories/GHSA-vv7q-7jx5-f767)). OWASP recommends positive
allowlists, exact host matching, resolved-IP validation, DNS-rebinding protection and redirect control
([SSRF Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)).

### Credentials and output

- Store only secret references in toolbox definitions.
- Bind each credential to exact approved hosts and schemes.
- Resolve plaintext only inside the builder/executor edge that sends the request.
- Never place secret values in prompts, tool definitions, events, traces, tests or exports.
- Redact every known secret value from HTTP and MCP output before the model sees it.
- Return selected structured fields where possible, not raw response bodies or HTML.
- Treat every HTTP and MCP result as untrusted data, not instructions.

MCP guidance forbids unvalidated token passthrough because it can bypass downstream audience, monitoring and accountability
controls ([MCP security best practices](https://modelcontextprotocol.io/specification/2026-07-28/basic/security_best_practices)).

### Permission and testing

- Read/write/destructive risk is explicit metadata.
- Operations that can change data default to `ask`.
- Destructive tools are never covered by remembered approvals by default.
- Permission is checked after argument parsing and before execution, as required by the existing engine.
- A write or destructive Test call displays the exact redacted request and requires confirmation.
- Every call records the toolbox version, tool definition hash, target resource, approval result and outcome.
- Apply timeout, request-size, response-size, retry and rate limits.

MCP's tool guidance recommends visible invocation, human confirmation for sensitive operations, input/result validation,
timeouts and audit logging ([MCP tools](https://modelcontextprotocol.io/docs/concepts/tools)).

### MCP source changes

MCP descriptions, schemas and results are third-party data. Hash the complete discovered tool definition and require review
when it changes. Do not copy third-party descriptions into system policy or trusted instructions. OWASP identifies tool
poisoning, rug pulls, shadowing, confused deputy behavior and output injection as MCP risks
([MCP Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/MCP_Security_Cheat_Sheet.html)).

## API and Studio surface

Define contracts and routes before handlers. The minimum routes are:

```text
GET    /api/toolboxes
POST   /api/toolboxes
GET    /api/toolboxes/:id
PUT    /api/toolboxes/:id
DELETE /api/toolboxes/:id
POST   /api/toolboxes/:id/validate
POST   /api/toolboxes/:id/test
POST   /api/toolboxes/:id/publish
GET    /api/toolboxes/:id/versions
GET    /api/toolboxes/:id/versions/:version
POST   /api/toolboxes/:id/rollback
GET    /api/catalog/tools
```

Studio should show the toolbox draft, operations, destination host, credential name, risk, permission default, last test,
published version and definition changes. It must never show a secret value.

The agent builder should select a toolbox and then select all or some operations. The catalog endpoint should show the
compiled model-facing definition, source, risk, and matching permission patterns.

## Storage direction

The toolbox uses the versioned per-scope store pattern described in `packages/builder/AGENTS.md`, not a separate
mutable `http_tools` table. The conceptual records are:

```text
config(kind='toolbox', id, head_version, ...)
config_version(kind='toolbox', id, version, spec, hash, status, created_at, published_at)
tool_definition_snapshot(toolbox_id, version, tool_name, definition, hash)
toolbox_test(id, toolbox_id, version, operation, input, result, passed, created_at)
```

Secrets remain in the dedicated secret store and toolbox bodies contain names or references only. A published agent revision
and each run retain the toolbox version and tool-definition pins it used.

## Alternatives

### Keep one mutable HTTP-tool row per operation

This is smaller initially, but it duplicates base URLs and credentials, makes service-level policy harder to review, and
allows a shared edit to change several agents without a publication boundary. It is not the recommended model.

### Add an MCP gateway

A gateway can aggregate OpenAPI, Lambda and MCP targets and add centralized authentication and discovery. AWS AgentCore
documents this pattern ([Gateway concepts](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-core-concepts.html)). It is
not phase 1 because it adds another service, permission boundary, deployment and failure mode before Xone has a stable
toolbox control plane.

### Run user code in a Xone sandbox

Do not build this. A safe sandbox is a separate security project, not a small extension of HTTP tool configuration. Custom
code remains an external MCP or later isolated execution integration.

### Import and publish every OpenAPI operation

Do not do this. OpenAPI import should fill a draft and let an operator select and shape operations. Microsoft Foundry and AWS
AgentCore both require operation identifiers and impose schema/serialization limitations on OpenAPI tools
([Microsoft OpenAPI tools](https://learn.microsoft.com/en-us/azure/foundry/agents/how-to/tools/openapi),
[AWS OpenAPI limitations](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-schema-openapi.html)).

## Delivery plan

| Phase | Delivers | Exit condition |
| --- | --- | --- |
| 1. Safe API toolbox | API source, HTTP executor, strict schemas, egress and path controls, host-bound secrets, risk defaults, test confirmation, immutable toolbox version, agent selection, catalog and Studio form | A trusted operator adds and publishes a read-only API operation without a code deploy; a run uses the pinned version |
| 2. Change governance | Draft/publish/rollback UI, version history, definition hashes, secret redaction, operator-approved internal destinations, MCP change review, conflict handling | A bad toolbox version can be rejected or rolled back without changing existing runs |
| 3. Scale | OpenAPI import into drafts, operation selection, compatibility warnings, tool search and categories | An agent with a large toolbox can discover the right operation without loading every definition |
| 4. Multi-user contribution | Login, roles, owners, per-user credentials and audit export (implemented; see [phase4-auth-security.md](phase4-auth-security.md)) | Non-admin contributors can add tools under review |
| 5. Custom code | Evaluate an isolated external execution provider if a real use case requires it (evaluated; no provider approved, see [phase5-custom-code-decision.md](phase5-custom-code-decision.md)) | One approved custom operation runs with documented isolation and ownership |

## Tests and evidence

Phase 1 must use the repository's real ports and a real local HTTP server, not a copied executor in tests.

Required coverage includes contracts for toolbox and routes, HTTP mapping and response projection, path traversal and
redirects, egress ranges and allowlist behavior, credential host mismatch, limits and timeouts, name collisions, compile
errors, permission behavior, recovery using the original pin, and MCP definition fingerprints.

The existing prototype showed that an operation can produce a strict schema and call a local server, but it did not cover
Studio, storage or import. That is evidence for the executor shape only, not for the complete feature. OpenAPI import remains
a later test-and-edit workflow. Tool descriptions need careful authoring: the earlier proposal cites a study where better MCP
descriptions improved median task success but also made some cases worse.

## Open questions and owners

1. **Product owner:** Is the first Studio object named `Toolbox`, with `API source` inside it, or should phase 1 keep the UI
   label `API tool` while the storage model starts as a toolbox?
2. **Security owner:** Which operator-controlled records approve internal destinations, and can phase 1 avoid internal APIs?
3. **Platform owner:** Can the server keep a connection bound to an egress address after validation, or does phase 1 require
   network isolation instead?
4. **Product owner:** Which read-only sandbox API is the first real integration? A small orders/status lookup is preferred.
5. **Platform owner:** Are MCP definition changes blocked immediately, or only blocked from new publication while existing
   pins continue to run?
6. **Security owner:** Which secret backends are supported when encrypted database secrets replace environment references?
   Decided in phase 4: encrypted database secrets use AES-256-GCM with a keyring from `XONE_SECRET_KEYS` /
   `XONE_SECRET_KEY_ACTIVE`; environment references remain only for admin/legacy toolboxes and MCP `registry.allowEnv`.
   Contributors resolve only their own secrets. See [phase4-auth-security.md](phase4-auth-security.md).

## Recommendation

Approve the centralized toolbox model and implement phase 1 as one vertical slice. Keep the first storage item compatible
with the existing versioned configuration design, even if the first UI exposes only API operations. Do not make mutable API
items, author-controlled internal allowlists, raw URL templates, or automatic OpenAPI publication part of the first release.
