<!-- Landing: the public page. -->

- Read `../chat/AGENTS.md`: the Next.js notes apply here too.
- Sees only `@xone/ui`. No session, no API calls, no secrets.
- Claims on the page must describe features that exist. Do not add customers, testimonials or numbers we cannot show.
- The pitch is "agent factory platform". No product screens or mock-ups of them.
- Every string is in both message catalogs.
- Plain CSS and native elements; the page must work without JavaScript. The hero is one centred pixel-art duck.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
