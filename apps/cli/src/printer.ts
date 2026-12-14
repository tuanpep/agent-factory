export * as Printer from "./printer"

import type { Event } from "@xone/contracts/event"
import type { Run } from "@xone/contracts/run"
import type { TokenUsage } from "@xone/contracts/token-usage"

const CODES = { dim: 2, red: 31, green: 32, yellow: 33, cyan: 36, bold: 1 } as const
type Style = keyof typeof CODES

/** Colors only on a terminal, and never when NO_COLOR is set. */
export function useColor(isTTY: boolean, env: Record<string, string | undefined>) {
  return isTTY && (env.NO_COLOR === undefined || env.NO_COLOR === "")
}

export interface Options {
  color: boolean
  /** How many lines of a tool result to show. */
  resultLines?: number
}

/**
 * Turns events into text. It keeps one bit of state: whether a streamed answer is mid-line, so the next
 * event starts on a new line and a step's final text is not printed twice.
 */
export function create(options: Options) {
  const paint = (style: Style, text: string) => (options.color ? `\x1b[${CODES[style]}m${text}\x1b[0m` : text)
  const resultLines = options.resultLines ?? 3
  const streamed = new Set<number>()
  let inline = false

  function render(event: Event.Streamed): string {
    if (event.type === "text.delta") {
      streamed.add(event.step)
      inline = true
      return event.delta
    }
    const text = body(event)
    if (text === "") return ""
    const lead = inline ? "\n" : ""
    inline = false
    return lead + text
  }

  function body(event: Event.Streamed): string {
    switch (event.type) {
      case "text.delta":
        return ""
      case "tool.progress":
        return paint("dim", `  ... ${event.message}`) + "\n"
      case "run.started":
        return paint("dim", `run ${event.runID} · agent ${event.agent} · model ${event.model}`) + "\n"
      case "step.finished":
        // Streamed text was already written live, and `render` closes its line.
        if (streamed.has(event.step)) return ""
        return event.text ? event.text.trim() + "\n" : ""
      case "tool.called":
        return `${paint("cyan", "→")} ${paint("bold", event.tool)}${paint("dim", `(${shortArguments(event.arguments)})`)}\n`
      case "tool.finished": {
        const lines = firstLines(event.output, resultLines)
        const mark = event.isError ? paint("red", `← ${event.tool} error`) : paint("green", `← ${event.tool}`)
        return `${mark} ${paint("dim", `${event.durationMs}ms`)}\n${lines.map((line) => `  ${line}\n`).join("")}`
      }
      case "permission.asked":
        return ""
      case "permission.replied":
        return (
          paint(
            "yellow",
            `permission ${event.reply}${event.timedOut ? " (timed out)" : ""}${event.message ? `: ${event.message}` : ""}`,
          ) + "\n"
        )
      case "context.compacted":
        return paint("dim", `context compacted: ${event.removedMessages} messages summarized`) + "\n"
      case "model.retried":
        return paint("yellow", `retry ${event.attempt} in ${event.delayMs}ms: ${event.reason}: ${event.message}`) + "\n"
      case "hook.applied":
        return paint("yellow", `hook ${event.hook} ${event.action}${event.message ? `: ${event.message}` : ""}`) + "\n"
      case "subagent.started":
        return paint("cyan", `subagent ${event.agent} started (${event.childRunID})`) + "\n"
      case "subagent.finished":
        return paint("cyan", `subagent ${event.childRunID} ${event.status} · ${tokens(event.usage)}`) + "\n"
      case "budget.exceeded":
        return paint("red", `budget exceeded: ${event.limit} ${event.used} of ${event.max}`) + "\n"
      case "loop.detected":
        return paint("yellow", `loop detected: ${event.repeats} identical steps, ${event.action}`) + "\n"
      case "run.failed":
        return paint("red", `run failed: ${event.message}`) + "\n"
      case "run.finished": {
        const paintStatus = event.status === "completed" ? "green" : "red"
        const summary = `${paint(paintStatus, event.status)} · ${event.steps} steps · ${event.toolCalls} tool calls (${event.toolErrors} errors) · ${tokens(event.usage)}`
        return `\n${paint("bold", "Answer")}\n${event.answer.trim()}\n\n${summary}\n`
      }
    }
  }

  return { render, paint }
}
export type Printer = ReturnType<typeof create>

export function tokens(usage: TokenUsage.Info) {
  return `${usage.total} tokens (${usage.input} in, ${usage.output} out)`
}

/** `key=value` pairs, each value cut short, so a call fits on one line. */
export function shortArguments(raw: string, max = 100) {
  const parsed = parse(raw)
  const text =
    parsed === undefined
      ? raw
      : Object.entries(parsed)
          .map(([key, value]) => `${key}=${cut(typeof value === "string" ? value : JSON.stringify(value), 40)}`)
          .join(", ")
  return cut(text, max)
}

export function firstLines(output: string, count: number) {
  const lines = output.split("\n").filter((line) => line.trim() !== "")
  const shown = lines.slice(0, count).map((line) => cut(line, 120))
  return lines.length > count ? [...shown, `... ${lines.length - count} more lines`] : shown
}

/** A plain table with a header row, columns padded to the widest cell. */
export function table(header: string[], rows: string[][]) {
  const widths = header.map((title, column) => Math.max(title.length, ...rows.map((row) => (row[column] ?? "").length)))
  const line = (cells: string[]) =>
    cells
      .map((cell, column) => cell.padEnd(widths[column]!))
      .join("  ")
      .trimEnd()
  return [line(header), ...rows.map(line)].join("\n") + "\n"
}

export function runsTable(runs: Run.Info[]) {
  return table(
    ["ID", "STATUS", "AGENT", "STEPS", "TOKENS", "TASK"],
    runs.map((run) => [run.id, run.status, run.agent, String(run.steps), String(run.usage.total), cut(run.task, 60)]),
  )
}

function parse(raw: string): Record<string, unknown> | undefined {
  const value: unknown = (() => {
    try {
      return JSON.parse(raw)
    } catch {
      return undefined
    }
  })()
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function cut(text: string, max: number) {
  const flat = text.replace(/\s+/g, " ").trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}
