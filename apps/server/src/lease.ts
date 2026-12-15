export * as Lease from "./lease"

import type { Engine } from "@xone/agent/engine"

/**
 * Keeps this process's lease alive on its own timer, six times per lease: a slow recovery sweep or a busy loop must
 * not let it lapse while the process lives, or another process would take its runs. A failed renewal is logged and tried
 * again at the next tick. Returns the function that stops it.
 */
export function keep(engine: Pick<Engine.Engine, "heartbeat">, leaseMs: number) {
  const timer = setInterval(
    () => void engine.heartbeat().catch((cause: unknown) => console.error("Could not renew the lease.", cause)),
    leaseMs / 6,
  )
  return () => clearInterval(timer)
}
