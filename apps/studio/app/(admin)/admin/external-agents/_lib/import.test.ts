import { expect, it } from "vitest";

import { parseImport } from "./import";

it("reads CSV with quoted fields and leaves empty cells out", () => {
  expect(
    parseImport(
      'name,tool,owner,purpose\r\n"Help, desk",Copilot Studio,,"Says ""hi""\nthen waits"\n',
    ),
  ).toEqual({
    input: {
      items: [
        {
          name: "Help, desk",
          tool: "Copilot Studio",
          purpose: 'Says "hi"\nthen waits',
        },
      ],
    },
  });
});

it("reads a JSON array", () => {
  expect(parseImport('[{"name":"A","tool":"B"}]')).toEqual({
    input: { items: [{ name: "A", tool: "B" }] },
  });
});

it("names the entry that is wrong, and refuses unknown columns", () => {
  expect(parseImport("name,tool,url\nA,B,\nC,D,ftp://x")).toMatchObject({
    row: 2,
  });
  expect(parseImport("name,tool,password\nA,B,c")).toEqual({
    problem: "format",
  });
  expect(parseImport("[nope")).toEqual({ problem: "format" });
});
