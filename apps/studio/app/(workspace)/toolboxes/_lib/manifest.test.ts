import { expect, it } from "vitest";

import {
  fieldErrorsFromMessage,
  filenameFromDisposition,
  parseManifestText,
} from "./manifest";

const valid = {
  apiVersion: "xone.dev/toolbox/v1",
  name: "orders",
  prefix: "orders",
  sources: [{ type: "native", tools: ["get_current_time"] }],
};

it("parses a valid JSON manifest with defaults", () => {
  const parsed = parseManifestText(JSON.stringify(valid));
  expect(parsed).toMatchObject({
    ok: true,
    manifest: {
      apiVersion: "xone.dev/toolbox/v1",
      name: "orders",
      prefix: "orders",
      title: "",
      description: "",
      category: "common",
      auth: [],
      tests: [],
    },
  });
});

it("maps manifest validation errors to dotted field paths", () => {
  const parsed = parseManifestText(
    JSON.stringify({
      apiVersion: "wrong",
      name: "Bad Name",
      prefix: "orders",
      extra: true,
    }),
  );
  expect(parsed.ok).toBe(false);
  if (parsed.ok || !("issues" in parsed)) throw new Error("expected issues");
  expect(Object.keys(parsed.issues).sort()).toEqual([
    "apiVersion",
    "extra",
    "name",
  ]);
});

it("reports empty and invalid JSON input", () => {
  expect(parseManifestText("   ")).toEqual({ ok: false, issue: "empty" });
  expect(parseManifestText("{")).toEqual({
    ok: false,
    issue: "invalidJson",
  });
});

it("recovers field paths from flattened server error messages", () => {
  expect(
    fieldErrorsFromMessage(
      "name: A toolbox named 'orders' already exists; sources.0.document: OpenAPI document 'x' was not provided",
    ),
  ).toEqual([
    {
      path: ["name"],
      message: "A toolbox named 'orders' already exists",
    },
    {
      path: ["sources", 0, "document"],
      message: "OpenAPI document 'x' was not provided",
    },
  ]);
  expect(fieldErrorsFromMessage("Send valid JSON")).toEqual([]);
});

it("reads the download filename from Content-Disposition", () => {
  expect(
    filenameFromDisposition('attachment; filename="orders.json"', "fallback"),
  ).toBe("orders.json");
  expect(filenameFromDisposition("attachment; filename=orders.yaml", "x")).toBe(
    "orders.yaml",
  );
  expect(filenameFromDisposition(null, "fallback.json")).toBe("fallback.json");
});
