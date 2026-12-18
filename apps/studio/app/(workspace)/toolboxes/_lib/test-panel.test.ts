import { expect, it } from "vitest";

import { formatBody, formatDate } from "./test-panel";

it("formats timestamps and keeps invalid values as-is", () => {
  expect(formatDate("not-a-date", "en-US")).toBe("not-a-date");
  expect(formatDate("2026-06-15T12:00:00.000Z", "en-US")).toContain("2026");
});

it("formats bodies as raw strings or indented JSON", () => {
  expect(formatBody("plain text")).toBe("plain text");
  expect(formatBody({ id: "123" })).toBe('{\n  "id": "123"\n}');
  expect(formatBody(undefined)).toBeUndefined();
  expect(formatBody(42)).toBe("42");
});
