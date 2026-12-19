<!-- Studio: the site for building agents. -->

- Read `../chat/AGENTS.md`: the Next.js notes and Clean UI principles apply here too.
- All console features are implemented. Features are colocated with their routes: `app/(workspace)/<feature>/` holds
  thin `page.tsx` routes (metadata via `generateMetadata`) plus `_components/` (screens, panels, React hooks) and `_lib/`
  (pure logic, form drafts, URL parsers). Shared presentational UI lives in `app/_components/`, feature-agnostic helpers
  and the API client/request cache in `app/_lib/`, and workspace chrome (shell, nav, auth gate) in
  `app/(workspace)/_components/` and `app/_components/auth/`. A feature never imports another feature's `_components` or
  `_lib` (ESLint enforces it); move code to `app/_*` when a second feature needs it. Copy lives in `messages/en.json` and
  `messages/vi.json`; route titles in each route's metadata.
- Validate forms with the contracts schemas in the feature's `_lib/`, not in components.
- Shared editors and tables own their accessibility contract: `DataTable` requires a caption or `aria-label` and renders
  `scope="col"` headers inside a focusable labelled scroll region; `StickyActionBar` sits in flow at the bottom of
  editors; `FieldIssueSummary` is a `role="alert"` summary of field issues and `focusFirstInvalid` moves focus to the
  first invalid field (use unique `fieldAnchorId` prefixes or `anchorPrefix` when two forms share a field name);
  `StatusBadge` and `SaveStatus` always carry text, never colour alone. Standard Mantine inputs wire `description`/`error`
  to `aria-describedby` automatically; custom editors wire their error text explicitly.
- Feature screens and API coverage:

  | Route group          | Feature APIs used                                                              |
  | -------------------- | ------------------------------------------------------------------------------ |
  | `(overview)`         | `agent.specs`, `toolbox.list`, `registry.list`, `catalog.tools`, `review.queue` |
  | `agents`             | `agent.*`, `provider.list`, `registry.list`, `toolbox.list`                     |
  | `toolboxes`          | `toolbox.*`, `secret.list`                                                      |
  | `registry`           | `registry.*`, `settings.get`                                                    |
  | `catalog`            | `catalog.*`                                                                     |
  | `ceiling`            | `settings.ceiling`, `settings.setCeiling`, `registry.list`                      |
  | `providers`          | `provider.*`                                                                    |
  | `settings`           | `settings.get`, `settings.update`, `agent.specs`                                |
  | `reviews`            | `review.queue`, `toolbox.list`, `toolbox.approve`, `toolbox.reject`             |
  | `users`              | `user.list`, `user.create`, `user.update`, `user.resetPassword`                 |
  | `audit`              | `audit.toolboxCalls`, `toolbox.list`                                            |
  | `secrets`            | `secret.list`, `secret.put`, `secret.remove`                                    |
  | auth/shell (`app/`)  | `auth.me`, `auth.login`, `auth.logout`, `auth.password`                         |

  The full route table and shared UI conventions live in `README.md`.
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
