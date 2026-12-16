# @xone/packs

Contributed tool packs: tools for one product or service, such as weather. An agent takes a pack by name
(`"tools": [{ "pack": "weather" }]`). General tools with no product in them belong in `@xone/tools`.

## Add a pack

1. Write `src/<name>.ts`:

   ```ts
   export * as RatesPack from "./rates"

   import { Pack } from "@xone/agent/pack"
   import { Tool } from "@xone/agent/tool"
   import { z } from "zod"

   export function create(): Pack.Info {
     return Pack.define({
       name: "rates",
       description: "Shown to the person who picks tools for an agent.",
       options: z.strictObject({}),
       tools: () => [
         Tool.define({
           name: "convert_currency",
           description: "Written for the model: what it does, when to use it, when not to.",
           readOnly: true,
           input: z.object({
             amount: z.number().describe("Amount to convert."),
             to: z.string().nullish().describe("Three-letter code, or null for VND."),
           }),
           execute: async ({ amount, to }) => `${amount} ${to ?? "VND"}`,
         }),
       ],
     })
   }
   ```

2. Add it to the list in `src/contributed.ts`. Nothing else needs wiring: the catalog, Studio and the permission policy
   pick it up by name.
3. Test it in `test/<name>.test.ts` against a real local `Bun.serve` server; `create` takes origins and the live
   operator approvals it needs (see `weather.ts`).
4. Run `bun typecheck` and `bun test` here.

No code needed? A service that already has an MCP server goes into the registry from Studio instead.

## Rules

- Imports `@xone/contracts`, `@xone/agent` and `@xone/tools`. Never `@xone/builder` or anything from `apps/`.
- `input` is the only schema. The model sees its shape and `.describe()` texts; limits (`min`, `max`, `regex`) are checked
  on the arguments but not shown, so put the ones the model needs in the description.
- An optional argument is `.nullish()`, not `.optional()`. An input strict mode cannot express throws when the tool is
  defined.
- Tool names are unique across all packs, and permission rules key on them: prefer `weather_forecast` to `forecast`, and
  do not rename a tool that has shipped.
- `readOnly: true` only if the tool never changes anything: such calls may run at the same time.
- Declare `resources` (hosts, file names) so the permission policy can match them.
- HTTP goes through `Http.tools({ allowHosts, approvedInternalHosts })` from `@xone/tools/http`, which uses the
  shared pinned transport and refuses internal addresses unless the live operator setting approves the host.
- `Tool.Error` for what the model can act on. Text from outside is data: say so in the description.
- Options must accept `{}`, because the catalog lists a pack's tools before anyone has set them.
- Do not read `process.env`. `create` takes what the pack needs, and the server passes it in.

## Modules

| Module           | Owns                                                                                    |
| ---------------- | --------------------------------------------------------------------------------------- |
| `contributed.ts` | `Contributed.all()`: the packs the server offers.                                       |
| `weather.ts`     | `WeatherPack.create(options?)`: `weather_forecast`, from Open-Meteo, with a card in Chat; tests point origins at a local server. |

A pack that outgrows one file gets a folder next to it, `src/<name>/`.
