<!-- Studio: the site for building agents. -->

- Read `../chat/AGENTS.md`: the Next.js notes and Clean UI principles apply here too.
- Foundation only for now: auth, shell, API client, i18n, shared components. Feature screens are not present;
  add them under `modules/<feature>/` with thin `app/` routes when rebuilding.
- Validate forms with the contracts schemas in `modules/*/lib`, not in components.
- The agent server requires a signed-in session. `/login` posts to `/api/auth/login`; the server sets the HttpOnly
  `xone_session` cookie, which the `/api` rewrite forwards. `AuthGate` wraps the workspace, calls `auth.me()` and
  redirects to `/login` on 401; `modules/lib/client.ts` notifies listeners when other calls answer 401 (login/me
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
