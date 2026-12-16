export * as Secrets from "./secrets"

/**
 * Phase 1 secret references resolve from the environment the app passes in. Toolbox definitions store only the
 * secret name; the plaintext is read at the edge that sends a request and never enters storage, prompts or events.
 */
export interface Resolver {
  resolve(name: string): string
  /** Whether a name has a value, without revealing it. */
  has(name: string): boolean
  /** Every known plaintext value, for redaction before output or errors reach the model. */
  values(): string[]
}

export function fromEnv(
  env: Record<string, string | undefined> = {},
  secretNames: () => Iterable<string> = () => [],
): Resolver {
  return {
    resolve(name) {
      const value = env[name]
      if (!value) throw new Error(`Secret '${name}' is not set`)
      return value
    },
    has: (name) => Boolean(env[name]),
    values: () =>
      [
        ...new Set(
          [...secretNames()]
            .map((name) => env[name])
            .filter((value): value is string => typeof value === "string" && value.length > 0),
        ),
      ].toSorted((a, b) => b.length - a.length),
  }
}
