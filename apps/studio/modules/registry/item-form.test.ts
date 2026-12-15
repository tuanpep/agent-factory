import { Registry } from "@xone/contracts/registry";
import { expect, it } from "vitest";

import { emptyItem, toItemDraft, toItemInput } from "./item-form";

const stamps = { createdAt: "2026-01-01", updatedAt: "2026-01-01" };

it.each([
  {
    id: "pol_00000000-0000-7000-8000-000000000001",
    kind: "policy",
    name: "careful",
    spec: { rules: { write_file: "ask" }, noRemember: ["pay"] },
  },
  {
    id: "prm_00000000-0000-7000-8000-000000000001",
    kind: "prompt",
    name: "tone",
    spec: { body: "Be brief." },
  },
  {
    id: "mcp_00000000-0000-7000-8000-000000000002",
    kind: "mcp",
    name: "remote",
    spec: {
      prefix: "remote",
      transport: {
        type: "http",
        url: "https://example.com/mcp",
        headers: { Authorization: "Basic a==" },
      },
    },
  },
])("saves an untouched $kind unchanged", (stored) => {
  const item = Registry.Item.parse({ ...stored, ...stamps });
  const { id: _, createdAt: __, updatedAt: ___, ...input } = item;
  expect(toItemInput(toItemDraft(item))).toEqual({ input });
});

it("opens a stored stdio server blank, and the API refuses to save it as one", () => {
  const item = Registry.Item.parse({
    id: "mcp_00000000-0000-7000-8000-000000000001",
    kind: "mcp",
    name: "files",
    spec: { prefix: "fs", transport: { type: "stdio", command: "npx" } },
    ...stamps,
  });
  expect(toItemDraft(item)).toMatchObject({ prefix: "fs", url: "" });
  expect(toItemInput(toItemDraft(item))).toHaveProperty([
    "issues",
    "spec.transport.url",
  ]);
});

it("points at the field that is wrong", () => {
  expect(toItemInput({ ...emptyItem("prompt"), name: "x" })).toHaveProperty([
    "issues",
    "spec.body",
  ]);
});
