export * as Time from "./time"

import { Tool } from "@xone/agent/tool"
import { z } from "zod"

import { Schema } from "./schema"

/** `get_current_time`. */
export function tools() {
  return [
    Tool.define({
      name: "get_current_time",
      readOnly: true,
      description: "Get the current local date and time. Use it to resolve words like 'today' or 'this month'.",
      parameters: Schema.none,
      input: z.object({}),
      async execute() {
        const now = new Date()
        return JSON.stringify({
          iso: now.toISOString(),
          local: now.toLocaleString("en-US", { dateStyle: "full", timeStyle: "long" }),
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        })
      },
    }),
  ]
}
