export * as TraceContext from "./trace-context"

import type { Run } from "@xone/contracts/run"

/**
 * The caller's span named by a W3C `traceparent` header, or undefined when there is none or it is not valid. A version
 * above 00 may carry further fields. `tracestate` is neither read nor kept.
 */
export function parse(header: unknown): Run.TraceLink | undefined {
  const match =
    typeof header === "string" && /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}(-.*)?$/.exec(header)
  if (!match) return undefined
  const [, version, traceId, spanId, more] = match
  if (version === "ff" || (version === "00" && more !== undefined)) return undefined
  if (/^0+$/.test(traceId!) || /^0+$/.test(spanId!)) return undefined
  return { traceId: traceId!, spanId: spanId! }
}
