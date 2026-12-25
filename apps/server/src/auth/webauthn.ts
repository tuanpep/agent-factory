export * as Webauthn from "./webauthn"

import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server"
import type { Auth } from "@xone/contracts/auth"
import { Hosts } from "@xone/contracts/hosts"

/** WebAuthn challenges stay valid for five minutes and are consumed on first use. */
export const CHALLENGE_TTL_MS = 5 * 60_000
export const RP_NAME = "Yellow Duck"

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"])

export interface Config {
  rpName: string
  /** Normalized `XONE_ALLOWED_HOSTS` entries. A bare name allows any port, matching `Hosts.allowed`. */
  allowedHosts: readonly string[]
}

/** One allowed browser origin and the RP ID browsers on it use: the origin's host name without a port. */
export interface RelyingParty {
  origin: string
  rpID: string
}

export function fromHosts(allowedHosts: readonly string[]): Config {
  const entries = allowedHosts.map((entry) => entry.trim().toLowerCase()).filter(Boolean)
  return {
    rpName: RP_NAME,
    allowedHosts: entries.length > 0 ? entries : ["localhost"],
  }
}

/**
 * Resolves an allowed browser origin to the relying party derived from app config. The host must pass
 * `Hosts.allowed`, so a bare entry allows any port; loopback hosts use http and every other host must use https.
 * WebAuthn credentials are scoped per host, so each alias (localhost, 127.0.0.1, a custom name or Docker's internal
 * `server` name) gets its own RP ID instead of forcing one host name onto every configured origin.
 */
export function relyingParty(config: Config, origin: string | null | undefined): RelyingParty | undefined {
  if (!origin || !URL.canParse(origin)) return undefined
  const url = new URL(origin)
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined
  if (url.origin !== origin) return undefined
  if (url.protocol !== (LOOPBACK.has(url.hostname) ? "http:" : "https:")) return undefined
  if (!Hosts.allowed(url.host, config.allowedHosts)) return undefined
  const rpID = config.allowedHosts.map(hostnameOf).find((hostname) => hostname === url.hostname)
  return rpID ? { origin, rpID } : undefined
}

function hostnameOf(entry: string) {
  try {
    return new URL(`https://${entry}`).hostname
  } catch {
    return undefined
  }
}

export interface CredentialDescriptor {
  id: string
  transports?: string[]
}

export async function registrationOptions(input: {
  config: Config
  rpID: string
  userID: string
  userName: string
  displayName: string
  excludeCredentials: CredentialDescriptor[]
}): Promise<Auth.PasskeyRegistrationOptions> {
  const options = await generateRegistrationOptions({
    rpName: input.config.rpName,
    rpID: input.rpID,
    userName: input.userName,
    userDisplayName: input.displayName,
    userID: new TextEncoder().encode(input.userID),
    attestationType: "none",
    excludeCredentials: input.excludeCredentials.map((credential) => ({
      id: credential.id,
      ...(credential.transports ? { transports: credential.transports } : {}),
    })),
    authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
  })
  return options as unknown as Auth.PasskeyRegistrationOptions
}

export interface VerifiedRegistration {
  credentialID: string
  publicKey: string
  counter: number
  transports?: string[]
}

export async function verifyRegistration(input: {
  config: Config
  response: Auth.RegistrationResponse
  expectedChallenge: string
}): Promise<VerifiedRegistration | undefined> {
  const relying = relyingParty(input.config, clientDataOf(input.response)?.origin)
  if (!relying) return undefined
  const result = await verifyRegistrationResponse({
    response: input.response as unknown as RegistrationResponseJSON,
    expectedChallenge: input.expectedChallenge,
    expectedOrigin: relying.origin,
    expectedRPID: relying.rpID,
    requireUserVerification: true,
  }).catch(() => undefined)
  if (!result?.verified) return undefined
  const credential = result.registrationInfo.credential
  return {
    credentialID: credential.id,
    publicKey: Buffer.from(credential.publicKey).toString("base64url"),
    counter: credential.counter,
    ...(credential.transports ? { transports: credential.transports } : {}),
  }
}

export async function authenticationOptions(input: {
  rpID: string
  allowCredentials?: CredentialDescriptor[]
}): Promise<Auth.PasskeyAuthenticationOptions> {
  const options = await generateAuthenticationOptions({
    rpID: input.rpID,
    userVerification: "required",
    ...(input.allowCredentials
      ? {
          allowCredentials: input.allowCredentials.map((credential) => ({
            id: credential.id,
            ...(credential.transports ? { transports: credential.transports } : {}),
          })),
        }
      : {}),
  })
  return options as unknown as Auth.PasskeyAuthenticationOptions
}

export interface VerifiedAuthentication {
  credentialID: string
  newCounter: number
}

export async function verifyAuthentication(input: {
  config: Config
  response: Auth.AuthenticationResponse
  expectedChallenge: string
  credential: { credentialID: string; publicKey: string; counter: number; transports?: string[] }
}): Promise<VerifiedAuthentication | undefined> {
  const relying = relyingParty(input.config, clientDataOf(input.response)?.origin)
  if (!relying) return undefined
  const result = await verifyAuthenticationResponse({
    response: input.response as unknown as AuthenticationResponseJSON,
    expectedChallenge: input.expectedChallenge,
    expectedOrigin: relying.origin,
    expectedRPID: relying.rpID,
    credential: {
      id: input.credential.credentialID,
      publicKey: new Uint8Array(Buffer.from(input.credential.publicKey, "base64url")),
      counter: input.credential.counter,
      ...(input.credential.transports ? { transports: input.credential.transports } : {}),
    },
    requireUserVerification: true,
  }).catch(() => undefined)
  if (!result?.verified) return undefined
  return {
    credentialID: result.authenticationInfo.credentialID,
    newCounter: result.authenticationInfo.newCounter,
  }
}

/** Reads the challenge a browser echoed into clientDataJSON, so the handler can find the server-side entry. */
export function challengeOf(response: Auth.RegistrationResponse | Auth.AuthenticationResponse): string | undefined {
  return clientDataOf(response)?.challenge
}

function clientDataOf(response: Auth.RegistrationResponse | Auth.AuthenticationResponse) {
  const parsed = (() => {
    try {
      return JSON.parse(Buffer.from(response.response.clientDataJSON, "base64url").toString("utf8"))
    } catch {
      return undefined
    }
  })()
  if (!parsed || typeof parsed !== "object") return undefined
  const values = parsed as { challenge?: unknown; origin?: unknown }
  return {
    challenge: typeof values.challenge === "string" && values.challenge.length > 0 ? values.challenge : undefined,
    origin: typeof values.origin === "string" && values.origin.length > 0 ? values.origin : undefined,
  }
}
