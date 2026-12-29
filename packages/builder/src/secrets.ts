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

/**
 * Scoped resolution for multi-user toolboxes and their auth connections: a secret owner's own secret is checked
 * first; only when the toolbox allows environment fallback (`admin`-owned or legacy toolboxes) may an unresolved
 * name fall back to the environment.
 */
export interface Scoped {
  resolve(ownerID: string | null, name: string, envFallback: boolean, workspaceID?: string): string
  has(ownerID: string | null, name: string, envFallback: boolean, workspaceID?: string): boolean
  /** Environment/fallback plaintexts only: names referenced or allowlisted for the environment, never user secrets. */
  values(): string[]
  /** Environment/fallback plaintexts plus that owner's decrypted secret values. */
  valuesFor(ownerID: string): string[]
}

/** Environment fallback is allowed only for admin-owned or legacy ownerless toolboxes, never contributors. */
export function envFallbackAllowed(
  ownerID: string | null,
  envFallback: boolean,
  isAdminOwner: (userID: string) => boolean,
): boolean {
  return envFallback && (ownerID === null || isAdminOwner(ownerID))
}

export interface UserSecrets {
  get(ownerID: string | null, name: string): { value: string } | { error: string } | undefined
  /** That owner's decrypted secret values, never another owner's. */
  valuesFor(ownerID: string): Iterable<string>
}

/** The server's own configuration (keyring, database, storage and mail credentials) is never a usable secret. */
export function reservedEnv(name: string) {
  return name.toUpperCase().startsWith("XONE_")
}

export function fromEnv(
  env: Record<string, string | undefined> = {},
  secretNames: () => Iterable<string> = () => [],
): Resolver {
  return {
    resolve(name) {
      if (reservedEnv(name)) throw new Error(`Secret '${name}' is server configuration and cannot be used`)
      const value = env[name]
      if (!value) throw new Error(`Secret '${name}' is not set`)
      return value
    },
    has: (name) => !reservedEnv(name) && Boolean(env[name]),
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

export function scoped(
  fallback: Resolver,
  user?: UserSecrets,
  workspace?: { get(workspaceID: string, name: string): string | undefined },
): Scoped {
  const lookup = (ownerID: string | null, name: string) =>
    ownerID === null || !user ? undefined : user.get(ownerID, name)
  const sorted = (values: Iterable<string>) =>
    [...new Set([...values].filter((value) => value.length > 0))].toSorted((a, b) => b.length - a.length)
  return {
    resolve(ownerID, name, envFallback, workspaceID) {
      const shared = workspaceID === undefined ? undefined : workspace?.get(workspaceID, name)
      if (shared !== undefined) return shared
      const found = lookup(ownerID, name)
      if (found) {
        if ("value" in found) return found.value
        throw new Error(found.error)
      }
      if (envFallback) return fallback.resolve(name)
      throw new Error(`Secret '${name}' is not set for this toolbox owner`)
    },
    has(ownerID, name, envFallback, workspaceID) {
      if (workspaceID !== undefined && workspace?.get(workspaceID, name) !== undefined) return true
      const found = lookup(ownerID, name)
      if (found) return "value" in found
      return envFallback ? fallback.has(name) : false
    },
    values() {
      return sorted(fallback.values())
    },
    valuesFor(ownerID) {
      return sorted([...fallback.values(), ...(user?.valuesFor(ownerID) ?? [])])
    },
  }
}
