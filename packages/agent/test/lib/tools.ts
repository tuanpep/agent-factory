import { z } from "zod"

import { Agent } from "../../src/agent"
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

/** An agent as tests write it: tools by name, `"*"` for all of them. */
export type Template = Omit<Agent.Input, "tools"> & { tools: string[] | "*" }

/** Defines each agent with the tools it names from `list`. */
export function equip(templates: Template[], list: Tool.Info[]): Agent.Info[] {
  return templates.map((template) =>
    Agent.define({
      ...template,
      tools: template.tools === "*" ? list : list.filter((tool) => template.tools.includes(tool.name)),
    }),
  )
}
