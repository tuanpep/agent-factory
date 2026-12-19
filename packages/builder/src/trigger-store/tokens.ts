export * as Tokens from "./tokens"

/** SHA-256 digest of a bearer token or webhook secret, stored instead of the value itself. */
export function digest(value: string) {
  return new Bun.CryptoHasher("sha256").update(value).digest("hex")
}

/** A random token with a recognizable prefix; callers store only `digest(token)`. */
export function secret(prefix: string) {
  return `${prefix}${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")}`
}

/** Constant-time comparison for two digests of equal length. */
export function equal(a: string, b: string) {
  if (a.length !== b.length) return false
  let difference = 0
  for (let index = 0; index < a.length; index++) difference |= a.charCodeAt(index) ^ b.charCodeAt(index)
  return difference === 0
}
