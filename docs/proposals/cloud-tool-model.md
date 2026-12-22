# Decision: cloud tool model and default agent tools

Status: decision note (2026-12-17), checked against the working tree that removed code-defined tool packs. It records
what Xone keeps from a study of the OpenCode harness and what it rejects. The topology and tool list below are the
decision-time snapshot; use the [toolbox schema](../../packages/contracts/src/toolbox.ts) for current sources and tool names.
The code cleanup beside the original decision removed the orphaned weather card left by the removed packs.

## Decision

- Xone has no in-process plugin or npm package loader. Tools are data: core native tools selected by a `native` toolbox
  source, restricted HTTP operations by an `api` toolbox source, and registry MCP servers referenced by an agent.
- The Studio catalog of published toolbox versions and registry MCP servers is the only "marketplace". An agent pins
  the toolbox version and optional tool names it uses; nothing installs or updates at runtime, and an operator
  publishes or rolls back a version explicitly.
- New agents start with `tools: []`. The seven core native tools (`list_files`, `read_file`, `write_file`,
  `save_note`, `read_notes`, `get_current_time`, `http_fetch`) stay opt-in through a published native toolbox; no tool
  is attached by default and no new native tool is added for a product integration.
- Coding-harness tools and Code Mode are out of scope: there is no host shell, editor, worktree or arbitrary script
  execution in the cloud server.

## Why not the OpenCode plugin model

OpenCode is a local coding and CLI harness. It loads executable plugins (npm or Git specs, local directories, or
SDK/instance contributions) into the server process, installs missing packages at startup, follows `@latest` or a
range every 24 hours, exposes host file and shell tools, and collapses most tools behind one `execute` Code Mode tool
by default. Its plugin permissions default to allow-all, and it has no plugin marketplace store: "install" is
`npm install` plus a config entry.

None of those assumptions fit a multi-tenant web-serve product. Arbitrary code in the server process would end the
trust boundary, auto-update would drift a run from its reviewed behavior, and host shell or file tools have no meaning
inside a container. Xone already replaces them with data-only toolboxes, pinned versions, review and rollback,
operator-only internal egress, host-bound secret references and a permission ceiling.

| OpenCode                                           | Xone                                                                          |
| -------------------------------------------------- | ----------------------------------------------------------------------------- |
| Built-in tool plugins registered by the `pre` list | `packages/tools` core modules behind a `native` toolbox source                |
| npm, Git and local plugin packages                 | No equivalent: Studio `api` toolboxes and registry MCP servers                |
| `opencode plugin add/list/update/remove`           | Studio toolbox draft, test, publish and rollback; registry items via API      |
| Config files and `.opencode/plugins` discovery     | PostgreSQL stores managed through the API                                     |
| Allow-all default tool permissions                 | Platform settings ceiling; an agent can only tighten                          |
| Code Mode `execute` tool                           | `ToolboxRef.discover` and `tool_search` when an agent has many deferred tools |

## Default agent tools

`AgentSpec.Info.tools` defaults to `[]`, and that stays the rule. Every tool comes from a published toolbox version or
a registry MCP server selected on the agent. The core native tools are capabilities a toolbox source can offer, not
defaults: `write_file` still needs platform `artifactWrites`, `http_fetch` respects `allowHosts` and internal
destination approvals, and the rest touch only the sandboxed workspace.

When an agent has many toolbox or MCP tools, use `discover: true` on those toolbox refs (one `tool_search` tool and
matched definitions activated on demand) rather than a second execution mode. A product or service capability belongs
in an API toolbox source or an external MCP server; the native list changes only for a cross-product core capability
such as time or workspace files.

## Cleanup

The working tree already removed code-defined tool packs (`packages/packs`, `type: "pack"` refs and the packs catalog
route). This decision also removes the orphaned weather card those packs produced (`contracts/weather.ts`, the
`openui-weather` Chat component, its run-answer dispatch and e2e spec, and its Chat messages): no remaining tool can
return a `Weather` presentation, while the generic `Presentation` envelope and the `/openui-preview` demo stay for a
future trusted tool. Live proposal text that still named native packs was updated in `studio-tools.md`,
`phase5-custom-code-decision.md`, `studio-forms-ux.md` and the flight-booking use case.
Superseded design records that still described packs (`agent-builder.md`, `agent-builder-storage.md`,
`artifact-output.md`) were deleted.

## Revisit only if

A concrete product use case needs custom code and an isolated external provider is approved under
`phase5-custom-code-decision.md`, or a real gap appears across `api` sources, native core tools and MCP servers that a
new core tool can close without host access.
