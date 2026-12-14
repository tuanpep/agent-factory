# @xone/assistant

The default product: one general `assistant` agent built from `@xone/tools`. It only hands `Host` its agents and tools.
Config loading and the generic wiring live in `@xone/agent`.

## Rules

- Depends on `@xone/agent` and `@xone/tools`. Never import from `apps/`.
- Do not read `process.env` here. Apps load config (`Config.load` from `@xone/agent/config`) and pass it in.
- New agents are `Agent.define` entries in `product`, or markdown files in `agents/` at the repo root.
- Product-specific tools belong here, not in `@xone/tools`.
