import { expect, it } from "vitest";

import { parseToolboxTab, validationTabCounts } from "./tabs";

it("parses known tabs and falls back to General", () => {
  expect(parseToolboxTab("auth")).toBe("auth");
  expect(parseToolboxTab("sources")).toBe("sources");
  expect(parseToolboxTab("versions")).toBe("versions");
  expect(parseToolboxTab("changes")).toBe("changes");
  expect(parseToolboxTab("settings")).toBe("settings");
  expect(parseToolboxTab("unknown")).toBe("general");
  expect(parseToolboxTab(null)).toBe("general");
  expect(parseToolboxTab(undefined)).toBe("general");
});

it("counts validation errors by owning tab", () => {
  expect(
    validationTabCounts([
      { path: ["prefix"] },
      { path: ["name"] },
      { path: ["auth", 0, "hosts", 0] },
      { path: ["tests", 0, "operation"] },
      { path: ["sources", 0, "baseUrl"] },
      { path: ["sources", 0, "credentials", 0, "host"] },
      { path: ["sources", 0, "operations", 1, "path"] },
      { path: ["sources", 1, "operations", 0, "name"] },
    ]),
  ).toEqual({ general: 2, auth: 1, test: 1, sources: 2, operations: 2 });
  expect(validationTabCounts([])).toEqual({});
});
