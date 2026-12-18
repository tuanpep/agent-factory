import { expect, it } from "vitest";

import { validateSecretName, validateSecretPut } from "./secret-form";

it("validates secret names with the contracts schema", () => {
  expect(validateSecretName(" ORDERS_TOKEN ")).toEqual({
    name: "ORDERS_TOKEN",
  });
  expect(validateSecretName("orders-token")).toEqual({
    issues: { name: "Use a secret name such as ORDERS_TOKEN" },
  });
  expect(validateSecretName("")).toHaveProperty("issues");
});

it("validates an upsert against the name and value schemas", () => {
  const value = "  super-secret-value  ";
  expect(validateSecretPut({ name: " ORDERS_TOKEN ", value })).toEqual({
    name: "ORDERS_TOKEN",
    input: { value },
  });
  expect(
    validateSecretPut({ name: "ORDERS_TOKEN", value: "12345678" }),
  ).toEqual({
    name: "ORDERS_TOKEN",
    input: { value: "12345678" },
  });

  const both = validateSecretPut({ name: "orders", value: "short" });
  expect(both).toEqual({
    issues: {
      name: "Use a secret name such as ORDERS_TOKEN",
      value: "Use a secret value of at least 8 characters",
    },
  });
});

it("rejects whitespace-only, oversized and control-character values", () => {
  const whitespace = validateSecretPut({
    name: "ORDERS_TOKEN",
    value: "        ",
  });
  if ("issues" in whitespace) {
    expect(whitespace.issues.value).toBe(
      "Use a secret value that is not only whitespace",
    );
  } else {
    throw new Error("Expected whitespace validation issue");
  }

  const control = validateSecretPut({
    name: "ORDERS_TOKEN",
    value: "abc\u0007defgh",
  });
  if ("issues" in control) {
    expect(control.issues.value).toBe(
      "Use a secret value without control characters",
    );
  } else {
    throw new Error("Expected control-character validation issue");
  }

  const oversized = validateSecretPut({
    name: "ORDERS_TOKEN",
    value: "x".repeat(8193),
  });
  if ("issues" in oversized) {
    expect(oversized.issues.value).toBe(
      "Use a secret value of at most 8192 characters",
    );
  } else {
    throw new Error("Expected oversized validation issue");
  }
});
