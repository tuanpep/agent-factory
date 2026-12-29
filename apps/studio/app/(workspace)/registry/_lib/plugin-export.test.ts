import type { Registry } from "@xone/contracts/registry";
import type { Toolbox } from "@xone/contracts/toolbox";
import { expect, it } from "vitest";

import {
  exportInput,
  publishedMcpToolboxes,
  publishedSkills,
} from "./plugin-export";

it("offers only skills with a published version", () => {
  const item = (name: string, kind: string, labels: Record<string, number>) =>
    ({ id: name, name, description: "", kind, labels }) as Registry.Item;
  expect(
    publishedSkills([
      item("b", "skill", { latest: 1 }),
      item("draft", "skill", {}),
      item("prompt", "prompt", { latest: 1 }),
      item("a", "skill", { latest: 2 }),
    ]).map((choice) => choice.name),
  ).toEqual(["a", "b"]);
});

it("offers published toolboxes that connect an MCP server, and those it cannot read", async () => {
  const summary = (name: string, extra: Partial<Toolbox.Summary> = {}) =>
    ({
      id: name,
      name,
      description: "",
      publishedVersion: 1,
      yankedAt: null,
      ...extra,
    }) as Toolbox.Summary;
  const choices = await publishedMcpToolboxes({
    list: async () => [
      summary("mcp"),
      summary("http"),
      summary("draft", { publishedVersion: null }),
      summary("yanked", { yankedAt: "2026-01-01T00:00:00.000Z" }),
      summary("unreadable"),
    ],
    version: async (id) => {
      if (id === "unreadable") throw new Error("no");
      return {
        spec: { sources: [{ type: id === "mcp" ? "mcp" : "http" }] },
      } as unknown as Toolbox.VersionDetail;
    },
  });
  expect(choices.map((choice) => choice.name)).toEqual(["mcp", "unreadable"]);
});

it("checks the form against the contract and leaves empty fields out", () => {
  const form = { name: " my-plugin ", version: "", description: " " };
  expect(exportInput(form, ["skl_1"])).toEqual({
    input: { name: "my-plugin", items: [{ id: "skl_1" }] },
  });
  expect(
    exportInput(
      { name: "My Plugin", version: "1".repeat(101), description: "" },
      ["skl_1"],
    ),
  ).toEqual({ issues: { name: true, version: true } });
});
