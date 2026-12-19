export * as Password from "./password"

/** Hashes a password with argon2id. Tests may pass lower cost parameters; production uses Bun's defaults. */
export function hash(value: string, options?: { memoryCost?: number; timeCost?: number }) {
  return Bun.password.hash(value, { algorithm: "argon2id", ...options })
}

let dummy: Promise<string> | undefined

/** Verifies a password. A missing hash still runs a dummy verify, so unknown emails do not leak through timing. */
export async function verify(value: string, hashed: string | null | undefined): Promise<boolean> {
  if (hashed == null) {
    dummy ??= hash(crypto.randomUUID())
    await Bun.password.verify(value, await dummy).catch(() => false)
    return false
  }
  return Bun.password.verify(value, hashed).catch(() => false)
}
