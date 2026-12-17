import { expect, it } from "vitest";

import { createUserInput, resetPasswordInput, updateUserInput } from "./lib";

it("validates create-user input with trimmed email and name", () => {
  const valid = createUserInput({
    email: " new@example.test ",
    name: " New User ",
    role: "contributor",
    password: "contributor-password-123",
  });
  expect(valid).toEqual({
    input: {
      email: "new@example.test",
      name: "New User",
      role: "contributor",
      password: "contributor-password-123",
    },
  });
  const short = createUserInput({
    email: "new@example.test",
    name: "New User",
    role: "contributor",
    password: "short",
  });
  expect(short).toHaveProperty("issues");
  if ("issues" in short) expect(short.issues).toHaveProperty("password");
});

it("validates update and reset-password input", () => {
  expect(
    updateUserInput({ name: " Renamed ", role: "admin", disabled: true }),
  ).toEqual({ input: { name: "Renamed", role: "admin", disabled: true } });
  const blank = updateUserInput({ name: " ", role: "admin", disabled: false });
  expect(blank).toHaveProperty("issues");
  if ("issues" in blank) expect(blank.issues).toHaveProperty("name");
  expect(resetPasswordInput("reset-password-456")).toEqual({
    input: { password: "reset-password-456" },
  });
  const shortReset = resetPasswordInput("short");
  expect(shortReset).toHaveProperty("issues");
  if ("issues" in shortReset)
    expect(shortReset.issues).toHaveProperty("password");
});
