export * as DefinitionSync from "./definition-sync"

/** How often a process looks for definitions another one changed. */
export const INTERVAL_MS = 2000
/** How often it reloads regardless, for a change whose record was lost. */
export const FULL_MS = 60_000

/** Keeps one process's definitions up to date until the returned function is called. */
export function keep(
  sync: (options: { force: boolean }) => Promise<boolean>,
  { intervalMs = INTERVAL_MS, fullMs = FULL_MS } = {},
): () => void {
  let loaded = Date.now()
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const tick = async () => {
    const force = Date.now() - loaded >= fullMs
    const reloaded = await sync({ force }).catch((cause: unknown) => {
      console.error("Could not look for changed definitions; trying again.", cause)
      return false
    })
    if (reloaded) loaded = Date.now()
    // Scheduled after the last one ended, so a slow reload never piles up.
    if (!stopped) timer = setTimeout(() => void tick(), intervalMs)
  }
  timer = setTimeout(() => void tick(), intervalMs)
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}
