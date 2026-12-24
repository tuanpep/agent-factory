"use client";

import type { Auth } from "@xone/contracts/auth";

/** This browser does not expose WebAuthn. */
export class Unsupported extends Error {}

export function toBase64Url(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (const byte of view) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.replace(/=+$/, "");
  const binary = atob(`${padded}${"=".repeat((4 - (padded.length % 4)) % 4)}`);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function descriptor(value: unknown): PublicKeyCredentialDescriptor | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const candidate = value as { id?: unknown; transports?: unknown };
  if (typeof candidate.id !== "string") return undefined;
  const transports = Array.isArray(candidate.transports)
    ? candidate.transports.filter(
        (item): item is AuthenticatorTransport => typeof item === "string",
      )
    : undefined;
  return {
    id: fromBase64Url(candidate.id),
    type: "public-key",
    ...(transports && transports.length > 0 ? { transports } : {}),
  };
}

export function creationOptions(
  options: Auth.PasskeyRegistrationOptions,
): PublicKeyCredentialCreationOptions {
  const descriptors = (options.excludeCredentials ?? [])
    .map(descriptor)
    .filter(
      (item): item is PublicKeyCredentialDescriptor => item !== undefined,
    );
  return {
    ...(options as unknown as PublicKeyCredentialCreationOptions),
    challenge: fromBase64Url(options.challenge),
    rp: options.rp,
    user: { ...options.user, id: fromBase64Url(options.user.id) },
    pubKeyCredParams:
      options.pubKeyCredParams as PublicKeyCredentialParameters[],
    ...(descriptors.length > 0 ? { excludeCredentials: descriptors } : {}),
  };
}

export function requestOptions(
  options: Auth.PasskeyAuthenticationOptions,
): PublicKeyCredentialRequestOptions {
  const descriptors = (options.allowCredentials ?? [])
    .map(descriptor)
    .filter(
      (item): item is PublicKeyCredentialDescriptor => item !== undefined,
    );
  return {
    ...(options as unknown as PublicKeyCredentialRequestOptions),
    challenge: fromBase64Url(options.challenge),
    ...(descriptors.length > 0 ? { allowCredentials: descriptors } : {}),
  };
}

function extensionResults(credential: PublicKeyCredential) {
  return credential.getClientExtensionResults() as Record<string, unknown>;
}

function attachment(
  value: string | null,
): "platform" | "cross-platform" | undefined {
  return value === "platform" || value === "cross-platform" ? value : undefined;
}

export function serializeRegistration(
  credential: PublicKeyCredential,
): Auth.RegistrationResponse {
  const response = credential.response as AuthenticatorAttestationResponse;
  const transports =
    typeof response.getTransports === "function"
      ? response.getTransports()
      : undefined;
  const attachmentKind = attachment(credential.authenticatorAttachment);
  return {
    id: credential.id,
    rawId: toBase64Url(credential.rawId),
    type: "public-key",
    ...(attachmentKind ? { authenticatorAttachment: attachmentKind } : {}),
    clientExtensionResults: extensionResults(credential),
    response: {
      clientDataJSON: toBase64Url(response.clientDataJSON),
      attestationObject: toBase64Url(response.attestationObject),
      ...(transports && transports.length > 0 ? { transports } : {}),
    },
  };
}

export function serializeAuthentication(
  credential: PublicKeyCredential,
): Auth.AuthenticationResponse {
  const response = credential.response as AuthenticatorAssertionResponse;
  const attachmentKind = attachment(credential.authenticatorAttachment);
  return {
    id: credential.id,
    rawId: toBase64Url(credential.rawId),
    type: "public-key",
    ...(attachmentKind ? { authenticatorAttachment: attachmentKind } : {}),
    clientExtensionResults: extensionResults(credential),
    response: {
      clientDataJSON: toBase64Url(response.clientDataJSON),
      authenticatorData: toBase64Url(response.authenticatorData),
      signature: toBase64Url(response.signature),
      ...(response.userHandle
        ? { userHandle: toBase64Url(response.userHandle) }
        : {}),
    },
  };
}

function available() {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.credentials !== "undefined" &&
    typeof PublicKeyCredential !== "undefined"
  );
}

/** Creates a credential in the browser and returns the JSON the server verifies. */
export async function createPasskey(
  options: Auth.PasskeyRegistrationOptions,
): Promise<Auth.RegistrationResponse> {
  if (!available()) throw new Unsupported("Passkeys are not supported");
  const credential = await navigator.credentials.create({
    publicKey: creationOptions(options),
  });
  if (!credential || !(credential instanceof PublicKeyCredential)) {
    throw new Error("Passkey registration was cancelled");
  }
  return serializeRegistration(credential);
}

/** Gets an assertion from the browser and returns the JSON the server verifies. */
export async function getPasskey(
  options: Auth.PasskeyAuthenticationOptions,
): Promise<Auth.AuthenticationResponse> {
  if (!available()) throw new Unsupported("Passkeys are not supported");
  const credential = await navigator.credentials.get({
    publicKey: requestOptions(options),
  });
  if (!credential || !(credential instanceof PublicKeyCredential)) {
    throw new Error("Passkey request was cancelled");
  }
  return serializeAuthentication(credential);
}

export function isCancelled(cause: unknown): boolean {
  return (
    cause instanceof Error &&
    (cause.name === "NotAllowedError" || cause.name === "AbortError")
  );
}
