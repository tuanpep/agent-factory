// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  creationOptions,
  fromBase64Url,
  isCancelled,
  requestOptions,
  serializeAuthentication,
  serializeRegistration,
  toBase64Url,
  Unsupported,
} from "./webauthn";

const bytes = (...values: number[]) => new Uint8Array(values).buffer;

describe("base64url helpers", () => {
  it("round-trips arbitrary bytes", () => {
    const input = new Uint8Array([0, 1, 250, 251, 252, 253, 254, 255]);
    const encoded = toBase64Url(input);
    expect(encoded).not.toMatch(/[+/=]/);
    expect(Array.from(fromBase64Url(encoded))).toEqual(Array.from(input));
  });
});

describe("WebAuthn option conversion", () => {
  it("decodes registration challenge, user id and exclusions", () => {
    const options = creationOptions({
      challenge: toBase64Url(bytes(1, 2, 3)),
      rp: { id: "localhost", name: "Yellow Duck" },
      user: {
        id: toBase64Url(bytes(9, 8, 7)),
        name: "user@example.test",
        displayName: "User",
      },
      pubKeyCredParams: [{ alg: -7, type: "public-key" }],
      excludeCredentials: [
        { id: toBase64Url(bytes(4, 5)), transports: ["internal"] },
      ],
    });
    expect(
      Array.from(new Uint8Array(options.challenge as ArrayBuffer)),
    ).toEqual([1, 2, 3]);
    expect(Array.from(new Uint8Array(options.user.id as ArrayBuffer))).toEqual([
      9, 8, 7,
    ]);
    expect(options.pubKeyCredParams).toEqual([{ alg: -7, type: "public-key" }]);
    const excluded = options.excludeCredentials?.[0]?.id;
    expect(
      Array.from(
        new Uint8Array((excluded ?? new ArrayBuffer(0)) as ArrayBuffer),
      ),
    ).toEqual([4, 5]);
    expect(options.excludeCredentials?.[0]?.transports).toEqual(["internal"]);
  });

  it("decodes authentication challenge and allowed credentials", () => {
    const options = requestOptions({
      challenge: toBase64Url(bytes(6, 7)),
      rpId: "localhost",
      allowCredentials: [{ id: toBase64Url(bytes(4, 5)) }],
      userVerification: "required",
    });
    expect(
      Array.from(new Uint8Array(options.challenge as ArrayBuffer)),
    ).toEqual([6, 7]);
    expect(options.rpId).toBe("localhost");
    expect(options.allowCredentials?.[0]?.type).toBe("public-key");
  });
});

describe("serialization", () => {
  it("serializes a registration credential as base64url JSON", () => {
    const credential = {
      id: "cred-id",
      rawId: bytes(1, 2),
      authenticatorAttachment: "platform",
      getClientExtensionResults: () => ({ credProps: { rk: true } }),
      response: {
        clientDataJSON: bytes(3),
        attestationObject: bytes(4),
        getTransports: () => ["internal"],
      },
    } as unknown as PublicKeyCredential;
    expect(serializeRegistration(credential)).toEqual({
      id: "cred-id",
      rawId: toBase64Url(bytes(1, 2)),
      type: "public-key",
      authenticatorAttachment: "platform",
      clientExtensionResults: { credProps: { rk: true } },
      response: {
        clientDataJSON: toBase64Url(bytes(3)),
        attestationObject: toBase64Url(bytes(4)),
        transports: ["internal"],
      },
    });
  });

  it("serializes an assertion including userHandle", () => {
    const credential = {
      id: "cred-id",
      rawId: bytes(1),
      authenticatorAttachment: null,
      getClientExtensionResults: () => ({}),
      response: {
        clientDataJSON: bytes(2),
        authenticatorData: bytes(3),
        signature: bytes(4),
        userHandle: bytes(5),
      },
    } as unknown as PublicKeyCredential;
    expect(serializeAuthentication(credential)).toEqual({
      id: "cred-id",
      rawId: toBase64Url(bytes(1)),
      type: "public-key",
      clientExtensionResults: {},
      response: {
        clientDataJSON: toBase64Url(bytes(2)),
        authenticatorData: toBase64Url(bytes(3)),
        signature: toBase64Url(bytes(4)),
        userHandle: toBase64Url(bytes(5)),
      },
    });
  });

  it("keeps unsupported and cancellation errors recognizable", () => {
    expect(new Unsupported("no")).toBeInstanceOf(Error);
    const cancelled = new Error("cancelled");
    cancelled.name = "NotAllowedError";
    expect(isCancelled(cancelled)).toBe(true);
    expect(isCancelled(new Error("other"))).toBe(false);
  });
});
