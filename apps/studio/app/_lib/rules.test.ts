import { expect, it } from "vitest";

import { ruleLabel, toRows, toRuleset } from "./rules";

it("keeps rules and their order through the editor", () => {
  const rules = {
    "*": "allow",
    write_file: { "*": "ask", "report*.md": "allow", "secret.txt": "deny" },
  } as const;
  expect(toRuleset(toRows(rules))).toEqual({ rules });
  expect(Object.keys(toRows(rules))).toHaveLength(4);
});

it("preserves row order within one tool across repeated conversions", () => {
  const rows = [
    { tool: "write_file", pattern: "a.md", action: "allow" as const },
    { tool: "write_file", pattern: "b.md", action: "ask" as const },
    { tool: "write_file", pattern: "c.md", action: "deny" as const },
  ];
  const result = toRuleset(rows);
  expect(result).toEqual({
    rules: {
      write_file: { "a.md": "allow", "b.md": "ask", "c.md": "deny" },
    },
  });
  if ("rules" in result) {
    expect(Object.keys(result.rules.write_file as object)).toEqual([
      "a.md",
      "b.md",
      "c.md",
    ]);
    expect(toRows(result.rules)).toEqual(rows);
  }
});

it("treats an empty pattern as everything next to other patterns", () => {
  expect(
    toRuleset([
      { tool: "write_file", pattern: "", action: "ask" },
      { tool: "write_file", pattern: "a.md", action: "allow" },
    ]),
  ).toEqual({ rules: { write_file: { "*": "ask", "a.md": "allow" } } });
});

it("keeps a lone whole-tool rule as a plain action", () => {
  expect(
    toRuleset([{ tool: " write_file ", pattern: " ", action: "allow" }]),
  ).toEqual({ rules: { write_file: "allow" } });
});

it("refuses a row without a tool and two rows for the same thing", () => {
  expect(toRuleset([{ tool: " ", pattern: "", action: "ask" }])).toEqual({
    error: "tool",
  });
  expect(
    toRuleset([
      { tool: "a", pattern: "", action: "ask" },
      { tool: "a", pattern: "*", action: "deny" },
    ]),
  ).toEqual({ error: "duplicate" });
});

it("builds readable rule names", () => {
  expect(
    ruleLabel({ tool: " write_file ", pattern: "*.md", action: "ask" }, "x"),
  ).toBe("write_file (*.md)");
  expect(ruleLabel({ tool: " ", pattern: "", action: "ask" }, "Rule 2")).toBe(
    "Rule 2",
  );
});
