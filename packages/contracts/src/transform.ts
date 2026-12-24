export * as Transform from "./transform"

import { z } from "zod"

/**
 * The closed set of declarative changes an agent may make to what its run reads, sends and returns. There is no
 * executable hook: a transform is one of these types with data.
 */
export const Type = z.enum([
  /** Unicode NFKC: look-alike and compatibility characters become their plain form. */
  "normalize.unicode",
  /** Collapses runs of spaces and blank lines and trims the ends. */
  "normalize.whitespace",
  /** Rewrites the URLs in `fields` to their canonical form. */
  "normalize.url",
  /** Shortens the results of earlier steps in each model request. */
  "trim.tool_results",
  /** Shortens the model's earlier replies in each model request. */
  "trim.replies",
  /** Keeps only `fields` of a JSON result. */
  "project.pick",
  /** Removes `fields` from a JSON result. */
  "project.omit",
])
export type Type = z.infer<typeof Type>

export const Stage = z.enum(["input", "tool.input", "tool.output", "context", "output"])
export type Stage = z.infer<typeof Stage>

/** Where each type may run. */
export const STAGES: Record<Type, readonly Stage[]> = {
  "normalize.unicode": ["input", "tool.input"],
  "normalize.whitespace": ["input", "tool.input"],
  "normalize.url": ["tool.input"],
  "trim.tool_results": ["context"],
  "trim.replies": ["context"],
  "project.pick": ["tool.output", "output"],
  "project.omit": ["tool.output", "output"],
}

export const Info = z.strictObject({
  /** Unique within the agent; runs record it. */
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9_-]*$/, "Use lowercase letters, digits, - and _")
    .max(40),
  type: Type,
  stage: Stage,
  /** Position within the stage, lowest first. */
  order: z.number().int().min(0).max(1000),
  /** Longest result in characters. A trimmer keeps this much of each item it shortens. */
  maxChars: z.number().int().positive().max(1_000_000),
  /** `stop` blocks what was being transformed. `skip` marks it optional: the value before it is used. */
  onFailure: z.enum(["stop", "skip"]).default("stop"),
  /** Dot paths into the JSON value; lists apply to each item. */
  fields: z.array(z.string().min(1).max(200)).min(1).max(100).optional(),
  /** Tool names, at the `tool.input` and `tool.output` stages. Unset applies to every tool. */
  tools: z.array(z.string().min(1).max(200)).min(1).max(100).optional(),
})
export type Info = z.infer<typeof Info>

export const List = z.array(Info).max(20, "Use at most 20 transforms")

export const Outcome = z.enum(["applied", "unchanged", "skipped", "stopped"])
export type Outcome = z.infer<typeof Outcome>

/** Why a transform was skipped or stopped. Never content. */
export const Reason = z.enum(["invalid", "size", "schema", "policy"])
export type Reason = z.infer<typeof Reason>

/** The smallest useful trimmed item. */
const TRIM_MIN = 200

/** What makes a list of transforms unusable for an agent, at paths under `transforms`. */
export function issues(
  list: readonly Info[],
  agent: { outputSchema: boolean; tools: ReadonlySet<string> },
): { path: (string | number)[]; message: string }[] {
  return list.flatMap((entry, index) => {
    const found: { path: (string | number)[]; message: string }[] = []
    const fail = (field: string, message: string) => found.push({ path: ["transforms", index, field], message })
    const earlier = list.slice(0, index)
    if (earlier.some((other) => other.id === entry.id)) fail("id", `Two transforms are named '${entry.id}'`)
    if (earlier.some((other) => other.stage === entry.stage && other.order === entry.order))
      fail("order", `Another transform already has position ${entry.order} at stage '${entry.stage}'`)
    if (!STAGES[entry.type].includes(entry.stage))
      fail("stage", `'${entry.type}' cannot run at stage '${entry.stage}'; use ${STAGES[entry.type].join(" or ")}`)
    const projects = entry.type === "project.pick" || entry.type === "project.omit"
    const needsFields = projects || entry.type === "normalize.url"
    if (needsFields && !entry.fields) fail("fields", `'${entry.type}' needs the fields it applies to`)
    if (entry.fields && (entry.stage === "input" || entry.stage === "context"))
      fail("fields", `Stage '${entry.stage}' has text, not fields`)
    if (entry.stage === "context" && entry.maxChars < TRIM_MIN)
      fail("maxChars", `Keep at least ${TRIM_MIN} characters of a trimmed item`)
    if (entry.stage === "output" && projects && !agent.outputSchema)
      fail("stage", "Projecting the result needs an output schema")
    if (entry.tools && entry.stage !== "tool.input" && entry.stage !== "tool.output")
      fail("tools", `Stage '${entry.stage}' has no tools`)
    else
      for (const name of entry.tools ?? [])
        if (!agent.tools.has(name)) fail("tools", `The agent has no tool named '${name}'`)
    return found
  })
}
