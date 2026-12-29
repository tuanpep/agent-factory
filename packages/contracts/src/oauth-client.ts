export * as OAuthClient from "./oauth-client"

import { z } from "zod"

import { Id } from "./id"

/** Apps a person can sign in to over MCP. See docs/proposals/mcp-sign-in.md. */

export const NAME_MAX_LENGTH = 80

/** Control characters and the ones that change text direction, which could disguise a name. */
export const UNSAFE_NAME = /[\p{Cc}\p{Bidi_Control}\u2028\u2029]/gu

export const Name = z
  .string()
  .trim()
  .min(1)
  .max(NAME_MAX_LENGTH)
  .refine((value) => value.search(UNSAFE_NAME) === -1, "Remove control and text direction characters")

/** `http` to this computer, split around the port. */
const LOOPBACK = /^(http:\/\/(?:127\.0\.0\.1|\[::1\]|localhost))(?::\d{1,5})?([/?].*)?$/

/** A return address: `https`, or `http` to this computer. No user information, fragment or wildcard. */
export const RedirectUri = z
  .string()
  .max(2048)
  .refine((value) => {
    if (/[\s\p{Cc}#*\\]/u.test(value) || !URL.canParse(value)) return false
    const url = new URL(value)
    if (url.username || url.password) return false
    return value.startsWith("https://") || LOOPBACK.test(value)
  }, "Use an https address, or http to 127.0.0.1, [::1] or localhost, without user, fragment or wildcard")

export const RedirectUris = z.array(RedirectUri).min(1).max(20)

/** Exact match, except that a loopback `http` address may use any port: native apps pick a free one. */
export function redirectMatches(registered: readonly string[], requested: string): boolean {
  if (!RedirectUri.safeParse(requested).success) return false
  const portless = (value: string) => value.replace(LOOPBACK, "$1$2")
  return registered.some((value) => portless(value) === portless(requested))
}

/** A client an admin added by hand, for one that publishes no metadata document. It has no secret. */
export const Info = z.object({
  id: Id.OAuthClient,
  name: z.string(),
  redirectURIs: z.array(z.string()),
  createdAt: z.string(),
})
export type Info = z.infer<typeof Info>

export const CreateInput = z.object({ name: Name, redirectURIs: RedirectUris })
export type CreateInput = z.infer<typeof CreateInput>
