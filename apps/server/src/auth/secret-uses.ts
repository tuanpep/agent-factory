export * as SecretUses from "./secret-uses"

import type { Builder } from "@xone/builder/builder"

/**
 * What would stop working if this admin's stored secrets (or only `name`) went away: sign-in providers pinned to
 * them, and webhooks and guardrails that no other active admin has the secret for.
 */
export async function of(
  app: Builder.Info,
  holders: (name: string) => Promise<string[]>,
  userID: string,
  name?: string,
): Promise<string[]> {
  const refs = [
    ...app.settings.current().sso.providers.map((provider) => ({
      name: provider.clientSecretRef,
      owner: provider.clientSecretOwner,
      usedBy: `sign-in provider '${provider.name}'`,
    })),
    ...app.secrets.platformRefs().map((ref) => ({ ...ref, owner: undefined })),
  ].filter((ref) => name === undefined || ref.name === name)
  const used = await Promise.all(
    refs.map(async (ref) => {
      const ids = await holders(ref.name)
      return ids.includes(userID) && (ref.owner === undefined ? ids.length === 1 : ref.owner === userID)
    }),
  )
  return refs.filter((_, index) => used[index]).map((ref) => `${ref.usedBy} (${ref.name})`)
}
