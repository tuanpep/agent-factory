import { expect, it } from "vitest";

import {
  updateUserChanged,
  validateCreateUser,
  validateUpdateUser,
} from "./user-forms";

it("validates a new user invite with trimmed email and name", () => {
  expect(
    validateCreateUser({
      email: "  alice@example.test ",
      name: " Alice ",
      role: "contributor",
    }),
  ).toEqual({
    input: {
      email: "alice@example.test",
      name: "Alice",
      role: "contributor",
    },
  });
});

it("reports every invalid create field", () => {
  const invalid = validateCreateUser({
    email: " ",
    name: "",
    role: "owner",
  });
  expect(invalid).toHaveProperty("issues");
  if ("issues" in invalid) {
    expect(Object.keys(invalid.issues).sort()).toEqual([
      "email",
      "name",
      "role",
    ]);
  }
});

it("validates edits and detects meaningful changes", () => {
  const user = {
    name: "Alice",
    role: "admin",
    disabled: false,
    approver: true,
  } as const;
  expect(
    updateUserChanged(user, {
      name: " Alice ",
      role: "admin",
      disabled: false,
      approver: true,
    }),
  ).toBe(false);
  expect(
    updateUserChanged(user, {
      name: "Alice",
      role: "contributor",
      disabled: false,
      approver: true,
    }),
  ).toBe(true);
  expect(
    updateUserChanged(user, {
      name: "Alice",
      role: "admin",
      disabled: true,
      approver: true,
    }),
  ).toBe(true);
  expect(
    validateUpdateUser({
      name: " Bob ",
      role: "contributor",
      disabled: true,
      approver: true,
    }),
  ).toEqual({
    input: {
      name: "Bob",
      role: "contributor",
      disabled: true,
      approver: true,
    },
  });

  const invalid = validateUpdateUser({
    name: " ",
    role: "owner",
    disabled: false,
    approver: false,
  });
  if ("issues" in invalid) {
    expect(Object.keys(invalid.issues).sort()).toEqual(["name", "role"]);
  } else {
    throw new Error("Expected update validation issues");
  }
});
