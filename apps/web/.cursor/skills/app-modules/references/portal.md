# Portal (record session)

[placement](placement.md) · [data](data.md) · [slicing](slicing.md)

## Role

In-memory **record collections** for the signed-in session (demo or optimistic UI before API). Not a second server database. Not cross-tab sync unless you add it explicitly.

## Ownership

| Piece                             | Owner                                                      |
| --------------------------------- | ---------------------------------------------------------- |
| Provider, context, hooks          | `modules/portal/` only                                     |
| Record shape, `createX`, fixtures | `modules/<record>/lib/`                                    |
| Persist to API                    | `modules/<record>/actions.ts` ([data](data.md#write-door)) |

Portal imports **record `lib/` only** — never another feature’s `components/`.

## Surface

```text
modules/portal/
  provider.tsx          # PortalProvider — wrapped in AppProviders (app/providers.tsx)
  context.ts            # PortalValue type + PortalContext
  use-portal.ts         # usePortal() — client screens only
```

**`usePortal()`** returns `models` (read-only catalog), `deployments`, `addDeployment(input)` and `removeDeployment(id)`. New deployments start `creating` and flip to `succeeded` after `PROVISIONING_MS`.

- Collections are seeded from record fixtures; `PortalProvider` accepts `deployments` / `models` props for tests (`render(ui, { deployments })` in `@/test-utils/render`).
- Updates go through portal methods so one code path owns collection mutation.
- After API persist succeeds, sync portal from the server response — do not fork state in the screen.
- Add a record: put its type and pure `create*` in `modules/<record>/lib/`, then add the collection and methods to `PortalValue`.

## Rules

- One primary in-memory source per screen ([data](data.md)); portal is that source when present.
- Do not pass full record arrays as server props; pass ids and labels.
- Vitest: seed via fixtures + test-only portal wrapper if needed — no duplicate store in tests.
