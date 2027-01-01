export * as Lease from "./lease"

import type { Engine } from "@xone/agent/engine"

/**
 * Keeps this process's lease alive on its own timer, six times per lease: a slow recovery sweep or a busy loop must
 * not let it lapse while the process lives, or another process would take its runs. A failed renewal is logged and tried
 * again at the next tick. The lease length can be a live provider so settings updates apply without restart.
 * `onFailure` hears of each failed renewal. Returns the function that stops it.
 */
export function keep(
  engine: Pick<Engine.Engine, "heartbeat">,
  leaseMs: number | (() => number),
  onFailure?: () => void,
) {
  const resolve = () => (typeof leaseMs === "function" ? leaseMs() : leaseMs)
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const tick = () => {
    if (stopped) return
    void engine.heartbeat().catch((cause: unknown) => {
      console.error("Could not renew the lease.", cause)
      onFailure?.()
    })
    schedule()
  }
  const schedule = () => {
    if (stopped) return
    timer = setTimeout(tick, Math.max(1, resolve() / 6))
  }
  schedule()
  return () => {
    stopped = true
    if (timer !== undefined) clearTimeout(timer)
  }
}
