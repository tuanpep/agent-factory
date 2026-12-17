export * as Shutdown from "./shutdown"

export interface Options {
  /** The listening server; `stop(false)` waits for in-flight requests and streams to finish. */
  server: { stop(closeActiveConnections?: boolean): Promise<void> }
  /** Closes builder/MCP connections and the database pool. */
  close: () => Promise<void>
  /** How long in-flight requests and streams may take before connections are closed forcefully. */
  graceMs?: number
}

/** How long in-flight requests and streams get before connections are closed on a normal shutdown signal. */
export const GRACE_MS = 5_000

/**
 * Stops accepting new connections, waits for in-flight work up to `graceMs`, then closes stores and the pool.
 * Resolves with whether the drain finished before the deadline.
 */
export async function stop(options: Options): Promise<"drained" | "forced"> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const drained = await Promise.race([
    options.server.stop(false).then(() => true),
    new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), options.graceMs ?? GRACE_MS)
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer)
  })
  if (!drained) await options.server.stop(true)
  await options.close()
  return drained ? "drained" : "forced"
}
