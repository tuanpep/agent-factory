import { expect, it } from "vitest";

import { readParam, withQuery, writeParam } from "./list-search";

it("reads missing and empty params as undefined", () => {
  const params = new URLSearchParams("state=pending&q=");
  expect(readParam(params, "state")).toBe("pending");
  expect(readParam(params, "q")).toBeUndefined();
  expect(readParam(params, "missing")).toBeUndefined();
});

it("writes and clears params without dropping siblings", () => {
  const params = new URLSearchParams("kind=policy&category=ops");
  expect(writeParam(params, "category", "gov")).toBe(
    "kind=policy&category=gov",
  );
  expect(writeParam(params, "category", null)).toBe("kind=policy");
  expect(writeParam(params, "category", "")).toBe("kind=policy");
});

it("joins a pathname with an optional query", () => {
  expect(withQuery("/registry", "")).toBe("/registry");
  expect(withQuery("/registry", "kind=skill")).toBe("/registry?kind=skill");
});
