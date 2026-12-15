import { expect, it } from "vitest";

import { toRows, toRuleset } from "./rules";

it("keeps rules and their order through the editor", () => {
  const rules = {
    "*": "allow",
    write_file: { "*": "ask", "report*.md": "allow", "secret.txt": "deny" },
  } as const;
  expect(toRuleset(toRows(rules))).toEqual({ rules });
  expect(Object.keys(toRows(rules))).toHaveLength(4);
});

it("treats an empty pattern as everything next to other patterns", () => {
  expect(
    toRuleset([
      { tool: "write_file", pattern: "", action: "ask" },
      { tool: "write_file", pattern: "a.md", action: "allow" },
    ]),
  ).toEqual({ rules: { write_file: { "*": "ask", "a.md": "allow" } } });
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
