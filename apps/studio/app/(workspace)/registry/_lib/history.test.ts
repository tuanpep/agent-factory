import { afterEach, expect, it, vi } from "vitest";

import {
  defaultVersionPair,
  deprecateRegistryVersion,
  diffValueText,
  fetchRegistryDiff,
  fetchRegistryReleases,
  fetchRegistryVersions,
  formatHistoryDate,
  parseRegistryEditorTab,
  promoteRegistryLabel,
  publishRegistryItem,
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
  expect(parseRegistryEditorTab("labels", true)).toBe("labels");
  expect(parseRegistryEditorTab("usage", true)).toBe("usage");
  expect(parseRegistryEditorTab("usage", false)).toBe("editor");
  expect(parseRegistryEditorTab("editor", true)).toBe("editor");
  expect(parseRegistryEditorTab("unknown", true)).toBe("editor");
  expect(parseRegistryEditorTab("versions", false)).toBe("editor");
  expect(parseRegistryEditorTab("labels", false)).toBe("editor");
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

it("fetches registry release history from the releases route", async () => {
  const releases = [
    {
      time: STAMP,
      actor: "system",
      itemID: ITEM_ID,
      action: "published",
      to: 1,
    },
    {
      time: STAMP,
      actor: "usr_admin",
      itemID: ITEM_ID,
      action: "promoted",
      label: "production",
      from: 1,
      to: 2,
      reason: "Ship",
    },
  ];
  const fetchMock = vi.fn().mockResolvedValueOnce(json(releases));
  vi.stubGlobal("fetch", fetchMock);

  await expect(fetchRegistryReleases(ITEM_ID)).resolves.toEqual(releases);
  expect(fetchMock).toHaveBeenCalledWith(`/api/registry/${ITEM_ID}/releases`);
});

it("publishes, promotes and deprecates through JSON routes and preserves server errors", async () => {
  const version = {
    itemID: ITEM_ID,
    version: 2,
    hash: "b".repeat(64),
    changelog: "Rewrite",
    author: "usr_admin",
    createdAt: STAMP,
    spec: { body: "Two." },
  };
  const item = {
    id: ITEM_ID,
    kind: "policy",
    name: "safety",
    category: "common",
    description: "",
    createdAt: STAMP,
    updatedAt: STAMP,
    spec: { rules: {}, noRemember: [] },
    labels: { latest: 2, production: 1 },
    revision: 1,
  };
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(json(version))
    .mockResolvedValueOnce(json(item))
    .mockResolvedValueOnce(json({ ...version, version: 2, deprecated: true }));
  vi.stubGlobal("fetch", fetchMock);

  await expect(
    publishRegistryItem(ITEM_ID, { changelog: "Rewrite" }),
  ).resolves.toEqual(version);
  expect(fetchMock).toHaveBeenNthCalledWith(
    1,
    `/api/registry/${ITEM_ID}/versions`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ changelog: "Rewrite" }),
    },
  );

  await expect(
    promoteRegistryLabel(ITEM_ID, "production", {
      version: 2,
      expectedVersion: 1,
      reason: "Ship",
    }),
  ).resolves.toEqual(item);
  expect(fetchMock).toHaveBeenNthCalledWith(
    2,
    `/api/registry/${ITEM_ID}/labels/production`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ version: 2, expectedVersion: 1, reason: "Ship" }),
    },
  );

  await expect(
    deprecateRegistryVersion(ITEM_ID, 2, { reason: "Replaced" }),
  ).resolves.toMatchObject({ version: 2, deprecated: true });
  expect(fetchMock).toHaveBeenNthCalledWith(
    3,
    `/api/registry/${ITEM_ID}/versions/2/deprecate`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Replaced" }),
    },
  );

  fetchMock.mockResolvedValueOnce(
    json(
      {
        error: {
          code: "conflict",
          message: "The label changed in storage; reload and retry.",
          fields: [{ path: ["revision"], message: "Conflict" }],
          current: item,
        },
      },
      409,
    ),
  );
  await expect(
    promoteRegistryLabel(ITEM_ID, "production", {
      version: 3,
      expectedVersion: 2,
    }),
  ).rejects.toMatchObject({
    status: 409,
    message: "The label changed in storage; reload and retry.",
    fields: [{ path: ["revision"], message: "Conflict" }],
    current: item,
  });
});
