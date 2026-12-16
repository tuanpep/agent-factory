export * as Parameters from "./parameters"

import { z } from "zod"

type Node = Record<string, unknown>

/**
 * The strict-mode JSON Schema the model sees, made from a tool's `input`. It carries the shape and the descriptions
 * only: limits such as a length or a pattern are not accepted by every provider, so they stay in `input`, which still
 * checks them, and belong in the description when the model should know them.
 *
 * Throws when the tool is defined, naming the field, if strict mode cannot express the input.
 */
export function strict(tool: string, input: z.ZodType): Node {
  const fail = (path: string, message: string): never => {
    throw new Error(`Tool '${tool}', ${path || "input"}: ${message}`)
  }

  const convert = (node: Node, path: string): Node => {
    const description = typeof node.description === "string" ? { description: node.description } : {}
    if (Array.isArray(node.anyOf)) {
      const options = node.anyOf.map((option: Node) => convert(option, path))
      const [only, ...others] = options.filter((option) => option.type !== "null")
      // `string or null` is written as one type, the short form models see most. An enum would have to list null too.
      const short = only && !others.length && typeof only.type === "string" && !only.enum && !("const" in only)
      return short ? { ...only, type: [only.type, "null"], ...description } : { anyOf: options, ...description }
    }
    if (node.type === "object") {
      if (!node.properties || (node.additionalProperties && typeof node.additionalProperties === "object"))
        return fail(path, "strict mode has no free-form keys. Use an array of { key, value } objects.")
      const required = Array.isArray(node.required) ? node.required : []
      const properties = Object.entries(node.properties as Record<string, Node>).map(([key, value]) => {
        const at = path ? `${path}.${key}` : key
        const property = convert(value, at)
        if (!required.includes(key) && !acceptsNull(property))
          return fail(at, "the model must send every property, so an optional one has to accept null. Use .nullish().")
        return [key, property] as const
      })
      return {
        type: "object",
        properties: Object.fromEntries(properties),
        required: properties.map(([key]) => key),
        additionalProperties: false,
        ...description,
      }
    }
    if (node.type === "array" && node.items && !node.prefixItems)
      return { type: "array", items: convert(node.items as Node, `${path}[]`), ...description }
    if ((typeof node.type === "string" && node.type !== "array") || Array.isArray(node.type))
      return {
        type: node.type,
        ...(node.enum ? { enum: node.enum } : {}),
        ...("const" in node ? { const: node.const } : {}),
        ...description,
      }
    return fail(path, "strict mode cannot express this type. Use objects, arrays, unions, enums and plain values.")
  }

  // A type JSON has no word for becomes `{}`, which `convert` refuses with the field's name.
  const root = convert(z.toJSONSchema(input, { io: "input", unrepresentable: "any" }) as Node, "")
  return root.type === "object" ? root : fail("", "the arguments must be one object, not a union or a plain value.")
}

function acceptsNull(node: Node): boolean {
  if (Array.isArray(node.anyOf)) return node.anyOf.some(acceptsNull)
  return node.type === "null" || (Array.isArray(node.type) && node.type.includes("null"))
}
