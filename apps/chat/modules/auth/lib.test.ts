// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  isAuthEndpoint,
  loginPath,
  safeNext,
  shouldRedirectToLogin,
  validateLogin,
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

  it("recognizes only login and session endpoints as auth endpoints", () => {
    expect(isAuthEndpoint("/api/auth/login")).toBe(true);
    expect(isAuthEndpoint("/api/auth/me?next=1")).toBe(true);
    expect(isAuthEndpoint("http://localhost:3000/api/auth/me")).toBe(true);
    expect(isAuthEndpoint("/api/agents")).toBe(false);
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
