import { expect, it } from "vitest";

import {
  isAuthEndpoint,
  isUnauthorized,
  loginPath,
  mfaChallengeOf,
  responseErrorCode,
  safeNext,
  validateLogin,
  validateLoginEmail,
  validateMfaVerify,
  validateReauth,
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

it("refuses next paths that collapse into another host", () => {
  for (const value of [
    "/.//evil.example",
    "/a/..//evil.example",
    "/%2e//evil.example",
  ])
    expect(safeNext(value)).toBe("/");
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
  expect(isAuthEndpoint("http://localhost:3002/api/auth/me")).toBe(true);
  expect(isAuthEndpoint("/api/auth/reauth")).toBe(true);
  expect(isAuthEndpoint("/api/auth/mfa/confirm")).toBe(true);
  expect(isAuthEndpoint("/api/auth/passkeys/register")).toBe(true);
  expect(isAuthEndpoint("/api/toolboxes")).toBe(false);
  expect(isUnauthorized({ status: 401 })).toBe(true);
  expect(isUnauthorized({ status: 403 })).toBe(false);
  expect(isUnauthorized(new Error("network"))).toBe(false);
  expect(isUnauthorized(undefined)).toBe(false);
});

it("reads the error code from a failed response", async () => {
  const response = new Response(
    JSON.stringify({ error: { code: "reauth_required", message: "Confirm" } }),
    { status: 401 },
  );
  expect(await responseErrorCode(response)).toBe("reauth_required");
  expect(await response.json()).toMatchObject({
    error: { code: "reauth_required" },
  });
  expect(await responseErrorCode(new Response("nope", { status: 500 }))).toBe(
    undefined,
  );
});

it("reads a challenge from the query string", () => {
  expect(mfaChallengeOf(" abc ")).toBe("abc");
  expect(mfaChallengeOf("   ")).toBe(undefined);
  expect(mfaChallengeOf(null)).toBe(undefined);
});

it("validates MFA and re-authentication forms", () => {
  expect(validateMfaVerify("challenge", " 123456 ")).toEqual({
    input: { challenge: "challenge", code: "123456" },
  });
  expect(validateMfaVerify("challenge", "   ")).toHaveProperty("issues.code");
  expect(validateReauth({ password: "secret", code: " 123456 " })).toEqual({
    input: { password: "secret", code: "123456" },
  });
  expect(validateReauth({ password: "secret", code: "  " })).toEqual({
    input: { password: "secret" },
  });
  expect(validateReauth({ password: "", code: "" })).toHaveProperty(
    "issues.password",
  );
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

it("requires an email before the password step", () => {
  expect(validateLoginEmail("  a@example.test ")).toEqual({
    email: "a@example.test",
  });
  expect(validateLoginEmail(" ")).toEqual({ issues: { email: "Required" } });
});
