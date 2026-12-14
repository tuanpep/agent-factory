export * as Identifier from "./identifier"

let last = 0
let counter = 0

/** A sortable, readable ID such as `run_m4x2k9c0001a3f`: prefix, time, counter, randomness. */
export function ascending(prefix: string) {
  const now = Date.now()
  counter = now === last ? counter + 1 : 0
  last = now
  const random = crypto
    .getRandomValues(new Uint8Array(3))
    .reduce((text, byte) => text + byte.toString(16).padStart(2, "0"), "")
  return `${prefix}_${now.toString(36)}${counter.toString(36).padStart(3, "0")}${random}`
}
