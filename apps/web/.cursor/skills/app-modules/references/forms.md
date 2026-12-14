# Forms (Zod 4 + Mantine)

[placement](placement.md) · [boundaries](boundaries.md) · [layout](layout.md#record-feature)

## Dependency

Mantine 9 ships `schemaResolver` (Standard Schema), so Zod 4 schemas plug in without an extra package. Example: [deployment-form.tsx](../../../modules/deployments/components/deployment-form.tsx).

```tsx
import { schemaResolver, useForm } from "@mantine/form";
import { z } from "zod/v4";

import { bugReportSchema } from "../lib/schema";
```

Schema lives in `modules/<feature>/lib/` (e.g. `schema.ts` or next to `state.ts`). Server action re-parses with the same schema; client resolver is optional UX only.

## Flow

Draft stays in `useForm` until portal or `actions.ts` confirms. Expected validation errors: return values from the action, not throws ([boundaries](boundaries.md)).
