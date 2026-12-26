export * as ModelCapabilities from "./capabilities"

import { Provider } from "@xone/contracts/provider"

type Known = Provider.CapabilityOverride

const EFFORTS = Provider.Effort.options
const current: Known = {
  structuredOutput: true,
  thinking: "adaptive",
  efforts: [...EFFORTS],
  contextTokens: 1_000_000,
  maxOutputTokens: 128_000,
}
/** The 4.6 generation has no `xhigh`. */
const previous: Known = { ...current, efforts: EFFORTS.filter((effort) => effort !== "xhigh") }
const budgeted: Known = {
  structuredOutput: true,
  thinking: "budget",
  efforts: [],
  contextTokens: 200_000,
  maxOutputTokens: 64_000,
}
const opus45: Known = { ...budgeted, efforts: ["low", "medium", "high"] }

/**
 * Anthropic's published limits, looked up by exact model ID and never by a part of a name
 * (platform.claude.com/docs/en/models/overview, /build-with-claude/effort and /structured-outputs, read 2026-12-25).
 */
const ANTHROPIC = new Map<string, Known>([
  ...[
    "claude-fable-5-2",
    "claude-mythos-5-2",
    "claude-fable-5-1",
    "claude-mythos-5-1",
    "claude-fable-5",
    "claude-mythos-5",
    "claude-opus-5-6",
    "claude-opus-5-5",
    "claude-opus-5",
    "claude-opus-4-8",
    "claude-opus-4-7",
    "claude-sonnet-5-6",
    "claude-sonnet-5-5",
    "claude-sonnet-5",
    "claude-haiku-5-5",
  ].map((id): [string, Known] => [id, current]),
  ["claude-opus-4-6", previous],
  ["claude-sonnet-4-6", previous],
  ["claude-opus-4-5", opus45],
  ["claude-opus-4-5-20251101", opus45],
  ["claude-haiku-4-5", budgeted],
])

/** Models that take a `system` message inside the conversation (mid-conversation-system-messages, read 2026-12-25). */
const MID_CONVERSATION_SYSTEM = new Set([
  "claude-fable-5-2",
  "claude-mythos-5-2",
  "claude-fable-5-1",
  "claude-mythos-5-1",
  "claude-fable-5",
  "claude-mythos-5",
  "claude-opus-5-6",
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-opus-4-8",
  "claude-sonnet-5-6",
  "claude-sonnet-5-5",
  "claude-haiku-5-5",
])

/**
 * What an Anthropic model can do to take an addition without changing the earlier prefix, by exact ID. Every listed
 * model expands `tool_reference` blocks of deferred tools (tool-search-tool, read 2026-12-25).
 */
export function appendOnly(model: string): { systemMessages: boolean; toolReferences: boolean } {
  return {
    systemMessages: MID_CONVERSATION_SYSTEM.has(model),
    toolReferences: ANTHROPIC.has(model) || model === "claude-haiku-4-5-20251001",
  }
}

/**
 * The capability record of one model: what was recorded for it, over what is built in for its ID, over safe defaults.
 * An unknown model gets no thinking and no effort levels. Every Anthropic-protocol model takes images; an unknown
 * OpenAI-compatible one is not assumed to.
 */
export function resolve(
  kind: Provider.Kind | undefined,
  model: string,
  recorded?: Provider.CapabilityOverride,
  contextTokens?: number,
): Provider.Capabilities {
  const anthropic = kind === "anthropic"
  return Provider.Capabilities.parse({
    ...(anthropic ? { vision: true, ...ANTHROPIC.get(model) } : {}),
    ...(contextTokens === undefined ? {} : { contextTokens }),
    ...recorded,
  })
}

/** The record of a Studio provider's model. A context window recorded with its price counts too. */
export function of(
  provider: Pick<Provider.Info, "kind" | "capabilities" | "pricing">,
  model: string,
): Provider.Capabilities {
  return resolve(provider.kind, model, provider.capabilities?.[model], provider.pricing?.[model]?.contextTokens)
}
