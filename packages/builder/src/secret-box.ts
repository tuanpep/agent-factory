export * as SecretBox from "./secret-box"

const ALG = "AES-256-GCM"
const WEB_ALG = "AES-GCM"

/** Base64-encoded 32-byte keys, keyed by key ID. `active` names the key new writes use. */
export interface Keyring {
  active: string
  keys: Record<string, string>
}

/** Ciphertext only: the key ID and nonce needed to open it, never the plaintext. */
export interface Sealed {
  keyID: string
  alg: typeof ALG
  nonce: string
  ciphertext: string
}

export interface Box {
  keyID: string
  seal(ownerID: string, name: string, plaintext: string): Promise<Sealed>
  open(ownerID: string, name: string, sealed: Sealed): Promise<string>
}

export async function create(keyring: Keyring): Promise<Box> {
  if (!keyring.active) throw new Error("Secret keyring has no active key")
  if (!(keyring.active in keyring.keys)) throw new Error(`Secret keyring active key '${keyring.active}' is not in keys`)
  const imported = new Map<string, CryptoKey>()
  for (const [id, encoded] of Object.entries(keyring.keys)) {
    const bytes = decodeBase64(encoded, `Secret key '${id}'`)
    if (bytes.length !== 32) throw new Error(`Secret key '${id}' must decode to 32 bytes`)
    const key = await crypto.subtle.importKey("raw", bytes, { name: WEB_ALG }, false, ["encrypt", "decrypt"])
    imported.set(id, key)
  }
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  const aad = (ownerID: string, name: string) => encoder.encode(`xone:secret:v1:${ownerID}:${name}`)
  const active = keyring.active
  return {
    keyID: active,
    async seal(ownerID, name, plaintext) {
      const key = imported.get(active)
      if (!key) throw new Error(`Secret keyring active key '${active}' is not available`)
      const nonce = crypto.getRandomValues(new Uint8Array(12))
      const encrypted = await crypto.subtle.encrypt(
        { name: WEB_ALG, iv: nonce, additionalData: aad(ownerID, name), tagLength: 128 },
        key,
        encoder.encode(plaintext),
      )
      return {
        keyID: active,
        alg: ALG,
        nonce: encodeBase64(nonce),
        ciphertext: encodeBase64(new Uint8Array(encrypted)),
      }
    },
    async open(ownerID, name, sealed) {
      if (sealed.alg !== ALG) throw new Error(`Unsupported secret cipher '${sealed.alg}'`)
      const key = imported.get(sealed.keyID)
      if (!key) throw new Error(`Secret key '${sealed.keyID}' is not available to decrypt '${name}'`)
      try {
        const decrypted = await crypto.subtle.decrypt(
          {
            name: WEB_ALG,
            iv: decodeBase64(sealed.nonce, "Secret nonce"),
            additionalData: aad(ownerID, name),
            tagLength: 128,
          },
          key,
          decodeBase64(sealed.ciphertext, "Secret ciphertext"),
        )
        return decoder.decode(decrypted)
      } catch {
        throw new Error(`Secret '${name}' could not be decrypted: wrong key, owner or corrupted data`)
      }
    },
  }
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
