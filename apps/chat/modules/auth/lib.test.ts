// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  errorMessage,
  isAuthEndpoint,
  loginPath,
  mfaChallengeOf,
  recoveryCodesText,
  responseErrorCode,
  safeNext,
  shouldRedirectToLogin,
  validateLogin,
  validateMfaCode,
  validateMfaVerify,
  validateReauth,
} from "./lib";

describe("safeNext", () => {
  it("keeps relative same-site paths with query and hash", () => {
    expect(safeNext("/?chat=session_1")).toBe("/?chat=session_1");
    expect(safeNext("/?view=runs#top")).toBe("/?view=runs#top");
    expect(safeNext("/")).toBe("/");
  });

  it("rejects external, protocol-relative, backslash and malformed paths", () => {
    expect(safeNext("//evil.example/path")).toBe("/");
    expect(safeNext("/\\evil.example")).toBe("/");
    expect(safeNext("https://evil.example/path")).toBe("/");
    expect(safeNext("javascript:alert(1)")).toBe("/");
    expect(safeNext("/a\\b")).toBe("/");
    expect(safeNext(undefined)).toBe("/");
    expect(safeNext("")).toBe("/");
  });

  it("rejects control characters", () => {
    expect(safeNext("/\nnext")).toBe("/");
    expect(safeNext("/next\t")).toBe("/");
    expect(safeNext("/next\u0000")).toBe("/");
    expect(safeNext("/next\u007f")).toBe("/");
  });

  it("rejects login loops after normalizing the path", () => {
    expect(safeNext("/login")).toBe("/");
    expect(safeNext("/login?next=/")).toBe("/");
    expect(safeNext("/login/")).toBe("/");
    expect(safeNext("/login#signin")).toBe("/");
    expect(safeNext("/foo/../login")).toBe("/");
  });

  it("uses a caller fallback and accepts a custom path", () => {
    expect(safeNext("/?view=runs", "/fallback")).toBe("/?view=runs");
    expect(safeNext("//evil.example", "/fallback")).toBe("/fallback");
  });
});

describe("loginPath", () => {
  it("encodes a safe next target", () => {
    expect(loginPath("/?chat=session_1")).toBe(
      "/login?next=%2F%3Fchat%3Dsession_1",
    );
    expect(loginPath("/")).toBe("/login?next=%2F");
  });

  it("omits an invalid or missing next target", () => {
    expect(loginPath("//evil.example")).toBe("/login");
    expect(loginPath(undefined)).toBe("/login");
    expect(loginPath(null)).toBe("/login");
  });
});

describe("shouldRedirectToLogin", () => {
  it("redirects other API calls that answer 401", () => {
    expect(
      shouldRedirectToLogin({
        status: 401,
        url: "/api/agents",
        pathname: "/",
      }),
    ).toBe(true);
  });

  it("ignores non-401 answers and auth endpoints", () => {
    expect(
      shouldRedirectToLogin({
        status: 403,
        url: "/api/agents",
        pathname: "/",
      }),
    ).toBe(false);
    expect(
      shouldRedirectToLogin({
        status: 401,
        url: "/api/auth/login",
        pathname: "/login",
      }),
    ).toBe(false);
    expect(
      shouldRedirectToLogin({
        status: 401,
        url: "/api/auth/me",
        pathname: "/",
      }),
    ).toBe(false);
    expect(
      shouldRedirectToLogin({
        status: 401,
        url: "http://localhost:3000/api/auth/me?x=1",
        pathname: "/",
      }),
    ).toBe(false);
  });

  it("does not redirect again on the login route", () => {
    expect(
      shouldRedirectToLogin({
        status: 401,
        url: "/api/agents",
        pathname: "/login",
      }),
    ).toBe(false);
    expect(
      shouldRedirectToLogin({
        status: 401,
        url: "/api/agents",
        pathname: "/login/",
      }),
    ).toBe(false);
  });

  it("recognizes login, reauth and MFA endpoints as auth endpoints", () => {
    expect(isAuthEndpoint("/api/auth/login")).toBe(true);
    expect(isAuthEndpoint("/api/auth/me?next=1")).toBe(true);
    expect(isAuthEndpoint("http://localhost:3000/api/auth/me")).toBe(true);
    expect(isAuthEndpoint("/api/auth/reauth")).toBe(true);
    expect(isAuthEndpoint("/api/auth/mfa/confirm")).toBe(true);
    expect(isAuthEndpoint("/api/auth/passkeys/mfa/verify")).toBe(true);
    expect(isAuthEndpoint("/api/agents")).toBe(false);
  });
});

describe("responseErrorCode", () => {
  it("reads the error code and leaves the body readable", async () => {
    const response = new Response(
      JSON.stringify({
        error: { code: "reauth_required", message: "Confirm" },
      }),
      { status: 401 },
    );
    expect(await responseErrorCode(response)).toBe("reauth_required");
    expect(await response.json()).toMatchObject({
      error: { code: "reauth_required" },
    });
  });

  it("ignores non-JSON and malformed bodies", async () => {
    expect(await responseErrorCode(new Response("nope", { status: 500 }))).toBe(
      undefined,
    );
    expect(
      await responseErrorCode(
        new Response(JSON.stringify({ error: { code: "nope" } }), {
          status: 400,
        }),
      ),
    ).toBe(undefined);
  });
});

describe("MFA input validation", () => {
  it("reads a query challenge and rejects blanks", () => {
    expect(mfaChallengeOf(" abc ")).toBe("abc");
    expect(mfaChallengeOf("   ")).toBe(undefined);
    expect(mfaChallengeOf(null)).toBe(undefined);
  });

  it("trims codes and requires non-empty values", () => {
    expect(validateMfaCode(" 123456 ")).toEqual({
      input: { code: "123456" },
    });
    expect(validateMfaCode("   ")).toEqual({ issues: { code: "required" } });
    expect(validateMfaVerify("challenge", " 654321 ")).toEqual({
      input: { challenge: "challenge", code: "654321" },
    });
    expect(validateMfaVerify("challenge", "")).toEqual({
      issues: { code: "required" },
    });
  });

  it("validates re-authentication with an optional trimmed code", () => {
    expect(validateReauth({ password: "secret", code: " 123456 " })).toEqual({
      input: { password: "secret", code: "123456" },
    });
    expect(validateReauth({ password: "secret", code: "  " })).toEqual({
      input: { password: "secret" },
    });
    expect(validateReauth({ password: "", code: "123456" })).toEqual({
      issues: { password: "required" },
    });
  });

  it("formats recovery codes one per line", () => {
    expect(recoveryCodesText(["aaaa-bbbb", "cccc-dddd"])).toBe(
      "aaaa-bbbb\ncccc-dddd\n",
    );
  });

  it("extracts a readable message from unknown errors", () => {
    expect(errorMessage(new Error("offline"))).toBe("offline");
    expect(errorMessage({ message: "denied" })).toBe("denied");
    expect(errorMessage("x")).toBe("x");
  });
});

describe("validateLogin", () => {
  it("trims the email and keeps the password", () => {
    expect(
      validateLogin({ email: "  admin@example.com ", password: " secret " }),
    ).toEqual({
      input: { email: "admin@example.com", password: " secret " },
    });
  });

  it("reports missing fields from the contracts schema", () => {
    const empty = validateLogin({ email: "   ", password: "" });
    expect(empty).toEqual({
      issues: { email: "required", password: "required" },
    });
    const noPassword = validateLogin({
      email: "admin@example.com",
      password: "",
    });
    expect(noPassword).toEqual({ issues: { password: "required" } });
  });
});
