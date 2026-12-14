import { expect, test } from "vitest";

import { resolveAppearance } from "./config";

test("falls back to compact density and system motion", () => {
  expect(resolveAppearance({})).toEqual({
    density: "compact",
    motion: "system",
  });
  expect(resolveAppearance({ density: "huge", motion: "fast" })).toEqual({
    density: "compact",
    motion: "system",
  });
});

test("keeps saved values", () => {
  expect(
    resolveAppearance({ density: "comfortable", motion: "reduce" }),
  ).toEqual({ density: "comfortable", motion: "reduce" });
});
