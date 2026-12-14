import { z } from "zod"

import { Tool } from "../../src/tool"

/** Two small tools for engine tests: one that reads, one that writes into a Map. */
export function testTools() {
  const files = new Map<string, string>([["expenses.csv", "date,item,amount,currency"]])
  const list = [
    Tool.define({
      name: "list_files",
      description: "List files.",
      parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
      input: z.object({}),
      execute: async () => [...files.keys()].join("\n"),
    }),
    Tool.define({
      name: "write_file",
      description: "Write a file.",
      parameters: {
        type: "object",
        properties: { filename: { type: "string" }, content: { type: "string" } },
        required: ["filename", "content"],
        additionalProperties: false,
      },
      input: z.object({ filename: z.string(), content: z.string() }),
      resources: (input) => [input.filename],
      async execute(input) {
        files.set(input.filename, input.content)
        return "ok"
      },
    }),
  ]
  return { tools: Tool.registry(list), list, files }
}
