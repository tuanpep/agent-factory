export * as Identifier from "./identifier"

const COUNTER_MAX = 0xfff

let last = 0
let counter = 0

/** A prefixed UUIDv7 such as `run_019b1f6e-5c00-7000-8a3f-2b6c1d9e4f70`. IDs from one process sort by creation. */
export function ascending(prefix: string) {
  return `${prefix}_${uuidv7()}`
}

/**
 * RFC 9562 layout: 48 bits of milliseconds, a 12-bit counter in place of `rand_a`, then 62 random bits. When the clock
 * stands still or steps back, or the counter is full, the time part runs ahead of the clock so order holds.
 */
function uuidv7() {
  const now = Date.now()
  const fresh = now > last
  const full = !fresh && counter === COUNTER_MAX
  last = fresh ? now : full ? last + 1 : last
  counter = fresh || full ? 0 : counter + 1
  const random = crypto.getRandomValues(new Uint8Array(8))
  random[0] = (random[0]! & 0x3f) | 0x80
  const time = last.toString(16).padStart(12, "0")
  const tail = Array.from(random, (byte) => byte.toString(16).padStart(2, "0")).join("")
  return `${time.slice(0, 8)}-${time.slice(8)}-7${counter.toString(16).padStart(3, "0")}-${tail.slice(0, 4)}-${tail.slice(4)}`
}
