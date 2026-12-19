import { expect, it } from "vitest";

import {
  recoveryCodesText,
  validateMfaCode,
  validatePasskeyName,
} from "./security-form";

it("validates passkey names", () => {
  expect(validatePasskeyName("  Laptop  ")).toEqual({ input: "Laptop" });
  expect(validatePasskeyName("   ")).toEqual({ issue: "required" });
  expect(validatePasskeyName("x".repeat(101))).toEqual({ issue: "required" });
});

it("validates authentication codes", () => {
  expect(validateMfaCode(" 123456 ")).toEqual({ input: { code: "123456" } });
  expect(validateMfaCode("   ")).toEqual({ issue: "required" });
});

it("formats recovery codes one per line", () => {
  expect(recoveryCodesText(["aaaa-bbbb", "cccc-dddd"])).toBe(
    "aaaa-bbbb\ncccc-dddd\n",
  );
});
