export * as Tool from "./tool"

import type { z } from "zod"

import type { Model } from "./model"

/** What the engine passes to every call. Product state (folders, clients) is closed over when the tool is made. */
export interface Context {
  runID: string
  callID: string
  signal?: AbortSignal
  /** Name of the agent running the call. Set by the loop. */
  agent?: string
  /** The loop step the call belongs to. Set by the loop. */
  step?: number
  /** Reports what a long call is doing. Shown live and never stored. Does nothing when nobody is listening. */
  progress?: (message: string) => void
}

export interface Info<Input = unknown> {
  name: string
  /** Written for a new teammate: what it does, when to use it, when not to. */
  description: string
  /** Strict-mode JSON Schema: every property required, optional ones nullable. */
  parameters: Record<string, unknown>
  /** Parses the model's arguments. Failures go back to the model as errors. */
  input: z.ZodType<Input>
  /** What a call touches, such as the file names it writes. The permission policy matches these. */
  resources?: (input: Input) => string[]
  execute: (input: Input, context: Context) => Promise<string>
  /** Never changes anything, so calls to it in one reply may run at the same time. */
  readOnly?: boolean
  /** The call fails with a timeout error if it has not settled by then. */
  timeoutMs?: number
  /** Strict-mode schema (the default). MCP tools set false: their schemas are not strict-compatible. */
  strict?: boolean
}

/** An error whose message the model can act on. Any other throw is reported as unexpected. */
export class Error extends globalThis.Error {
  override name = "ToolError"
}

/** Keeps the tool's input type while it is checked, then erases it for the registry. */
export function define<Input>(info: Info<Input>) {
  return info as Info
}

export type Prepared = { tool: Info; input: unknown; resources: string[] }
export type Outcome = { output: string; isError: boolean }

/** The tools an agent may call: their definitions for the model, and parse-then-run for the loop. */
export interface Registry {
  names(): string[]
  select(names: string[] | "*"): Registry
  definitions(): Model.ToolDefinition[]
  /** Finds the tool and parses the arguments, so permission is checked before anything runs. */
  prepare(name: string, raw: string): Prepared | { error: string }
  /** Never throws: every failure becomes text the model reads. */
  execute(prepared: Prepared, context: Context): Promise<Outcome>
}

export function registry(tools: Info[]): Registry {
  const byName = new Map(tools.map((tool) => [tool.name, tool]))
  if (byName.size !== tools.length) throw new globalThis.Error("Duplicate tool names")

  return {
    names: () => [...byName.keys()],

    /** A registry holding only the named tools, for one agent. Unknown names throw: a definition is wrong. */
    select(names) {
      if (names === "*") return registry(tools)
      const missing = names.filter((name) => !byName.has(name))
      if (missing.length) throw new globalThis.Error(`Unknown tools: ${missing.join(", ")}`)
      return registry(names.map((name) => byName.get(name)!))
    },

    definitions: (): Model.ToolDefinition[] =>
      tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
        strict: tool.strict ?? true,
      })),

    /** Finds the tool and parses the arguments, so permission is checked before anything runs. */
    prepare(name: string, raw: string): Prepared | { error: string } {
      const tool = byName.get(name)
      if (!tool) return { error: `Unknown tool '${name}'. Available tools: ${[...byName.keys()].join(", ")}.` }
      const json = parseJson(raw)
      if (json === undefined) return { error: `Arguments for '${name}' are not valid JSON.` }
      const parsed = tool.input.safeParse(json)
      if (!parsed.success) {
        const details = parsed.error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`)
        return { error: `Invalid arguments for '${name}': ${details.join("; ")}.` }
      }
      return { tool, input: parsed.data, resources: tool.resources?.(parsed.data) ?? [] }
    },

    /** Never throws: every failure becomes text the model reads. */
    async execute(prepared: Prepared, context: Context): Promise<Outcome> {
      const { tool } = prepared
      const timer = timeoutAfter(tool)
      const signal = timer
        ? AbortSignal.any([...(context.signal ? [context.signal] : []), timer.signal])
        : context.signal
      const run = tool.execute(prepared.input, { ...context, signal }).then(
        (output): Outcome => ({ output, isError: false }),
        (cause: unknown): Outcome => {
          if (cause instanceof Error) return failure(cause.message)
          console.error(`[tool:${tool.name}]`, cause)
          return failure(`Tool '${tool.name}' failed unexpectedly. Try again or tell the user.`)
        },
      )
      return Promise.race([run, ...(timer ? [timer.expired] : [])]).finally(() => timer?.clear())
    },
  }
}

/** Keeps the head and the tail of a long output, which is where tools put the command and the verdict. */
export function truncate(output: string, maxChars: number): string {
  if (output.length <= maxChars) return output
  const head = Math.ceil(maxChars / 2)
  const omitted = output.length - maxChars
  return `${output.slice(0, head)}\n… [${omitted} characters omitted] …\n${output.slice(output.length - (maxChars - head))}`
}

export function failure(message: string): Outcome {
  return { output: `Error: ${message}`, isError: true }
}

function parseJson(raw: string): unknown {
  if (!raw.trim()) return {}
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

function timeoutAfter(tool: Info) {
  if (!tool.timeoutMs) return undefined
  const controller = new AbortController()
  let handle: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<Outcome>((resolve) => {
    handle = setTimeout(() => {
      controller.abort()
      resolve(failure(`Tool '${tool.name}' timed out after ${tool.timeoutMs} ms.`))
    }, tool.timeoutMs)
  })
  return { signal: controller.signal, expired, clear: () => clearTimeout(handle) }
}
