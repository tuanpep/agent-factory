export * as SecretBox from "./secret-box"

import type { Keyring as KeyringContract } from "@xone/contracts/keyring"

/** The first format binds owner and name; the second also binds what the value is for. Same cipher. */
const V1 = "AES-256-GCM"
const V2 = "AES-256-GCM;v=2"
const WEB_ALG = "AES-GCM"

/** Base64-encoded 32-byte keys, keyed by key ID. `active` names the key new writes use. */
export interface Keyring {
  active: string
  keys: Record<string, string>
  /** Set once every value is re-wrapped, so a value in the first format is refused from then on. */
  refuseV1?: boolean
}

export type Purpose = KeyringContract.Purpose

/** A sealed value did not open. The message names the secret, never its value. */
export class OpenError extends Error {
  override name = "SecretOpenError"
}

/** Ciphertext only: the key ID and nonce needed to open it, never the plaintext. */
export interface Sealed {
  keyID: string
  alg: typeof V1 | typeof V2
  nonce: string
  ciphertext: string
}

export interface Box {
  keyID: string
  /** Whether this keyring holds the key. */
  has(keyID: string): boolean
  /** Whether a value is already under the active key and current format. */
  current(sealed: Sealed): boolean
  seal(ownerID: string, name: string, plaintext: string, purpose: Purpose): Promise<Sealed>
  open(ownerID: string, name: string, sealed: Sealed, purpose: Purpose): Promise<string>
}

export function formatOf(sealed: Sealed): 1 | 2 {
  return sealed.alg === V2 ? 2 : 1
}

/** Reads a sealed value that a store keeps as text; undefined when it is not one. */
export function parse(value: string | undefined): Sealed | undefined {
  if (!value) return undefined
  try {
    const parsed = JSON.parse(value) as Partial<Sealed> | null
    return parsed &&
      typeof parsed.keyID === "string" &&
      typeof parsed.alg === "string" &&
      typeof parsed.nonce === "string" &&
      typeof parsed.ciphertext === "string"
      ? (parsed as Sealed)
      : undefined
  } catch {
    return undefined
  }
}

export async function create(keyring: Keyring): Promise<Box> {
  if (!keyring.active) throw new Error("Secret keyring has no active key")
  if (!(keyring.active in keyring.keys)) throw new Error(`Secret keyring active key '${keyring.active}' is not in keys`)
  if (weak(keyring.keys[keyring.active]!))
    throw new Error(
      `Secret keyring active key '${keyring.active}' is not random. Generate one with 'openssl rand -base64 32', add it to the keyring and make it active; keep the old key only until stored secrets are re-wrapped`,
    )
  const imported = new Map<string, CryptoKey>()
  for (const [id, encoded] of Object.entries(keyring.keys)) {
    const bytes = decodeBase64(encoded, `Secret key '${id}'`)
    if (bytes.length !== 32) throw new Error(`Secret key '${id}' must decode to 32 bytes`)
    const key = await crypto.subtle.importKey("raw", bytes, { name: WEB_ALG }, false, ["encrypt", "decrypt"])
    imported.set(id, key)
  }
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  const aad = (format: 1 | 2, ownerID: string, name: string, purpose: Purpose) =>
    encoder.encode(
      format === 1 ? `xone:secret:v1:${ownerID}:${name}` : JSON.stringify(["xone:secret:v2", purpose, ownerID, name]),
    )
  const active = keyring.active
  return {
    keyID: active,
    has: (keyID) => imported.has(keyID),
    current: (sealed) => sealed.keyID === active && sealed.alg === V2,
    async seal(ownerID, name, plaintext, purpose) {
      const key = imported.get(active)
      if (!key) throw new Error(`Secret keyring active key '${active}' is not available`)
      const nonce = crypto.getRandomValues(new Uint8Array(12))
      const encrypted = await crypto.subtle.encrypt(
        { name: WEB_ALG, iv: nonce, additionalData: aad(2, ownerID, name, purpose), tagLength: 128 },
        key,
        encoder.encode(plaintext),
      )
      return {
        keyID: active,
        alg: V2,
        nonce: encodeBase64(nonce),
        ciphertext: encodeBase64(new Uint8Array(encrypted)),
      }
    },
    async open(ownerID, name, sealed, purpose) {
      if (sealed.alg !== V1 && sealed.alg !== V2) throw new OpenError(`Secret '${name}' has an unsupported format`)
      if (sealed.alg === V1 && keyring.refuseV1)
        throw new OpenError(`Secret '${name}' is in the old format, which this server no longer accepts`)
      const key = imported.get(sealed.keyID)
      if (!key) throw new OpenError(`Secret key '${sealed.keyID}' is not available to decrypt '${name}'`)
      try {
        const decrypted = await crypto.subtle.decrypt(
          {
            name: WEB_ALG,
            iv: decodeBase64(sealed.nonce, "Secret nonce"),
            additionalData: aad(formatOf(sealed), ownerID, name, purpose),
            tagLength: 128,
          },
          key,
          decodeBase64(sealed.ciphertext, "Secret ciphertext"),
        )
        return decoder.decode(decrypted)
      } catch {
        throw new OpenError(`Secret '${name}' could not be decrypted: wrong key, owner or corrupted data`)
      }
    },
  }
}

/** The all-zero key older examples showed. It may still open what it sealed, but never seals again. */
function weak(encoded: string) {
  return /^A+=*$/.test(encoded)
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function decodeBase64(value: string, what: string): Uint8Array<ArrayBuffer> {
  if (value.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) throw new Error(`${what} is not valid base64`)
  try {
    const binary = atob(value)
    const bytes = new Uint8Array(new ArrayBuffer(binary.length))
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    return bytes
  } catch {
    throw new Error(`${what} is not valid base64`)
  }
}
