import { describe, expect, test } from "bun:test"

import { NextPath } from "../src/next-path"

describe("NextPath.safe", () => {
  test("keeps same-site paths with their query and hash", () => {
    for (const value of ["/", "/agents", "/?chat=session_1", "/agents?tab=runs#top", "/a/../b", "/x?to=//host"])
      expect(NextPath.safe(value)).toBe(value === "/a/../b" ? "/b" : value)
  })

  test("refuses anything that could leave the site or loop on the login page", () => {
    for (const value of [
      undefined,
      null,
      "",
      "agents",
      "//evil.example",
      "/\\evil.example",
      "/a\\b",
      "https://evil.example",
      "javascript:alert(1)",
      "/\n/evil.example",
      "/next\u0000",
      "/next\u007f",
      "/.//evil.example",
      "/..//evil.example",
      "/%2e//evil.example",
      "/a/..//evil.example",
      "/login",
      "/login?next=/",
      "/login/",
      "/foo/../login",
    ]) {
      expect(NextPath.safe(value), JSON.stringify(value)).toBe("/")
      expect(NextPath.safe(value, ""), JSON.stringify(value)).toBe("")
    }
  })
})
