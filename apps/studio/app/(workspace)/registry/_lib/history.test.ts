import { afterEach, expect, it, vi } from "vitest";

import {
  defaultVersionPair,
  diffValueText,
  fetchRegistryDiff,
  fetchRegistryVersions,
  formatHistoryDate,
  parseRegistryEditorTab,
} from "./history";

const ITEM_ID = "pol_01900000-0000-7000-8000-000000000010";
const STAMP = "2026-01-15T10:30:00.000Z";

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it("parses editor tabs and falls back for missing, unknown or unversioned items", () => {
  expect(parseRegistryEditorTab("versions", true)).toBe("versions");
  expect(parseRegistryEditorTab("editor", true)).toBe("editor");
  expect(parseRegistryEditorTab("unknown", true)).toBe("editor");
  expect(parseRegistryEditorTab("versions", false)).toBe("editor");
  expect(parseRegistryEditorTab(null, true)).toBe("editor");
  expect(parseRegistryEditorTab(undefined, true)).toBe("editor");
});

it("picks the latest two versions as the default comparison", () => {
  expect(defaultVersionPair([])).toBeUndefined();
  expect(defaultVersionPair([{ version: 3 }])).toEqual({ from: 3, to: 3 });
  expect(
    defaultVersionPair([{ version: 1 }, { version: 2 }, { version: 3 }]),
  ).toEqual({ from: 2, to: 3 });
});

it("formats diff values and missing values are represented as undefined", () => {
  expect(diffValueText("text")).toBe("text");
  expect(diffValueText(null)).toBe("null");
  expect(diffValueText(42)).toBe("42");
  expect(diffValueText(false)).toBe("false");
  expect(diffValueText({ rules: { "*": "ask" } })).toBe(
    '{\n  "rules": {\n    "*": "ask"\n  }\n}',
  );
  expect(diffValueText([{ path: ["rules"], message: "Bad" }])).toContain(
    '"message": "Bad"',
  );
  expect(formatHistoryDate("not-a-date", "en")).toBe("not-a-date");
  expect(formatHistoryDate(STAMP, "en")).not.toBe(STAMP);
});

it("fetches registry versions from the history route and validates the response", async () => {
  const versions = [
    {
      itemID: ITEM_ID,
      version: 1,
      hash: "a".repeat(64),
      changelog: "Initial",
      author: "system",
      createdAt: STAMP,
    },
  ];
  const fetchMock = vi.fn().mockResolvedValue(json(versions));
  vi.stubGlobal("fetch", fetchMock);

  await expect(fetchRegistryVersions(ITEM_ID)).resolves.toEqual(versions);
  expect(fetchMock).toHaveBeenCalledWith(`/api/registry/${ITEM_ID}/versions`);
});

it("fetches a registry diff between two versions and surfaces errors", async () => {
  const diff = {
    fields: [{ path: "body", before: "Old", after: "New" }],
    files: [],
  };
  const fetchMock = vi.fn().mockResolvedValueOnce(json(diff));
  vi.stubGlobal("fetch", fetchMock);

  await expect(fetchRegistryDiff(ITEM_ID, 1, 2)).resolves.toEqual(diff);
  expect(fetchMock).toHaveBeenCalledWith(
    `/api/registry/${ITEM_ID}/versions/1/diff/2`,
  );

  fetchMock.mockResolvedValueOnce(
    json({ error: { code: "not_found", message: "No such version" } }, 404),
  );
  await expect(fetchRegistryDiff(ITEM_ID, 1, 99)).rejects.toMatchObject({
    status: 404,
    message: "No such version",
  });
});

it("accepts server diffs with added and removed fields missing a side", async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(
    json({
      fields: [
        { path: "rules.new_rule", after: "deny" },
        { path: "rules.old_rule", before: "allow" },
        { path: "model" },
      ],
    }),
  );
  vi.stubGlobal("fetch", fetchMock);

  const diff = await fetchRegistryDiff(ITEM_ID, 1, 2);
  expect(diff.fields).toStrictEqual([
    { path: "rules.new_rule", before: undefined, after: "deny" },
    { path: "rules.old_rule", before: "allow", after: undefined },
    { path: "model", before: undefined, after: undefined },
  ]);
  expect(diff.files).toEqual([]);
});
