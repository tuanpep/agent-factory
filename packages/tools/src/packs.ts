export * as Packs from "./packs"

import { Pack } from "@xone/agent/pack"
import { z } from "zod"

import { Files } from "./files"
import { Http } from "./http"
import { Notes } from "./notes"
import { Time } from "./time"

export interface Options extends Files.Options {
  /** Operator-managed internal destination approvals for `http_fetch`; agent options cannot widen them. */
  approvedInternalHosts?: () => readonly string[]
}

/** The standard tools as packs an agent can be given. Folders are the operator's, options are the agent's. */
export function standard(options: Options): Pack.Info[] {
  return [
    Pack.define({
      name: "files",
      description: "Read local inputs and save downloadable artifacts for the current run.",
      options: z.strictObject({}),
      tools: () => Files.tools(options),
    }),
    Pack.define({
      name: "notes",
      description: "Save and read notes in the workspace.",
      options: z.strictObject({}),
      tools: () => Notes.tools(options),
    }),
    Pack.define({
      name: "time",
      description: "The current date and time.",
      options: z.strictObject({}),
      tools: () => Time.tools(),
    }),
    Pack.define({
      name: "http",
      description: "Read public web pages and APIs with GET. `allowHosts` limits which hosts.",
      options: z.strictObject({ allowHosts: z.array(z.string().min(1)).optional() }),
      tools: (input) =>
        Http.tools({ ...input, approvedInternalHosts: options.approvedInternalHosts }),
    }),
  ]
}
