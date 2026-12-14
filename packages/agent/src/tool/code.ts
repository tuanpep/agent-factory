export * as CodeMode from "./code"

import vm from "node:vm"

import { z } from "zod"

import { Tool } from "../tool"

export interface Options {
  tools: Tool.Info[]
  /**
   * Which tools the program may call. Calls made from code do NOT go through the permission gate (only the outer
   * `run_code` call does), so the default exposes read-only tools and nothing else. A tool that changes things is
   * exposed only when named here, which makes the decision explicit.
   */
  expose?: "readOnly" | string[]
  /** Applies twice: to the synchronous part of the program (vm `timeout`) and to the whole run (a timer). */
  timeoutMs?: number
  maxOutputChars?: number
}

/**
 * `run_code`: the model writes a program that calls `api.<tool>(...)`; only what it prints comes back.
 * Approval: the gate sees one `run_code` call, never the inner calls. Put `run_code` under `ask` when any exposed
 * tool is not read-only, or expose read-only tools only (the default).
 */
export function create(options: Options): { tool: Tool.Info; api: string } {
  const exposed = select(options.tools, options.expose ?? "readOnly")
  const timeoutMs = options.timeoutMs ?? 10_000
  const maxOutputChars = options.maxOutputChars ?? 4000
  const api = declaration(exposed)

  const tool = Tool.define({
    name: "run_code",
    description:
      "Write the body of an async function in JavaScript. Call the tools as `await api.<tool>({...})`; each call " +
      "returns a string. Use loops and filters to do many steps at once. Only what you print with `console.log` " +
      "comes back to you, so print short results, not whole files. There is no network, file or process access " +
      `except through \`api\`. Limits: ${timeoutMs} ms, ${maxOutputChars} characters of output.\n\n${api}`,
    parameters: {
      type: "object",
      properties: { code: { type: "string", description: "The body of an async function. Print with console.log." } },
      required: ["code"],
      additionalProperties: false,
    },
    input: z.object({ code: z.string().min(1) }),
    execute: (input, context) => run(input.code, exposed, context, { timeoutMs, maxOutputChars }),
  })

  return { tool, api }
}

function select(tools: Tool.Info[], expose: "readOnly" | string[]) {
  if (expose === "readOnly") return tools.filter((tool) => tool.readOnly)
  const missing = expose.filter((name) => !tools.some((tool) => tool.name === name))
  if (missing.length) throw new globalThis.Error(`Cannot expose unknown tools: ${missing.join(", ")}`)
  return tools.filter((tool) => expose.includes(tool.name))
}

async function run(
  code: string,
  tools: Tool.Info[],
  context: Tool.Context,
  limits: { timeoutMs: number; maxOutputChars: number },
) {
  const logs: string[] = []
  let calls = 0
  let open = true

  /**
   * The only host function the program can reach, and only through wrappers made inside the sandbox. It never
   * rejects: a host error object reaching the program would hand it the host realm (`constructor.constructor`).
   * Only strings cross.
   */
  const bridge = (kind: unknown, name: unknown, json: unknown): Promise<string> =>
    Promise.resolve()
      .then(() =>
        typeof kind === "string" && typeof name === "string" && typeof json === "string"
          ? handle(kind, name, json)
          : reply(false, "Arguments must be plain JSON values."),
      )
      .catch(() => reply(false, "The call failed: its arguments could not be read as JSON."))

  const handle = async (kind: string, name: string, json: string): Promise<string> => {
    if (!open) return reply(false, "The program has already finished.")
    if (kind === "log" || kind === "error") {
      logs.push(kind === "error" ? `[error] ${json}` : json)
      return reply(true, "")
    }
    const tool = tools.find((candidate) => candidate.name === name)
    if (!tool) return reply(false, `Unknown tool '${name}'.`)
    const parsed = tool.input.safeParse(JSON.parse(json))
    if (!parsed.success) {
      const details = parsed.error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`)
      return reply(false, `Invalid arguments for '${name}': ${details.join("; ")}.`)
    }
    calls += 1
    return tool.execute(parsed.data, { ...context, callID: `${context.callID}.${calls}` }).then(
      (output) => reply(true, output),
      (cause: unknown) => {
        if (cause instanceof Tool.Error) return reply(false, cause.message)
        console.error(`[code:${name}]`, cause)
        return reply(false, `Tool '${name}' failed unexpectedly.`)
      },
    )
  }

  const sandbox = vm.createContext({})
  const setup = vm.runInContext(setupSource(tools.map((tool) => tool.name)), sandbox) as (bridge: unknown) => object
  const globals = setup(bridge) as { api: object; console: object }
  Object.assign(sandbox, globals)

  const timer = timeout(limits.timeoutMs, context.signal)
  const failed = await Promise.race([
    Promise.resolve()
      .then(() => vm.runInContext(`(async () => {\n${code}\n})()`, sandbox, { timeout: limits.timeoutMs }) as unknown)
      .then(
        () => undefined,
        (cause: unknown) => message(cause),
      ),
    timer.expired,
  ]).finally(() => {
    open = false
    timer.clear()
  })

  const printed = cut(logs.join("\n"), limits.maxOutputChars)
  if (failed !== undefined) {
    throw new Tool.Error(`${failed}${printed ? `\nOutput before the error:\n${printed}` : ""}\n(${count(calls)})`)
  }
  return `${printed || "(the program printed nothing; use console.log to see results)"}\n(${count(calls)})`
}

function reply(ok: boolean, text: string) {
  return JSON.stringify({ ok, text })
}

function count(calls: number) {
  return `${calls} tool ${calls === 1 ? "call" : "calls"}`
}

function message(cause: unknown) {
  if (cause !== null && typeof cause === "object" && "message" in cause) return String(cause.message)
  return String(cause)
}

function cut(output: string, maxChars: number) {
  if (output.length <= maxChars) return output
  return `${output.slice(0, maxChars)}\n… [output cut: ${output.length - maxChars} more characters]`
}

function timeout(ms: number, signal: AbortSignal | undefined) {
  let handle: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<string>((resolve) => {
    handle = setTimeout(() => resolve(`The program timed out after ${ms} ms.`), ms)
    if (signal?.aborted) resolve("The run was cancelled.")
    signal?.addEventListener("abort", () => resolve("The run was cancelled."), { once: true })
  })
  return { expired, clear: () => clearTimeout(handle) }
}

/**
 * Runs inside the sandbox, so the program only ever sees objects of its own realm. Nothing host-made (functions,
 * errors) is handed over, which closes the `constructor.constructor("return process")` escape.
 */
function setupSource(names: string[]) {
  return `(bridge) => {
  const call = async (kind, name, payload) => {
    const raw = await bridge(kind, name, payload)
    const result = JSON.parse(raw)
    if (!result.ok) throw new Error(result.text)
    return result.text
  }
  const show = (value) => {
    if (typeof value === "string") return value
    try { return JSON.stringify(value, null, 2) ?? String(value) } catch { return String(value) }
  }
  const line = (args) => args.map(show).join(" ")
  const api = {}
  for (const name of ${JSON.stringify(names)}) {
    api[name] = (input) => call("tool", name, JSON.stringify(input ?? {}))
  }
  const console = {
    log: (...args) => { call("log", "", line(args)).catch(() => {}) },
    error: (...args) => { call("error", "", line(args)).catch(() => {}) },
  }
  return { api: Object.freeze(api), console: Object.freeze(console) }
}`
}

/** TypeScript declarations for the exposed tools, built from their JSON Schemas so the two cannot drift apart. */
function declaration(tools: Tool.Info[]) {
  const members = tools.map((tool) => {
    const doc = comment(tool.description, "  ")
    return `${doc}\n  ${key(tool.name)}(input: ${type(tool.parameters, "  ")}): Promise<string>`
  })
  return `declare const api: {\n${members.join("\n\n")}\n}`
}

type Schema = Record<string, unknown>

function type(schema: unknown, indent: string): string {
  if (typeof schema !== "object" || schema === null) return "unknown"
  const node = schema as Schema
  if ("const" in node) return JSON.stringify(node.const)
  if (Array.isArray(node.enum)) return node.enum.map((value) => JSON.stringify(value)).join(" | ")
  const variants = node.anyOf ?? node.oneOf
  if (Array.isArray(variants)) return union(variants.map((variant) => type(variant, indent)))
  if (Array.isArray(node.type)) return union(node.type.map((name) => type({ ...node, type: name }, indent)))
  switch (node.type) {
    case "string":
      return "string"
    case "integer":
    case "number":
      return "number"
    case "boolean":
      return "boolean"
    case "null":
      return "null"
    case "array":
      return `${wrap(type(node.items, indent))}[]`
    case "object":
      return object(node, indent)
    default:
      return "unknown"
  }
}

function object(node: Schema, indent: string) {
  const properties = Object.entries((node.properties ?? {}) as Record<string, Schema>)
  const required = new Set(Array.isArray(node.required) ? (node.required as string[]) : [])
  if (!properties.length) {
    return typeof node.additionalProperties === "object"
      ? `Record<string, ${type(node.additionalProperties, indent)}>`
      : "{}"
  }
  const inner = `${indent}  `
  const lines = properties.map(([name, property]) => {
    const doc = typeof property.description === "string" ? `${comment(property.description, inner)}\n` : ""
    return `${doc}${inner}${key(name)}${required.has(name) ? "" : "?"}: ${type(property, inner)}`
  })
  return `{\n${lines.join("\n")}\n${indent}}`
}

function union(parts: string[]) {
  return [...new Set(parts)].join(" | ")
}

function wrap(part: string) {
  return part.includes(" | ") ? `(${part})` : part
}

function key(name: string) {
  return /^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name)
}

function comment(text: string, indent: string) {
  const lines = text.replace(/\*\//g, "* /").trim().split("\n")
  return `${indent}/**\n${lines.map((line) => `${indent} * ${line}`.trimEnd()).join("\n")}\n${indent} */`
}
