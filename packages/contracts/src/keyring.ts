export * as Keyring from "./keyring"

import { z } from "zod"

/** What a sealed value is: each kind is bound into its encryption, so one can never be opened as another. */
export const Purpose = z.enum([
  "user-secret",
  "workspace-secret",
  "provider-key",
  "connection",
  "mfa",
  "channel",
  "push",
  "oauth-attempt",
])
export type Purpose = z.infer<typeof Purpose>

/** Sealed values that share a kind, key and format. Counts only: never an owner, a name or a value. */
export const Usage = z.object({
  purpose: Purpose,
  keyID: z.string(),
  /** `1` is the format from before the kind was bound; `2` is current. */
  format: z.union([z.literal(1), z.literal(2)]),
  values: z.number().int().positive(),
  /** Whether this server holds the key. */
  available: z.boolean(),
})
export type Usage = z.infer<typeof Usage>

export const Status = z.object({
  activeKeyID: z.string(),
  usage: z.array(Usage),
  /** Values not yet under the active key and current format. An old key may be removed when it has none. */
  remaining: z.number().int().nonnegative(),
})
export type Status = z.infer<typeof Status>

export const RewrapInput = z.object({
  /** Records changed by one call at most; call again until `remaining` is 0. */
  limit: z.number().int().positive().max(5000).default(500),
})
export type RewrapInput = z.infer<typeof RewrapInput>

export const RewrapResult = Status.extend({
  /** Records written by this call. */
  rewrapped: z.number().int().nonnegative(),
  /** Records another writer changed meanwhile; a later call picks them up. */
  skipped: z.number().int().nonnegative(),
  /** Records whose key is missing or whose ciphertext does not open. They are left as they are. */
  failed: z.number().int().nonnegative(),
})
export type RewrapResult = z.infer<typeof RewrapResult>
