import { expect, it } from "vitest";

import { formatBody } from "./test-panel";

it("formats bodies as raw strings or indented JSON", () => {
  expect(formatBody("plain text")).toBe("plain text");
  expect(formatBody({ id: "123" })).toBe('{\n  "id": "123"\n}');
  expect(formatBody(undefined)).toBeUndefined();
  expect(formatBody(42)).toBe("42");
});
