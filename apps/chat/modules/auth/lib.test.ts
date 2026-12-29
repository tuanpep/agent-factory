// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  captureLinkToken,
  errorMessage,
  isAuthEndpoint,
  loginPath,
  mfaChallengeOf,
  recoveryCodesText,
  responseErrorCode,
  safeNext,
  shouldRedirectToLogin,
  tokenFromLink,
  validateForgotPassword,
  validateLogin,
  validateLoginEmail,
  validateMfaCode,
  validateMfaVerify,
  validatePasswordSetup,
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

  it("rejects paths that collapse into another host", () => {
    for (const value of [
      "/.//evil.example",
      "/a/..//evil.example",
      "/%2e//evil.example",
    ])
      expect(safeNext(value)).toBe("/");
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

describe("validateLoginEmail", () => {
  it("trims a present email and rejects a blank one", () => {
    expect(validateLoginEmail("  admin@example.com ")).toEqual({
      email: "admin@example.com",
    });
    expect(validateLoginEmail("   ")).toEqual({
      issues: { email: "required" },
    });
  });
});

describe("tokenFromLink", () => {
  const base = "/accept-invite";

  it("reads the token from the path, query or fragment", () => {
    expect(
      tokenFromLink(
        { pathname: `${base}/raw-token`, search: "", hash: "" },
        base,
      ),
    ).toBe("raw-token");
    expect(
      tokenFromLink(
        { pathname: base, search: "?token=query-token", hash: "" },
        base,
      ),
    ).toBe("query-token");
    expect(
      tokenFromLink(
        { pathname: base, search: "", hash: "#token=hash-token" },
        base,
      ),
    ).toBe("hash-token");
    expect(
      tokenFromLink({ pathname: base, search: "", hash: "#raw-hash" }, base),
    ).toBe("raw-hash");
  });

  it("decodes path and raw fragment tokens", () => {
    expect(
      tokenFromLink(
        { pathname: `${base}/token%2Bvalue`, search: "", hash: "" },
        base,
      ),
    ).toBe("token+value");
    expect(
      tokenFromLink(
        { pathname: base, search: "", hash: "#token%2Bvalue" },
        base,
      ),
    ).toBe("token+value");
    expect(
      tokenFromLink(
        { pathname: base, search: "?token=query%2Bvalue", hash: "" },
        base,
      ),
    ).toBe("query+value");
  });

  it("prefers an explicit path token and rejects unrelated paths", () => {
    expect(
      tokenFromLink(
        { pathname: "/other", search: "?token=query", hash: "#token=hash" },
        base,
        "explicit",
      ),
    ).toBe("explicit");
    expect(
      tokenFromLink(
        { pathname: `${base}/one/more`, search: "", hash: "" },
        base,
      ),
    ).toBeNull();
    expect(
      tokenFromLink(
        { pathname: "/accept-invite-extra/token", search: "", hash: "" },
        base,
      ),
    ).toBeNull();
    expect(
      tokenFromLink({ pathname: base, search: "", hash: "#" }, base),
    ).toBeNull();
    expect(
      tokenFromLink(
        { pathname: base, search: "?token=", hash: "#token=" },
        base,
      ),
    ).toBeNull();
  });
});

describe("captureLinkToken", () => {
  function fakeBrowser(initialUrl: string) {
    const location = { pathname: "/", search: "", hash: "" };
    const apply = (url: string) => {
      const parsed = new URL(url, "http://chat.invalid");
      location.pathname = parsed.pathname;
      location.search = parsed.search;
      location.hash = parsed.hash;
    };
    apply(initialUrl);
    const replaced: Array<{ url: string; state: unknown }> = [];
    const history = {
      state: { marker: 1 },
      replaceState(state: unknown, _unused: string, url?: string | URL | null) {
        const next = String(url ?? "");
        replaced.push({ url: next, state });
        if (next) apply(next);
      },
    };
    return { location, history, replaced };
  }

  it("reads the token once, strips the URL and keeps it across effect reruns", () => {
    const browser = fakeBrowser("/accept-invite?token=query-token#other");
    const captured = { current: undefined as string | null | undefined };

    expect(
      captureLinkToken(
        captured,
        browser.location,
        browser.history,
        "/accept-invite",
      ),
    ).toBe("query-token");
    expect(browser.replaced).toEqual([
      { url: "/accept-invite", state: { marker: 1 } },
    ]);

    // React Strict Mode runs the effect setup again after the URL is stripped.
    expect(
      captureLinkToken(
        captured,
        browser.location,
        browser.history,
        "/accept-invite",
      ),
    ).toBe("query-token");
    expect(browser.replaced).toHaveLength(1);
  });

  it("keeps fragment and path tokens after stripping", () => {
    const fragment = fakeBrowser("/reset-password#token=hash-token");
    const fragmentCaptured = {
      current: undefined as string | null | undefined,
    };
    expect(
      captureLinkToken(
        fragmentCaptured,
        fragment.location,
        fragment.history,
        "/reset-password",
      ),
    ).toBe("hash-token");
    expect(fragment.replaced[0]?.url).toBe("/reset-password");
    expect(
      captureLinkToken(
        fragmentCaptured,
        fragment.location,
        fragment.history,
        "/reset-password",
      ),
    ).toBe("hash-token");

    const path = fakeBrowser("/accept-invite/path-token");
    const pathCaptured = { current: undefined as string | null | undefined };
    expect(
      captureLinkToken(
        pathCaptured,
        path.location,
        path.history,
        "/accept-invite",
        "path-token",
      ),
    ).toBe("path-token");
    expect(path.replaced[0]?.url).toBe("/accept-invite");
    expect(
      captureLinkToken(
        pathCaptured,
        path.location,
        path.history,
        "/accept-invite",
        "path-token",
      ),
    ).toBe("path-token");
  });

  it("remembers a missing token rather than rereading later", () => {
    const browser = fakeBrowser("/accept-invite");
    const captured = { current: undefined as string | null | undefined };
    expect(
      captureLinkToken(
        captured,
        browser.location,
        browser.history,
        "/accept-invite",
      ),
    ).toBeNull();
    browser.location.search = "?token=late-token";
    expect(
      captureLinkToken(
        captured,
        browser.location,
        browser.history,
        "/accept-invite",
      ),
    ).toBeNull();
  });
});

describe("validatePasswordSetup", () => {
  it("accepts a token with a 12 to 256 character password", () => {
    expect(
      validatePasswordSetup({
        token: " token ",
        password: " long-enough-password ",
        confirmPassword: " long-enough-password ",
      }),
    ).toEqual({
      input: { token: "token", password: " long-enough-password " },
    });
  });

  it("reports missing, short, long and mismatched fields", () => {
    expect(
      validatePasswordSetup({
        token: null,
        password: "",
        confirmPassword: "",
      }),
    ).toEqual({
      issues: {
        token: "missing",
        password: "missing",
        confirmPassword: "missing",
      },
    });
    expect(
      validatePasswordSetup({
        token: "token",
        password: "short",
        confirmPassword: "short",
      }),
    ).toEqual({ issues: { password: "tooShort" } });
    expect(
      validatePasswordSetup({
        token: "token",
        password: "x".repeat(257),
        confirmPassword: "x".repeat(257),
      }),
    ).toEqual({ issues: { password: "tooLong" } });
    expect(
      validatePasswordSetup({
        token: "token",
        password: "long-enough-password",
        confirmPassword: "different-password",
      }),
    ).toEqual({ issues: { confirmPassword: "mismatch" } });
  });
});

describe("validateForgotPassword", () => {
  it("trims the email and requires a value", () => {
    expect(validateForgotPassword({ email: " user@example.com " })).toEqual({
      input: { email: "user@example.com" },
    });
    expect(validateForgotPassword({ email: "   " })).toEqual({
      issues: { email: "required" },
    });
  });
});
