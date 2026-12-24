<!-- Studio: the site for building agents. -->

- Read `../chat/AGENTS.md`: the Next.js notes and Clean UI principles apply here too.
- Features are colocated with their routes: `app/(workspace)/<feature>/` holds `page.tsx` routes plus `_components/`
  (screens, panels, React hooks) and `_lib/` (pure logic, form drafts, URL parsers). Pages stay thin. Shared code lives in
  `app/_components/` and `app/_lib/`; workspace chrome (shell, nav, command palette) in `app/(workspace)/_components/`. A feature never
  imports another feature's `_components` or `_lib` (ESLint enforces it); move code to `app/_*` when a second feature
  needs it.
- Validate forms with the contracts schemas in the feature's `_lib/`, not in components.
- The agent server requires a signed-in session. `/login` posts to `/api/auth/login`; the server sets the HttpOnly
  `xone_session` cookie, which the `/api` rewrite forwards. `AuthGate` wraps the workspace, calls `auth.me()` and
  redirects to `/login` on 401; `app/_lib/client.ts` notifies listeners when other calls answer 401 (login/me
  excluded). Never store or expose secret values: `/secrets` is write-only metadata (`client.secret.*`).
- Roles are enforced by the server. `AdminOnly` and hidden nav are UX only, not the security boundary.
- Component tests render in jsdom through `test/render.tsx` (merged `@xone/ui` + Studio messages, `BaseProviders`).
  `node` must be on PATH for jsdom; it does not start under Bun (see `packages/ui/AGENTS.md`).
- `proxy.ts` refuses `/api/*` calls whose `Host` is not in `XONE_ALLOWED_HOSTS` and cross-site writes (`Hosts.refusal`).
  Studio forwards the whole API; server middleware enforces the route policy, session and cookie Origin/CSRF checks, so
  keep this proxy as defense in depth and never treat it as the auth boundary.

## FE DevKit (Studio only)

- Hub: `@fe-kit`. Next.js placement: `@fe-next`. Binding: `.cursor/skills/project-binding.md` (this app).
- Scoped Cursor rule: repo `.cursor/rules/fe-devkit-studio.mdc` (`apps/studio/**` only). Do not use this kit for chat or packages.
- Plugin source: [tuanpep/fe-devkit](https://github.com/tuanpep/fe-devkit). Enable **fe-devkit** in Cursor Plugins if it is not already on.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
