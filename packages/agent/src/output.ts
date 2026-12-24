export * as Output from "./output"

import { z } from "zod"

import type { Model } from "./model"

/** The built-in tool a run with `io.output.schema` offers; its arguments are the schema itself. */
export const SUBMIT_RESULT = "submit_result"

export interface Checker {
  /** Validates one submitted result, returning the parsed value or a message the model can act on. */
  parse(value: unknown): { ok: true; value: unknown } | { ok: false; error: string }
}

/** Compiles a JSON Schema into a checker, or explains why it cannot be used as a result contract. */
export function compile(schema: unknown): Checker | { error: string } {
  if (!schema || typeof schema !== "object" || Array.isArray(schema))
    return { error: "Output schema must be a JSON Schema object." }
  if ((schema as Record<string, unknown>).type !== "object")
    return { error: "Output schema must describe an object at its root." }
  try {
    const validator = z.fromJSONSchema(schema as Parameters<typeof z.fromJSONSchema>[0])
    const declared = propertyNames(schema)
    return {
      parse(value) {
        const parsed = validator.safeParse(value)
        if (parsed.success) return { ok: true, value: parsed.data }
        // Built from the schema only: the message is recorded, and a submitted key or value may be sensitive.
        const error = parsed.error.issues
          .map((issue) => {
            const path = issue.path.map((part) =>
              typeof part === "number" || declared.has(String(part)) ? String(part) : "<key>",
            )
            return `${path.join(".") || "result"}: ${issue.code === "unrecognized_keys" ? "unexpected property" : issue.message}`
          })
          .join("; ")
        return { ok: false, error }
      },
    }
  } catch (cause) {
    return { error: `Output schema cannot be compiled: ${cause instanceof Error ? cause.message : String(cause)}` }
  }
}

/** Every property name the schema declares, at any depth. */
function propertyNames(schema: unknown): Set<string> {
  if (!schema || typeof schema !== "object") return new Set()
  const own = (schema as { properties?: unknown }).properties
  return new Set([
    ...(own && typeof own === "object" ? Object.keys(own) : []),
    ...Object.values(schema).flatMap((child) => [...propertyNames(child)]),
  ])
}

/** The model-facing definition of `submit_result`, whose parameters are the declared result schema. */
export function definition(schema: Record<string, unknown>): Model.ToolDefinition {
  return {
    name: SUBMIT_RESULT,
    description:
      "Submit the final structured result for this run as a JSON object matching the schema. " +
      "A valid call ends the run and records the result; an invalid one returns validation errors.",
    parameters: schema,
    strict: false,
  }
}

/** Human-readable validation error for a submitted result. */
export function invalid(error: string) {
  return `Invalid arguments for '${SUBMIT_RESULT}': ${error}.`
}
