# Testing

[placement](placement.md) · gates: [review](review.md)

## Where tests live

| Kind                          | Location                                                   |
| ----------------------------- | ---------------------------------------------------------- |
| Screen / component            | Colocated `*.test.tsx` next to the source under `modules/` |
| `lib/` modules (no component) | Colocated `*.test.ts` (e.g. `lib/i18n/config.test.ts`)     |
| Cross-cutting units           | Root `__tests__/*.test.ts`                                 |
| E2E                           | `e2e/*.spec.ts`                                            |
| RTL + Mantine + Query wrapper | `@/test-utils/render`                                      |

Colocated examples: `lib/i18n/config.test.ts`, `lib/theme/theme.test.ts`, `modules/deployments/lib/state.test.ts`, [deployment-list.test.tsx](../../../modules/deployments/components/deployment-list.test.tsx) (URL state via `searchParams`, portal seed via `deployments`).

`@/test-utils/render` wraps `NextIntlClientProvider` and Mantine providers, so components using `useTranslations` need no extra setup.

Vitest: `vitest.config.ts`, `vitest.setup.ts` (runs RTL `cleanup` after each test) — `e2e/` excluded. Playwright: port **3100** (override with `PORT`), `DX_LOCALE` in config.

## Conventions

Behavior over implementation; `getByRole` when possible. Mock at `apiFetch` when `modules/account/` exists. Cross-feature imports in tests: **fixtures only** — not production components from another record module.

`bun run check` runs format, eslint, stylelint, typecheck, and `vitest run`.
