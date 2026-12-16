export * as Hash from "./hash"

/** Canonical JSON: object keys sorted, so equal values always hash the same. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "undefined"
  const entries = Object.entries(value)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
  return `{${entries.join(",")}}`
}

export function sha256(value: unknown): string {
  return new Bun.CryptoHasher("sha256").update(typeof value === "string" ? value : canonical(value)).digest("hex")
}
