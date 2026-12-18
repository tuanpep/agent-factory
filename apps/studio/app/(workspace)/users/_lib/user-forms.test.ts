import { expect, it } from "vitest";

import {
  updateUserChanged,
  validateCreateUser,
  validateResetPassword,
  validateUpdateUser,
} from "./user-forms";

const PASSWORD = "correct-horse-12";

it("validates a new user with trimmed email and name", () => {
  expect(
    validateCreateUser({
      email: "  alice@example.test ",
      name: " Alice ",
      role: "contributor",
      password: PASSWORD,
    }),
  ).toEqual({
    input: {
      email: "alice@example.test",
      name: "Alice",
      role: "contributor",
      password: PASSWORD,
    },
  });
});

it("reports every invalid create field", () => {
  const invalid = validateCreateUser({
    email: " ",
    name: "",
    role: "owner",
    password: "short",
  });
  expect(invalid).toHaveProperty("issues");
  if ("issues" in invalid) {
    expect(Object.keys(invalid.issues).sort()).toEqual([
      "email",
      "name",
      "password",
      "role",
    ]);
  }
});

it("validates edits and detects meaningful changes", () => {
  const user = { name: "Alice", role: "admin", disabled: false } as const;
  expect(
    updateUserChanged(user, {
      name: " Alice ",
      role: "admin",
      disabled: false,
    }),
  ).toBe(false);
  expect(
    updateUserChanged(user, {
      name: "Alice",
      role: "contributor",
      disabled: false,
    }),
  ).toBe(true);
  expect(
    updateUserChanged(user, {
      name: "Alice",
      role: "admin",
      disabled: true,
    }),
  ).toBe(true);
  expect(
    validateUpdateUser({ name: " Bob ", role: "contributor", disabled: true }),
  ).toEqual({
    input: { name: "Bob", role: "contributor", disabled: true },
  });

  const invalid = validateUpdateUser({
    name: " ",
    role: "owner",
    disabled: false,
  });
  if ("issues" in invalid) {
    expect(Object.keys(invalid.issues).sort()).toEqual(["name", "role"]);
  } else {
    throw new Error("Expected update validation issues");
  }
});

it("requires a reset password of at least 12 characters", () => {
  expect(validateResetPassword({ password: PASSWORD })).toEqual({
    input: { password: PASSWORD },
  });
  const invalid = validateResetPassword({ password: "too-short" });
  if ("issues" in invalid) {
    expect(invalid.issues).toHaveProperty("password");
  } else {
    throw new Error("Expected reset validation issues");
  }
});
