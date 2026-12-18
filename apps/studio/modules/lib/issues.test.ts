import { expect, it } from "vitest";

import {
  choices,
  fieldLabel,
  issueAt,
  issueRows,
  pathLabels,
  toIssues,
} from "./issues";

it("turns nested array paths into dotted issue keys", () => {
  const issues = toIssues([
    {
      path: ["sources", 0, "operations", 1, "path"],
      message: "Path must start with /",
    },
    { path: ["name"], message: "Required" },
  ]);
  expect(issues).toEqual({
    "sources.0.operations.1.path": "Path must start with /",
    name: "Required",
  });
  expect(issueAt(issues, "sources.0")).toBe("Path must start with /");
  expect(issueAt(issues, "sources.0.operations.1.path")).toBe(
    "Path must start with /",
  );
  expect(issueAt(issues, "missing")).toBeUndefined();
});

it("labels nested array paths for a field issue summary", () => {
  expect(pathLabels("sources.0.operations.1.path")).toEqual([
    "Sources",
    "#1",
    "Operations",
    "#2",
    "Path",
  ]);
  expect(fieldLabel("sources.0.operations.1.path")).toBe(
    "Sources → #1 → Operations → #2 → Path",
  );
  expect(
    fieldLabel("sources.0.operations.1.path", {
      items: {
        "sources.0": "Orders API",
        "sources.0.operations.1": "Get order",
      },
    }),
  ).toBe("Sources → Orders API → Operations → Get order → Path");
});

it("humanizes unknown fields and accepts label overrides", () => {
  expect(fieldLabel("expectedDraftVersion")).toBe("Draft version");
  expect(fieldLabel("maxResponseBytes")).toBe("Max response bytes");
  expect(fieldLabel("limits.someNewLimit")).toBe("Limits → Some new limit");
  expect(fieldLabel("name", { labels: { name: "Tên" } })).toBe("Tên");
  expect(issueRows({ "sources.0.operations.1.path": "Bad path" }, {})).toEqual([
    {
      path: "sources.0.operations.1.path",
      label: "Sources → #1 → Operations → #2 → Path",
      message: "Bad path",
    },
  ]);
});

it("keeps selected reference choices without a matching item", () => {
  expect(choices([{ id: "a", name: "Alpha" }], ["a", "missing"])).toEqual([
    { value: "a", label: "Alpha" },
    { value: "missing", label: "missing" },
  ]);
});
