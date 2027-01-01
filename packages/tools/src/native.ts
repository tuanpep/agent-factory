export * as Native from "./native"

import { Tool } from "@xone/agent/tool"
import type { Toolbox } from "@xone/contracts/toolbox"

import { Files } from "./files"
import { Http } from "./http"
import { Knowledge } from "./knowledge"
import { Notes } from "./notes"
import { Time } from "./time"

export interface Options extends Files.Options {
  /** Operator-managed internal destination approvals for `http_fetch`; agent options cannot widen them. */
  approvedInternalHosts?: () => readonly string[]
  /** Passed to the egress policy of every `http_fetch` request. */
  gate?: (url: URL) => void
  /** Long-term memory store behind the core memory tools. */
  memory?: Notes.Store
  /** Extra redaction applied to memory text before it is stored or emitted. */
  redactMemory?: Notes.Options["redact"]
  /** Known secret values redacted from memory text. */
  knownSecrets?: Notes.Options["knownSecrets"]
  /** Per-user memory opt-out check used by the core memory tools. */
  isOptedOut?: Notes.Options["isOptedOut"]
  /** When a run's turn began; the memory tools refuse to write back what was removed since then. */
  memoryStartedAt?: Notes.Options["startedAt"]
  /** Knowledge base retrieval behind the core knowledge tools. */
  knowledge?: Knowledge.Store
}

/** Hashes of earlier definitions whose calls the current tool still takes, so runs that used them recover. */
const SUPERSEDED: Record<string, readonly string[]> = {
  // Before `offset`.
  read_file: ["cadaf601e9a5203cdc848142d6dcedd0b6e3a52a92958dfdea48cebfb8d4e3c9"],
}

/** Whether a run pinned to `definitionHash` may continue with this build's `tool`. */
export function accepts(tool: Tool.Info, definitionHash: string | undefined) {
  if (definitionHash === undefined) return false
  return Tool.hash(tool) === definitionHash || (SUPERSEDED[tool.name]?.includes(definitionHash) ?? false)
}

export interface ToolOptions extends Options {
  source: Toolbox.NativeSource
  toolboxID?: string
  toolboxVersion?: number
  category?: string
}

/** Core built-in tools selected by a native toolbox source, with the same definitions as the modules offer. */
export function tools(options: ToolOptions): Tool.Info[] {
  const available = [
    ...Files.tools({ workspaceDir: options.workspaceDir, artifacts: options.artifacts }),
    ...Notes.tools({
      store: options.memory,
      ...(options.redactMemory ? { redact: options.redactMemory } : {}),
      ...(options.knownSecrets ? { knownSecrets: options.knownSecrets } : {}),
      ...(options.isOptedOut ? { isOptedOut: options.isOptedOut } : {}),
      ...(options.memoryStartedAt ? { startedAt: options.memoryStartedAt } : {}),
    }),
    ...Knowledge.tools({ store: options.knowledge }),
    ...Time.tools(),
    ...Http.tools({
      allowHosts: options.source.allowHosts,
      approvedInternalHosts: options.approvedInternalHosts,
      gate: options.gate,
    }),
  ]
  const byName = new Map(available.map((tool) => [tool.name, tool]))
  const seen = new Set<string>()
  return options.source.tools.flatMap((name) => {
    const tool = byName.get(name)
    if (!tool || seen.has(name)) return []
    seen.add(name)
    const withCategory =
      options.category !== undefined && tool.category === undefined ? { ...tool, category: options.category } : tool
    const pin: Toolbox.ToolPin = {
      ...(options.toolboxID ? { toolboxID: options.toolboxID, toolboxVersion: options.toolboxVersion } : {}),
      sourceID: options.source.id,
      toolName: withCategory.name,
      definitionHash: Tool.hash(withCategory),
    }
    return [{ ...withCategory, pin }]
  })
}

/** Field errors for a native toolbox spec. */
export function validateSpec(spec: Toolbox.Spec): Toolbox.FieldError[] {
  const errors: Toolbox.FieldError[] = []
  const fail = (path: (string | number)[], message: string) => void errors.push({ path, message })
  if (spec.sources.length !== 1) fail(["sources"], "A toolbox needs exactly one source")
  const source = spec.sources[0]
  if (!source) return errors
  if (source.type !== "native") {
    fail(["sources", 0, "type"], "The source must be a native source")
    return errors
  }
  if (!source.tools.length) fail(["sources", 0, "tools"], "Choose at least one core tool")
  const seen = new Set<string>()
  source.tools.forEach((name, index) => {
    if (seen.has(name)) fail(["sources", 0, "tools", index], `Tool '${name}' is listed twice`)
    seen.add(name)
  })
  if (!/^[a-z0-9][a-z0-9-]*$/.test(spec.prefix) || spec.prefix.length > 24)
    fail(["prefix"], "Use lowercase letters, digits and - (at most 24)")
  return errors
}
