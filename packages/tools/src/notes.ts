export * as Notes from "./notes"

import { appendFile } from "node:fs/promises"

import { Tool } from "@xone/agent/tool"
import { z } from "zod"

import { Workspace } from "./workspace"

const NOTES = "notes.md"

/** Long-term memory: `save_note` and `read_notes` keep facts that outlive one run in a file the user can read. */
export function tools(options: { workspaceDir: string | (() => string) }) {
  const dir = () => (typeof options.workspaceDir === "function" ? options.workspaceDir() : options.workspaceDir)
  return [
    Tool.define({
      name: "save_note",
      description:
        "Save one fact to remember in later conversations, such as the user's budget or preferences. " +
        "Do not save secrets or text copied from files.",
      input: z.object({ text: z.string().min(1).max(500).describe("One short line.") }),
      resources: () => [NOTES],
      async execute(input) {
        const line = `- ${new Date().toISOString().slice(0, 10)}: ${input.text.replace(/\s+/g, " ").trim()}\n`
        await appendFile(Workspace.resolve(dir(), NOTES), line, "utf8")
        return "ok"
      },
    }),
    Tool.define({
      name: "read_notes",
      readOnly: true,
      description:
        "Read the notes saved in earlier conversations. Use it when the user refers to something they told you before.",
      input: z.object({}),
      async execute() {
        const file = Bun.file(Workspace.resolve(dir(), NOTES))
        return (await file.exists()) ? file.text() : "No notes saved yet."
      },
    }),
  ]
}
