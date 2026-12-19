import { createHash, generateKeyPairSync, sign } from "node:crypto"

import type { Auth } from "@xone/contracts/auth"

const encoder = new TextEncoder()

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function b64url(bytes: Uint8Array) {
  return Buffer.from(bytes).toString("base64url")
}

function cborHeader(major: number, value: number) {
  if (value < 24) return Uint8Array.of((major << 5) | value)
  if (value < 256) return Uint8Array.of((major << 5) | 24, value)
  if (value < 65536) return Uint8Array.of((major << 5) | 25, value >> 8, value & 0xff)
  return Uint8Array.of(
    (major << 5) | 26,
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  )
}

function cbor(value: unknown): Uint8Array {
  if (typeof value === "number") {
    if (!Number.isInteger(value)) throw new Error("This test encoder only handles integer CBOR values")
    return value >= 0 ? cborHeader(0, value) : cborHeader(1, -1 - value)
  }
  if (typeof value === "string") {
    const bytes = encoder.encode(value)
    return concat(cborHeader(3, bytes.length), bytes)
  }
  if (value instanceof Uint8Array) return concat(cborHeader(2, value.length), value)
  if (Array.isArray(value)) return concat(cborHeader(4, value.length), ...value.map(cbor))
  if (value instanceof Map) {
    const entries = [...value.entries()].flatMap(([key, item]) => [cbor(key), cbor(item)])
    return concat(cborHeader(5, value.size), ...entries)
  }
  throw new Error("Unsupported CBOR value")
}

function authenticatorData(options: {
  rpID: string
  flags: number
  counter: number
  attested?: { credentialID: Uint8Array; coseKey: Uint8Array }
}) {
  const rpIdHash = new Uint8Array(createHash("sha256").update(options.rpID).digest())
  const counter = Buffer.alloc(4)
  counter.writeUInt32BE(options.counter)
  const base = concat(rpIdHash, Uint8Array.of(options.flags), new Uint8Array(counter))
  if (!options.attested) return base
  const credentialIDLength = Buffer.alloc(2)
  credentialIDLength.writeUInt16BE(options.attested.credentialID.length)
  return concat(
    base,
    new Uint8Array(16),
    new Uint8Array(credentialIDLength),
    options.attested.credentialID,
    options.attested.coseKey,
  )
}

export interface TestAuthenticator {
  credentialID: string
  counter: number
  setCounter(value: number): void
  registrationResponse(
    challenge: string,
    extras?: { origin?: string; transports?: string[] },
  ): Auth.RegistrationResponse
  authenticationResponse(
    challenge: string,
    extras?: { origin?: string; increment?: boolean },
  ): Auth.AuthenticationResponse
}

/** Minimal software WebAuthn authenticator: real ES256 keys and signatures, no browser needed. */
export function createAuthenticator(options: { rpID: string; origin: string }): TestAuthenticator {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" })
  const jwk = publicKey.export({ format: "jwk" }) as { x?: string; y?: string }
  if (!jwk.x || !jwk.y) throw new Error("Could not export the test EC public key")
  const x = new Uint8Array(Buffer.from(jwk.x, "base64url"))
  const y = new Uint8Array(Buffer.from(jwk.y, "base64url"))
  const credentialIDBytes = new Uint8Array(16)
  crypto.getRandomValues(credentialIDBytes)
  const credentialID = b64url(credentialIDBytes)
  const coseKey = cbor(
    new Map<number, unknown>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, x],
      [-3, y],
    ]),
  )
  let counter = 0

  return {
    credentialID,
    get counter() {
      return counter
    },
    setCounter(value: number) {
      counter = value
    },
    registrationResponse(challenge, extras = {}) {
      const clientData = JSON.stringify({
        type: "webauthn.create",
        challenge,
        origin: extras.origin ?? options.origin,
        crossOrigin: false,
      })
      const authData = authenticatorData({
        rpID: options.rpID,
        flags: 0x45,
        counter: 0,
        attested: { credentialID: credentialIDBytes, coseKey },
      })
      const attestationObject = cbor(
        new Map<string, unknown>([
          ["fmt", "none"],
          ["attStmt", new Map()],
          ["authData", authData],
        ]),
      )
      return {
        id: credentialID,
        rawId: credentialID,
        response: {
          clientDataJSON: b64url(encoder.encode(clientData)),
          attestationObject: b64url(attestationObject),
          transports: extras.transports ?? ["internal"],
        },
        authenticatorAttachment: "platform",
        clientExtensionResults: {},
        type: "public-key",
      }
    },
    authenticationResponse(challenge, extras = {}) {
      if (extras.increment !== false) counter += 1
      const clientData = JSON.stringify({
        type: "webauthn.get",
        challenge,
        origin: extras.origin ?? options.origin,
        crossOrigin: false,
      })
      const clientDataBytes = encoder.encode(clientData)
      const authData = authenticatorData({ rpID: options.rpID, flags: 0x05, counter })
      const clientDataHash = new Uint8Array(createHash("sha256").update(clientDataBytes).digest())
      const signature = sign("sha256", Buffer.from(concat(authData, clientDataHash)), privateKey)
      return {
        id: credentialID,
        rawId: credentialID,
        response: {
          clientDataJSON: b64url(clientDataBytes),
          authenticatorData: b64url(authData),
          signature: b64url(new Uint8Array(signature)),
        },
        authenticatorAttachment: "platform",
        clientExtensionResults: {},
        type: "public-key",
      }
    },
  }
}
