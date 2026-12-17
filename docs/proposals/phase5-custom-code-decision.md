# Phase 5: custom-code operation decision

Status: decision recorded 2026-12-17. No isolated external execution provider is approved, and no Xone-owned sandbox
or custom-code toolbox source is added. This is the documented rejection allowed by phase 5 because no real use case
requires custom code.

## Decision

Do not add a custom-code operation source or build a Xone-owned sandbox now. `docs/proposals/studio-tools.md` already
settles this direction: a safe sandbox is a separate security project, not a small extension of HTTP tool
configuration, and custom code remains an external MCP or later isolated execution integration.

No product use case, owner or workload in the repository needs code execution that the existing HTTP/API toolbox,
native core tools or MCP servers cannot express. Adding a provider without an approved use case would introduce a
second execution boundary, credential surface and network egress path without a consumer.

Custom code today goes through external MCP servers, which already run outside Xone and compile into `Tool.Info`
instances, so they use the existing parse → permission → execute ordering, approval policy, redaction and audit
requirements. Toolbox contracts accept only `api` and `native` sources with strict source fields, so a `code`,
`custom-code` or `sandbox` source (or injected `code`/`command`/`runtime` fields) cannot be stored, validated or
published as a toolbox version. Contract and builder tests cover this boundary.

## Options evaluated

| Option | Assessment |
| --- | --- |
| Xone-owned sandbox (local process, container or microVM) | Rejected. Isolation, image lifecycle, patching and escape prevention make it a separate security project; phase 1 lists arbitrary code execution as a non-goal. |
| Hosted code-execution provider (for example E2B, Modal Sandboxes, Cloudflare Sandbox SDK, Fly Machines, AWS Lambda or Daytona) | Not approved. None has a real use case or owner now; each adds third-party data processing, egress and billing, and needs a security review of its isolation and credential handling. |
| External MCP server | Approved path today. Operators configure an MCP server through the existing registry and toolbox model; it runs outside Xone and executes through the shared `Tool.Info` port with the existing permission, approval, redaction and audit rules. |
| Code execution inside the Xone server process | Rejected. It would end the server's trust boundary and bypass isolation. |

## Requirements if a provider is proposed later

A future proposal must name a concrete product use case and owner, then supply an operator-managed provider approval
record covering:

- **Isolation:** ephemeral execution per call, no shared state or tenant reuse, no ambient host credentials or
  filesystem, CPU/memory/disk/time limits, non-root user, read-only base image, and no network except the approved
  egress list. Isolation claims must be documented by the provider and reviewed for escape and side-channel risk.
- **Ownership and review:** an approval record naming the provider, endpoint, image/runtime and entry point. Custom
  operations are reviewed and published as immutable toolbox versions by an admin, never by the toolbox author alone.
  The published version pins the code or image digest.
- **Secrets:** definitions store secret references only; plaintext is resolved at the execution edge and bound to the
  provider endpoint. Values never enter prompts, definitions, events, traces, tests, audit exports or the sandbox
  environment unless the operation explicitly requires a referenced secret, and outputs are redacted before the model
  sees them.
- **Egress:** fixed provider endpoint and destinations; internal-address checks and operator-managed internal
  approvals apply; the model supplies no URL, hostname or header name.
- **Execution and audit:** the provider integrates behind `Tool.Info` and the existing toolbox compile, pin and
  recovery path, so parse → permission → execute ordering, risk-based approval policy and destructive no-remember
  rules stay unchanged. Every call records toolbox version, definition/code hash, target resource, approval result
  and outcome. Timeouts and retries are documented and bounded.
- **Failure behavior:** a provider outage or timeout fails closed with a redacted tool error and never falls back to
  in-process execution.

Revisit this decision only when a concrete use case and an approved provider exist. Until then no custom-code
contract, route, store, catalog source or Studio UI is added.
