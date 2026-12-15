<!-- Studio: the site for building agents. -->

- Read `../chat/AGENTS.md`: the Next.js notes and Clean UI principles apply here too.
- Validate forms with the contracts schemas in `modules/*/lib`, not in components.
- The agent server has no authentication yet, so dev and start bind to 127.0.0.1 only.
- `proxy.ts` refuses `/api/*` calls whose `Host` is not in `XONE_ALLOWED_HOSTS` and cross-site writes (`Hosts.refusal`).
  Studio forwards the whole API; that check is its only guard.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
