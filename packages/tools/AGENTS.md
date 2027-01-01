# @xone/tools

Standard tools any agent can use: workspace files, notes, time, HTTP fetch. Each module exports `tools(options)`
returning `Tool.Info[]`; the caller composes them with its own tools.

## Rules

- Imports `@xone/agent` (for `Tool`) only. Never import a product or anything from `apps/`;
  tools for a product or service are Studio toolboxes (HTTP API operations or registry MCP servers).
- Tool names, descriptions and parameters are part of the model's prompt. Change them deliberately.
  They also make up the definition hash recovery compares: when a changed core tool still takes old calls, add the
  old hash to `SUPERSEDED` in `native.ts`.
- Every model-supplied path goes through `Workspace.resolve`. A new file tool must call it before touching the disk.
- Tools declare `resources` (file names, hosts) so the permission policy can match them.
- Errors the model can act on are `Tool.Error`. Outside text (files, web pages) is data: say so in the description.
- Outbound HTTP goes through `HttpRequest.send`: it calls `Egress.inspect` and pins every hop to classified
  addresses, refuses internal addresses unless the operator approved the host, and controls redirects, timeouts and
  byte caps. Author/agent `allowHosts` only narrows public destinations.
- Do not read `process.env`. The caller passes folders, hosts, approvals and limits in.
- An HTTP write is retried only when its operation declares `idempotent`, with the same `Idempotency-Key`. A 4xx other
  than 408 and 409 is a refusal; once a request may have reached the service, every other failure is `unknown`. An
  operation's `lookup` confirms a write only through a record that carries its key.
- `input` is the only schema; `Tool.define` makes the strict JSON Schema from it. Optional arguments are `.nullish()`.

## Modules

| Module              | Owns                                                                                                                                                                                                                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workspace.ts`      | `Workspace.resolve` (sandbox: no `..`, no absolute paths, symlinks resolved) and `Workspace.list`.                                                                                                                                                                                                      |
| `files.ts`          | `Files.tools({ workspaceDir, artifacts })`: lists and reads local inputs and current-run artifacts. `workspaceDir` may be a live provider; `write_file` saves artifacts through the injected port, never to disk.                                                                                       |
| `notes.ts`          | `Notes.tools({ workspaceDir })`: `save_note`, `read_notes` (`notes.md` in the workspace). `workspaceDir` may be a live provider.                                                                                                                                                                        |
| `time.ts`           | `Time.tools()`: `get_current_time`.                                                                                                                                                                                                                                                                     |
| `egress.ts`         | `Egress.inspect(url, policy)`: resolves and classifies all A/AAAA addresses; `allowHosts` narrows public hosts, `approvedInternalHosts` is operator-only; `Egress.blocked(ip)`, `Egress.matches(pattern, host)`.                                                                                        |
| `http-request.ts`   | Shared `HttpRequest.send`: per-hop `Egress.inspect`, pinned `node:http`/`https` lookup, redirect limit, per-attempt timeout, cancellation, byte cap and typed `Failure` kinds; GET-only retries for transient network/timeouts and eligible 5xx.                                                        |
| `http.ts`           | `Http.tools({ allowHosts?, approvedInternalHosts?(), maxBytes? })`: `http_fetch`, GET only, host allowlist, shared pinned transport and response cap.                                                                                                                                                   |
| `http-operation.ts` | `HttpOperation.tools/create`: strict toolbox operation schemas (supported-keyword whitelist), request mapping, path/origin validation, response projection, secret redaction and shared transport execution.                                                                                            |
| `native.ts`         | `Native.tools/validateSpec`: the core native toolbox source. Selects the modules above by canonical tool name, attaches category and toolbox pins, and validates a native `Toolbox.Spec`. `workspaceDir` and `approvedInternalHosts` may be live providers so settings updates apply without a restart. |
| `composite.ts`      | `Composite.tools/create/validate`: declarative sequences of operations from one toolbox version, compiled into one ordinary `Tool.Info`. Sequencing, mapping and success criteria live here; the builder supplies the step invoker.                                                                     |

## Tests

`test/`: `files` (sandbox, files, notes, time), `native` (core native toolbox source), `egress`, `http`, `http-request`, `http-operation`, `composite` (real local `Bun.serve` servers).
`test/lib/project.ts` has `tmpWorkspace()` (use with `await using`) and `call(tools, name, args)`.
