import { expect, it } from "vitest";

import {
  isAuthEndpoint,
  isUnauthorized,
  loginPath,
  safeNext,
  validateLogin,
  validatePasswordChange,
} from "./auth";

it("accepts only relative same-site next paths", () => {
  expect(safeNext("/toolboxes/tbx_1?tab=versions")).toBe(
    "/toolboxes/tbx_1?tab=versions",
  );
  expect(safeNext("/agents#tools")).toBe("/agents#tools");
  expect(safeNext("//evil.example/path")).toBe("/");
  expect(safeNext("/\\evil.example")).toBe("/");
  expect(safeNext("https://evil.example/path")).toBe("/");
  expect(safeNext("javascript:alert(1)")).toBe("/");
  expect(safeNext("/login?next=/")).toBe("/");
  expect(safeNext(undefined)).toBe("/");
  expect(safeNext("/secrets", "/fallback")).toBe("/secrets");
});

it("builds login paths with an encoded safe next target", () => {
  expect(loginPath("/toolboxes/tbx_1?tab=versions")).toBe(
    "/login?next=%2Ftoolboxes%2Ftbx_1%3Ftab%3Dversions",
  );
  expect(loginPath("//evil.example")).toBe("/login");
  expect(loginPath(undefined)).toBe("/login");
});

it("recognizes auth endpoints and 401 failures", () => {
  expect(isAuthEndpoint("/api/auth/login")).toBe(true);
  expect(isAuthEndpoint("/api/auth/me?next=1")).toBe(true);
  expect(isAuthEndpoint("/api/auth/password")).toBe(true);
  expect(isAuthEndpoint("http://localhost:3002/api/auth/me")).toBe(true);
  expect(isAuthEndpoint("/api/toolboxes")).toBe(false);
  expect(isUnauthorized({ status: 401 })).toBe(true);
  expect(isUnauthorized({ status: 403 })).toBe(false);
  expect(isUnauthorized(new Error("network"))).toBe(false);
  expect(isUnauthorized(undefined)).toBe(false);
});

it("validates login fields with the contracts schema", () => {
  const valid = validateLogin({ email: "  a@example.test ", password: "pw" });
  expect(valid).toEqual({
    input: { email: "a@example.test", password: "pw" },
  });
  const invalid = validateLogin({ email: " ", password: "" });
  expect(invalid).toHaveProperty("issues");
  if ("issues" in invalid) {
    expect(invalid.issues).toHaveProperty("email");
    expect(invalid.issues).toHaveProperty("password");
  }
});

it("validates password change fields with the contracts schema", () => {
  const valid = validatePasswordChange({
    currentPassword: "old-password",
    newPassword: "new-password-123",
  });
  expect(valid).toEqual({
    input: {
      currentPassword: "old-password",
      newPassword: "new-password-123",
    },
  });
  const invalid = validatePasswordChange({
    currentPassword: "",
    newPassword: "too-short",
  });
  expect(invalid).toHaveProperty("issues");
  if ("issues" in invalid) {
    expect(invalid.issues).toHaveProperty("currentPassword");
    expect(invalid.issues).toHaveProperty("newPassword");
  }
});
