export * as Trace from "./trace"

import { appendFileSync } from "node:fs"

import type { Hooks } from "../hooks"

export interface Span {
  name: "model" | "tool"
  runID: string
  agent: string
  step: number
  /** Tool spans only. */
  callID?: string
  tool?: string
  startMs: number
  endMs: number
  durationMs: number
  attributes: Record<string, string | number | boolean>
}

export interface Options {
  write: (span: Span) => void
  /** Milliseconds clock. Defaults to `performance.now()`. */
  now?: () => number
}

/**
 * Hooks that turn each model call and each tool call into a span handed to `write`.
 *
 * Mapping to OpenTelemetry: one trace per `runID`; each span becomes an OTEL span named `name` (`model` or
 * `tool <tool>`), with `startMs`/`endMs` as its start and end times, `agent`, `step`, `callID` and `attributes` as
 * span attributes. Write a `write` that calls your tracer; this package depends on no OTEL library.
 */
export function hooks(options: Options): Hooks.Info {
  const now = options.now ?? (() => performance.now())
  const models = new Map<string, number>()
  const tools = new Map<string, number>()

  const span = (input: Omit<Span, "endMs" | "durationMs">, startMs: number) => {
    const endMs = now()
    options.write({ ...input, endMs, durationMs: endMs - startMs })
  }

  return {
    name: "trace",
    /** Spans that never closed (a call denied before it ran, a failed step) are dropped with their run. */
    onRunEnd(context) {
      ;[models, tools].forEach((open) =>
        [...open.keys()].filter((key) => key.startsWith(`${context.runID}:`)).forEach((key) => open.delete(key)),
      )
    },
    beforeModel(_request, context) {
      models.set(`${context.runID}:${context.step}`, now())
    },
    afterModel(response, context) {
      const key = `${context.runID}:${context.step}`
      const startMs = models.get(key)
      if (startMs === undefined) return
      models.delete(key)
      span(
        {
          name: "model",
          runID: context.runID,
          agent: context.agent,
          step: context.step,
          startMs,
          attributes: {
            finishReason: response.finishReason ?? "unknown",
            ...(response.usage ? { inputTokens: response.usage.input, outputTokens: response.usage.output } : {}),
          },
        },
        startMs,
      )
    },
    beforeTool(call, context) {
      tools.set(`${context.runID}:${call.id}`, now())
    },
    afterTool(call, outcome, context) {
      const key = `${context.runID}:${call.id}`
      const startMs = tools.get(key)
      if (startMs === undefined) return
      tools.delete(key)
      span(
        {
          name: "tool",
          runID: context.runID,
          agent: context.agent,
          step: context.step,
          callID: call.id,
          tool: call.name,
          startMs: startMs,
          attributes: { isError: outcome.isError, outputChars: outcome.output.length },
        },
        startMs,
      )
    },
  }
}

/** A `write` that appends each span as one JSON line to `path`. Synchronous, so no span is lost on exit. */
export function jsonl(path: string): (span: Span) => void {
  return (span) => appendFileSync(path, `${JSON.stringify(span)}\n`)
}
