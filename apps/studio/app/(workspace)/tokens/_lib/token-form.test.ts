// @vitest-environment node

import { expect, it } from "vitest";

import {
  DEFAULT_TOKEN_FORM,
  TOKEN_SCOPES,
  validateCreateToken,
} from "./token-form";
import { tokenRowKey } from "./tokens";

it("lists the contract scopes and starts with read selected", () => {
  expect(TOKEN_SCOPES).toEqual(["read", "write", "admin", "audit"]);
  expect(DEFAULT_TOKEN_FORM).toEqual({
    name: "",
    scopes: ["read"],
    expiresInDays: "",
  });
});

it("validates a token draft with a trimmed name and optional expiry", () => {
  expect(
    validateCreateToken({
      name: "  CI pipeline  ",
      scopes: ["read", "write"],
      expiresInDays: " 30 ",
    }),
  ).toEqual({
    input: {
      name: "CI pipeline",
      scopes: ["read", "write"],
      expiresInDays: 30,
    },
  });

  expect(
    validateCreateToken({
      name: "CI pipeline",
      scopes: ["read"],
      expiresInDays: "   ",
    }),
  ).toEqual({
    input: { name: "CI pipeline", scopes: ["read"] },
  });
});

it("reports every invalid token field", () => {
  const invalid = validateCreateToken({
    name: " ",
    scopes: [],
    expiresInDays: "366",
  });
  expect(invalid).toHaveProperty("issues");
  if ("issues" in invalid) {
    expect(Object.keys(invalid.issues).sort()).toEqual([
      "expiresInDays",
      "name",
      "scopes",
    ]);
  } else {
    throw new Error("Expected validation issues");
  }

  for (const expiresInDays of ["0", "1.5", "abc"]) {
    const invalidExpiry = validateCreateToken({
      name: "CI",
      scopes: ["read"],
      expiresInDays,
    });
    if ("issues" in invalidExpiry) {
      expect(Object.keys(invalidExpiry.issues)).toEqual(["expiresInDays"]);
    } else {
      throw new Error(`Expected expiry ${expiresInDays} to be refused`);
    }
  }
});

it("builds a row key from the token ID", () => {
  expect(
    tokenRowKey({
      id: "pat_01900000-0000-7000-8000-000000000001",
      name: "CI",
      scopes: ["read"],
      expiresAt: "2026-01-01T00:00:00.000Z",
      createdAt: "2026-01-01T00:00:00.000Z",
      lastUsedAt: null,
    }),
  ).toBe("pat_01900000-0000-7000-8000-000000000001");
});
