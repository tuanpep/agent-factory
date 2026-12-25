export * as OpenUI from "./openui"

import {
  createParser,
  generateSystemPrompt,
  type ElementNode,
  type LibrarySpec,
  type ParseResult,
} from "@openuidev/lang-core"
import { Presentation } from "@xone/contracts/presentation"

import spec from "./openui-chat.spec.json"

const library = spec as LibrarySpec
const parser = createParser(library.schema!, library.root)
const FENCE = /```(?:openui(?:-lang)?|openui)?\s*\n([\s\S]*?)```/i

/** System prompt that teaches Chat's OpenUI library. Inline mode keeps ordinary answers Markdown. */
export const PROMPT = generateSystemPrompt({
  library,
  promptOptions: {
    inlineMode: true,
    toolCalls: false,
    bindings: false,
    additionalRules: [
      "Ordinary answers stay Markdown.",
      "Use OpenUI Lang only for a generated input form or a snapshot dashboard whose values are already in the program.",
      "When you emit OpenUI Lang, fence it and put a short Markdown fallback outside the fence.",
      "Do not use Query, Mutation, $variables, or @OpenUrl.",
      "Declared run inputs stay on the schema form; OpenUI forms collect follow-up values in the conversation.",
    ],
    examples: [
      `Here is a short form.\n\n\`\`\`openui\nroot = Stack([title, form])\ntitle = Title("Book a visit")\nform = Form("visit", [nameField], [submitBtn])\nnameField = Input("name", "Name")\nsubmitBtn = Button("Submit", @ToAssistant("Book this visit"), "primary")\n\`\`\``,
      `\`\`\`openui\nroot = Stack([title, stats, table])\ntitle = Title("Launch readiness")\nstats = Card([ready], "Summary")\nready = Stat("Ready", "1")\ntable = Table(["Check", "Status"], [["Documentation", "Ready"]])\n\`\`\``,
    ],
  },
})

/** Finished OpenUI Lang as a stored presentation, or undefined to keep the model text. */
export function present(answer: string): { presentation: Presentation.Info; answer: string } | undefined {
  const extracted = extract(answer)
  if (!extracted) return
  if (extracted.document.length > Presentation.DOCUMENT_MAX) return
  const parsed = read(extracted.document)
  if (!parsed?.root) return
  const fallback = extracted.prose || markdown(parsed.root)
  if (!fallback.trim()) return
  const presentation = Presentation.Info.safeParse({ ...Presentation.CHAT, document: extracted.document })
  if (!presentation.success) return
  return { presentation: presentation.data, answer: fallback }
}

function extract(answer: string): { document: string; prose: string } | undefined {
  const trimmed = answer.trim()
  if (!trimmed) return
  const fence = FENCE.exec(trimmed)
  if (fence?.[1]) {
    const document = fence[1].trim()
    const prose = `${trimmed.slice(0, fence.index)}${trimmed.slice(fence.index + fence[0].length)}`.trim()
    return document ? { document, prose } : undefined
  }
  if (/^root\s*=/.test(trimmed)) return { document: trimmed, prose: "" }
}

function read(document: string): ParseResult | undefined {
  try {
    const result = parser.parse(document)
    return finished(result) ? result : undefined
  } catch {
    return
  }
}

function finished(result: ParseResult) {
  return (
    result.root !== null &&
    !result.root.partial &&
    !result.rootExpression &&
    !result.meta.incomplete &&
    result.meta.unresolved.length === 0 &&
    result.meta.orphaned.length === 0 &&
    result.meta.errors.every((error) => error.severity === "warning") &&
    Object.keys(result.stateDeclarations).length === 0 &&
    result.queryStatements.length === 0 &&
    result.mutationStatements.length === 0
  )
}

function markdown(node: ElementNode): string {
  if (node.typeName === "Title") return `### ${text(node.props.text)}`
  if (node.typeName === "Text") return text(node.props.text)
  if (node.typeName === "Stat") {
    const hint = text(node.props.hint)
    return `**${text(node.props.label)}:** ${text(node.props.value)}${hint ? ` (${hint})` : ""}`
  }
  if (node.typeName === "Table") return table(node.props.columns, node.props.rows)
  if (node.typeName === "Form") {
    const fields = nodes(node.props.fields).map((field) => `- ${text(field.props.label) || text(field.props.name)}`)
    return [`Form ${text(node.props.name)}`, ...fields].join("\n")
  }
  if (node.typeName === "Card") {
    const title = text(node.props.title)
    const body = nodes(node.props.children).map(markdown).filter(Boolean).join("\n\n")
    return [title ? `### ${title}` : "", body].filter(Boolean).join("\n\n")
  }
  if (node.typeName === "Stack") return nodes(node.props.children).map(markdown).filter(Boolean).join("\n\n")
  return ""
}

function table(columns: unknown, rows: unknown) {
  if (!Array.isArray(columns) || !Array.isArray(rows) || !columns.length) return ""
  const header = `| ${columns.map(text).join(" | ")} |`
  const rule = `| ${columns.map(() => "---").join(" | ")} |`
  const body = rows.filter(Array.isArray).map((row) => `| ${columns.map((_, index) => text(row[index])).join(" | ")} |`)
  return [header, rule, ...body].join("\n")
}

function nodes(value: unknown): ElementNode[] {
  return Array.isArray(value) ? value.filter(isNode) : []
}

function isNode(value: unknown): value is ElementNode {
  return !!value && typeof value === "object" && (value as ElementNode).type === "element"
}

function text(value: unknown) {
  return typeof value === "string" ? value : value == null ? "" : String(value)
}
