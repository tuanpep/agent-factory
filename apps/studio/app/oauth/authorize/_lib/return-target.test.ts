import { describe, expect, it } from "vitest";

import { returnTarget } from "./return-target";

describe("returnTarget", () => {
  it("keeps an https or loopback address exactly as the server sent it", () => {
    expect(returnTarget("https://app.example/cb?code=a%20b")).toEqual({
      href: "https://app.example/cb?code=a%20b",
      host: "app.example",
    });
    for (const host of ["localhost:5000", "127.0.0.1:5000", "[::1]:5000"])
      expect(returnTarget(`http://${host}/cb`, host)?.host).toBe(host);
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,x",
    "myapp://callback",
    "http://app.example/cb",
    "https://user@app.example/cb",
    "//app.example/cb",
    "/cb",
    "",
  ])("refuses %s", (value) => {
    expect(returnTarget(value)).toBeUndefined();
  });

  it("refuses a host other than the one the person was shown", () => {
    expect(
      returnTarget("https://evil.example/cb", "app.example"),
    ).toBeUndefined();
  });
});
