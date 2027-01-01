export * as Tool from "./tool"

import type { McpApp } from "@xone/contracts/mcp-app"
import type { z } from "zod"

import type { Event } from "@xone/contracts/event"
import type { Knowledge } from "@xone/contracts/knowledge"
import type { Memory } from "@xone/contracts/memory"
import type { Permission as PermissionContract } from "@xone/contracts/permission"
import { Presentation } from "@xone/contracts/presentation"
import type { Toolbox } from "@xone/contracts/toolbox"

import type { Connection } from "./connection"
import type { Model } from "./model"
import { Parameters } from "./tool/parameters"

/**
 * What repeating a call means: `read` changes nothing and may run beside other reads; `idempotent` changes things
 * but running it again has the same effect; `unsafe` may already have had its side effect after a crash.
 */
export type Effect = "read" | "idempotent" | "unsafe"

/** Whether a tool reads from inside the run or takes in untrusted content from outside it. */
export type Trust = Toolbox.Trust

/** What the engine passes to every call. Product state (folders, clients) is closed over when the tool is made. */
export interface Context {
  runID: string
  callID: string
  /** Stable across retries and resumes: `runID:callID`. The registry fills it when a direct caller omits it. */
  idempotencyKey?: string
  /** Model reply number; a provider can reuse a call ID in a later reply. */
  step: number
  /** The run cuts longer output than this; a tool that pages keeps each page within it. */
  maxOutputChars?: number
  /** Signed-in user who started the run, when there is one. */
  userID?: string
  /** ID of the agent running the call. */
  agentID?: string
  /** Effective long-term memory settings for this run. */
  memory?: Memory.Settings
  /**
   * True once this run has read untrusted outside content (toolbox/MCP output, web fetch or an uploaded file).
   * Memory writes after that point are stored as pending for a person to review.
   */
  tainted?: boolean
  /** Knowledge base IDs the running agent's knowledge tools may search, when it has any. */
  knowledgeBases?: readonly string[]
  /** Stores an event on this run and resolves once it is recorded. */
  publish?: (input: Event.Input) => unknown
  signal?: AbortSignal
  /**
   * Pauses the call until the run's user connects a missing auth scheme. Present when the engine has a connection
   * gate; the signal is the call's own, so a tool timeout also ends the wait.
   */
  connection?: (need: Connection.Need, signal?: AbortSignal) => Promise<Connection.Decision>
  /** The accepted review or outside reply this call waited for, when the tool declares `wait`. */
  reply?: { action: string; data?: unknown; by?: string }
}

/** A review or an outside reply a call needs before it is sent. The run waits for it, also across restarts. */
export interface WaitSpec {
  kind: "review" | "external"
  /** What the person or system is asked. */
  prompt: string
  /** Set when the answerer must hold this role, whoever started the run. */
  role?: "admin"
  /** Permitted actions. `reject` refuses the call. Defaults to `approve`/`reject` or `reply`/`reject`. */
  actions?: string[]
  /** JSON Schema of the reply's `data`. */
  schema?: Record<string, unknown>
}

export interface Info<Input = unknown> {
  name: string
  /** Written for a new teammate: what it does, when to use it, when not to. */
  description: string
  /** JSON Schema of the arguments, as the model sees it. */
  parameters: Record<string, unknown>
  /** Parses the model's arguments. Failures go back to the model as errors. */
  input: z.ZodType<Input>
  /** Applies run-specific input before computing permission resources and executing the tool. */
  prepareInput?: (input: Input, context: PrepareContext) => PreparedInput<Input>
  /** The connections a call of this run would use, by reference. Reads records only: nothing is decrypted or sent. */
  connections?: (run: { runID: string; userID?: string }) => Promise<Target[]>
  /** Declares that a call waits for a review or an outside reply once it is allowed and before it is sent. */
  wait?: (input: Input) => WaitSpec | undefined
  /** What a call touches, such as the file names it writes. The permission policy matches these. */
  resources?: (input: Input) => string[]
  execute: (input: Input, context: Context) => Promise<Result>
  /**
   * Asks the service whether the write sent with this idempotency key exists. Answers only with positive evidence:
   * undefined says nothing either way.
   */
  lookup?: (key: string, options: { runID: string; signal?: AbortSignal }) => Promise<Evidence | undefined>
  /** Drives parallel scheduling, retry safety and whether a resumed call needs permission. */
  effect: Effect
  /**
   * Trust label for the tool's output: `untrusted` output taints the run and reaches the model spotlighted as data.
   * Code-defined tools default to `trusted`; tools built from data-driven sources mark themselves `untrusted`.
   */
  trust: Trust
  /**
   * @deprecated Use `effect: "read"`. Kept while older tool definitions migrate; `Tool.define` derives it from
   * `effect`, and `Tool.effectOf` still understands a `readOnly` set on a copied tool.
   */
  readOnly?: boolean
  /** The call fails with a timeout error if it has not settled by then. */
  timeoutMs?: number
  /** Strict-mode schema (the default). MCP tools set false: their schemas are not strict-compatible. */
  strict?: boolean
  /** Source identity carried from compilation through catalog, audit and recovery. */
  pin?: Toolbox.ToolPin
  /** Explicit risk metadata for data-defined toolbox operations. */
  risk?: Toolbox.Risk
  /** Tool metadata for discovery and catalog filtering; not part of the model-facing definition or hash. */
  category?: string
  /**
   * `false` when its results are never stored for `read_result`, because access to what it returns is checked on
   * every call: a revoked source stays revoked.
   */
  keepResult?: false
  /** MCP output schema, part of the discovered definition hash when present. */
  outputSchema?: Record<string, unknown>
  /** MCP tool annotations, normalized and part of the discovered definition hash when present. */
  annotations?: Record<string, unknown>
  /** Original remote MCP tool name, for provenance and review records. */
  remoteName?: string
  /** MCP tools only: a copy that calls the given remote tool name while keeping this tool's adapted name. */
  rebindRemote?: (remoteName: string) => Info
  /**
   * MCP Apps facts of the tool. A tool whose visibility lacks `model` is never offered to a model. `hash` names the
   * reviewed interface a finished call may be shown with. Not part of the definition or its hash.
   */
  ui?: Ui
}

export type Ui = {
  visibility: McpApp.Visibility[]
  resourceUri?: string
  csp?: McpApp.Declared
  hash?: string
}

/** What a service identifies a created thing by. */
export type Evidence = { reference: string; url?: string }

/** A connection a call would use, and whether it can be used now. */
export type Target = PermissionContract.ConnectionRef & {
  state: "connected" | "missing" | "disabled" | "unauthorized" | "outdated"
  /** Set when the run's user can put this right by connecting their own account: the run then waits for them. */
  connect?: Pick<Connection.Need, "toolbox">
}

/**
 * An error whose message the model can act on. Any other throw is reported as unexpected. It says the call did not
 * take effect, unless `unknown` is set: the request may have reached its service.
 */
export class Error extends globalThis.Error {
  override name = "ToolError"
  unknown?: boolean
  constructor(message?: string, options: { unknown?: boolean } = {}) {
    super(message)
    if (options.unknown) this.unknown = true
  }
}

/** `parameters` come from `input`. Only a tool whose schema is somebody else's (MCP) passes its own, and is not strict. */
export type Definition<Input> = Omit<Info<Input>, "parameters" | "strict" | "effect" | "trust"> & {
  effect?: Effect
  trust?: Trust
} & ({ parameters?: undefined; strict?: undefined } | { parameters: Record<string, unknown>; strict: false })

/** Keeps the tool's input type while it is checked, then erases it for the registry. */
export function define<Input>(definition: Definition<Input>): Info {
  const parameters = definition.parameters ?? Parameters.strict(definition.name, definition.input)
  const effect = definition.effect ?? (definition.readOnly === true ? "read" : "unsafe")
  const trust = definition.trust ?? "trusted"
  return { ...definition, effect, trust, readOnly: effect === "read", parameters } as Info
}

/** The tool's effect, including `readOnly` on tools copied after `define` before effects existed. */
export function effectOf(tool: Pick<Info, "effect" | "readOnly">): Effect {
  if (tool.readOnly === true) return "read"
  return tool.effect ?? "unsafe"
}

export type PrepareContext = {
  runID: string
  /** Position of the call in the assistant reply, qualified by the reply's step number. */
  index: string
  filenameTemplate: string
}
type PreparedInput<Input> = { input: Input; outputFile?: { name: string; filename: string } }
export type Prepared = {
  tool: Info
  resources: string[]
} & PreparedInput<unknown>
/** Only local tools can attach a visual answer, always with nonempty, copyable fallback text. */
export type Visual = { presentation: Presentation.Info; fallback: string }
export type Result =
  | string
  | ({
      output: string
      citations?: Knowledge.Citation[]
      /** An MCP result's structured content, for an app to show. The same facts are in `output`. */
      structured?: unknown
    } & (Visual | { presentation?: undefined }))
export type Outcome = {
  output: string
  isError: boolean
  visual?: Visual
  citations?: Knowledge.Citation[]
  structured?: unknown
  /** Set on a failure that leaves open whether the call took effect. */
  unknown?: true
}

/** The tools an agent may call: their definitions for the model, and parse-then-run for the loop. */
export interface Registry {
  names(): string[]
  definitions(): Model.ToolDefinition[]
  /** Adds tools whose names are not already present, for the next model step. */
  add(tools: Info[]): void
  /** Makes deferred tools callable again, for a conversation that loaded them earlier. */
  load?(names: string[]): void
  /** The deferred tools a call loaded, once. */
  takeLoaded?(callID: string): string[] | undefined
  /** The tool definition by name, without parsing arguments, for audit metadata on parse failure or cancellation. */
  lookup(name: string): Info | undefined
  /** Finds the tool and parses the arguments, so permission is checked before anything runs. */
  prepare(name: string, raw: string, context?: PrepareContext): Prepared | { error: string }
  /** Never throws: every failure becomes text the model reads. */
  execute(prepared: Prepared, context: Context): Promise<Outcome>
}

export function registry(tools: Info[]): Registry {
  const ordered: Info[] = []
  const byName = new Map<string, Info>()
  const append = (list: Info[]) => {
    for (const tool of list) {
      if (byName.has(tool.name)) continue
      byName.set(tool.name, tool)
      ordered.push(tool)
    }
  }
  append(tools)
  if (byName.size !== tools.length) throw new globalThis.Error("Duplicate tool names")

  return {
    names: () => ordered.map((tool) => tool.name),

    definitions: (): Model.ToolDefinition[] =>
      ordered.map((tool) => ({
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
        strict: tool.strict ?? true,
      })),

    add: (tools) => append(tools),

    lookup: (name) => byName.get(name),

    /** Finds the tool and parses the arguments, so permission is checked before anything runs. */
    prepare(name: string, raw: string, context?: PrepareContext): Prepared | { error: string } {
      const tool = byName.get(name)
      if (!tool)
        return { error: `Unknown tool '${name}'. Available tools: ${ordered.map((entry) => entry.name).join(", ")}.` }
      const json = parseJson(raw)
      if (json === undefined) return { error: `Arguments for '${name}' are not valid JSON.` }
      const parsed = tool.input.safeParse(json)
      if (!parsed.success) {
        const details = parsed.error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`)
        return { error: `Invalid arguments for '${name}': ${details.join("; ")}.` }
      }
      try {
        const prepared = (context && tool.prepareInput?.(parsed.data, context)) ?? { input: parsed.data }
        return { ...prepared, tool, resources: tool.resources?.(prepared.input) ?? [] }
      } catch (cause) {
        if (cause instanceof Error) return { error: cause.message }
        throw cause
      }
    },

    /** Never throws: every failure becomes text the model reads. */
    async execute(prepared: Prepared, context: Context): Promise<Outcome> {
      const { tool } = prepared
      const timer = timeoutAfter(tool)
      const signal = timer
        ? AbortSignal.any([...(context.signal ? [context.signal] : []), timer.signal])
        : context.signal
      const executeContext: Context = {
        ...context,
        idempotencyKey: context.idempotencyKey ?? `${context.runID}:${context.callID}`,
        signal,
        ...(context.connection ? { connection: (need) => context.connection!(need, signal) } : {}),
      }
      const run = tool.execute(prepared.input, executeContext).then(
        (result): Outcome => {
          if (typeof result === "string") return { output: result, isError: false }
          const presentation = Presentation.Optional.parse(result.presentation)
          const fallback = result.presentation ? result.fallback.trim() : ""
          const visual = presentation && fallback ? { presentation, fallback } : undefined
          return {
            output: result.output,
            isError: false,
            ...(visual && { visual }),
            ...(result.citations?.length ? { citations: result.citations } : {}),
            ...(result.structured === undefined ? {} : { structured: result.structured }),
          }
        },
        (cause: unknown): Outcome => {
          if (cause instanceof Error)
            return { ...failure(cause.message), ...(cause.unknown ? { unknown: true as const } : {}) }
          console.error(`[tool:${tool.name}]`, cause)
          return { ...failure(`Tool '${tool.name}' failed unexpectedly. Try again or tell the user.`), unknown: true }
        },
      )
      return Promise.race([run, ...(timer ? [timer.expired] : [])]).finally(() => timer?.clear())
    },
  }
}

/** The model-facing definition of a tool, which the definition hash covers. */
export function definition(
  tool: Pick<Info, "name" | "description" | "parameters" | "strict" | "outputSchema" | "annotations" | "remoteName">,
) {
  return {
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
    strict: tool.strict ?? true,
    ...(tool.outputSchema === undefined ? {} : { outputSchema: tool.outputSchema }),
    ...(tool.annotations === undefined ? {} : { annotations: tool.annotations }),
    ...(tool.remoteName === undefined ? {} : { remoteName: tool.remoteName }),
  }
}

/** SHA-256 of the canonical JSON of a tool's model-facing definition. */
export function hash(
  tool: Pick<Info, "name" | "description" | "parameters" | "strict" | "outputSchema" | "annotations" | "remoteName">,
): string {
  return new Bun.CryptoHasher("sha256").update(canonical(definition(tool))).digest("hex")
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "undefined"
  const entries = Object.entries(value)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
  return `{${entries.join(",")}}`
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
      resolve({ ...failure(`Tool '${tool.name}' timed out after ${tool.timeoutMs} ms.`), unknown: true })
    }, tool.timeoutMs)
  })
  return { signal: controller.signal, expired, clear: () => clearTimeout(handle) }
}
