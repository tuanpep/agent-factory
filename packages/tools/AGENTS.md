# @xone/tools

Standard tools any agent can use: workspace files, notes, time, HTTP fetch. Each module exports `tools(options)`
returning `Tool.Info[]`; the caller composes them with its own tools.

## Rules

- Imports `@xone/agent` (for `Tool`) only. Never import a product or anything from `apps/`.
- Tool names, descriptions and parameters are part of the model's prompt. Changing one means re-recording the eval
  cassettes of any product that has them.
- Every model-supplied path goes through `Workspace.resolve`. A new file tool must call it before touching the disk.
- Tools declare `resources` (file names, hosts) so the permission policy can match them.
- Errors the model can act on are `Tool.Error`. Outside text (files, web pages) is data: say so in the description.
- Outbound HTTP goes through `Egress.check` (refuses loopback, private and link-local addresses unless the host is in `allowHosts`). Check every redirect hop.
- Do not read `process.env`. The caller passes folders, hosts and limits in.
- Parameters are strict-mode JSON Schema: every property required, optional ones nullable.

## Modules

| Module         | Owns                                                                                                                                                                                                                            |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workspace.ts` | `Workspace.resolve` (sandbox: no `..`, no absolute paths) and `Workspace.list`.                                                                                                                                                 |
| `files.ts`     | `Files.tools({ workspaceDir })`: `list_files`, `read_file`, `write_file`.                                                                                                                                                       |
| `notes.ts`     | `Notes.tools({ workspaceDir })`: `save_note`, `read_notes` (`notes.md` in the workspace).                                                                                                                                       |
| `time.ts`      | `Time.tools()`: `get_current_time`.                                                                                                                                                                                             |
| `egress.ts`    | `Egress.check(url, allowHosts?)`: refuses internal addresses (DNS-resolved), `Egress.blocked(ip)`, `Egress.matches(pattern, host)`.                                                                                             |
| `http.ts`      | `Http.tools({ allowHosts?, maxBytes?, fetch? })`: `http_fetch`, GET only, host allowlist, `Egress` guard on every hop, capped response.                                                                                         |
| `memory.ts`    | `Memory.Store` port (`add`, `search`, `list`, `remove`) with `Memory.memory()` and `Memory.file(path)` (JSON lines). `Memory.tools(store)`: `remember` (resource `memory`), `recall` (read-only). Term matching, no embeddings. |
| `schema.ts`    | `Schema.none`, the parameters of a tool without arguments.                                                                                                                                                                      |

Code mode (`run_code`, a program that calls tools) is not here: it lives in `@xone/agent/tool/code`
(`CodeMode.create({ tools, expose })`). Inner calls skip the permission gate, so it exposes read-only tools by default.

## Tests

`test/`: `files` (sandbox, files, notes, time), `memory` (both adapters, ranking, tools), `http` (real `Bun.serve` on port 0). `test/lib/project.ts` has
`tmpWorkspace()` (use with `await using`) and `call(tools, name, args)`.
