import { afterEach, expect, it, vi } from "vitest";

import {
  defaultVersionPair,
  diffValueText,
  fetchAgentDiff,
  fetchAgentVersions,
  formatHistoryDate,
  parseAgentEditorTab,
} from "./history";

const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";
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

it("parses editor tabs and falls back for missing, unknown or new agents", () => {
  expect(parseAgentEditorTab("versions", true)).toBe("versions");
  expect(parseAgentEditorTab("tests", true)).toBe("tests");
  expect(parseAgentEditorTab("triggers", true)).toBe("triggers");
  expect(parseAgentEditorTab("editor", true)).toBe("editor");
  expect(parseAgentEditorTab("unknown", true)).toBe("editor");
  expect(parseAgentEditorTab("versions", false)).toBe("editor");
  expect(parseAgentEditorTab("tests", false)).toBe("editor");
  expect(parseAgentEditorTab(null, true)).toBe("editor");
  expect(parseAgentEditorTab(undefined, true)).toBe("editor");
});

it("picks the latest two versions as the default comparison", () => {
  expect(defaultVersionPair([])).toBeUndefined();
  expect(defaultVersionPair([{ version: 1 }])).toEqual({ from: 1, to: 1 });
  expect(
    defaultVersionPair([{ version: 1 }, { version: 2 }, { version: 3 }]),
  ).toEqual({ from: 2, to: 3 });
});

it("formats diff values and history dates", () => {
  expect(diffValueText("text")).toBe("text");
  expect(diffValueText(null)).toBe("null");
  expect(diffValueText(7)).toBe("7");
  expect(diffValueText(true)).toBe("true");
  expect(diffValueText(["a", "b"])).toBe('[\n  "a",\n  "b"\n]');
  expect(formatHistoryDate("bad", "en")).toBe("bad");
  expect(formatHistoryDate(STAMP, "en")).not.toBe(STAMP);
});

it("fetches agent versions from the history route and validates the response", async () => {
  const versions = [
    {
      agentID: AGENT_ID,
      version: 1,
      hash: "b".repeat(64),
      changelog: null,
      author: "system",
      createdAt: STAMP,
    },
  ];
  const fetchMock = vi.fn().mockResolvedValue(json(versions));
  vi.stubGlobal("fetch", fetchMock);

  await expect(fetchAgentVersions(AGENT_ID)).resolves.toEqual(versions);
  expect(fetchMock).toHaveBeenCalledWith(`/api/agents/${AGENT_ID}/versions`);
});

it("fetches an agent diff between two versions and surfaces errors", async () => {
  const diff = {
    fields: [{ path: "prompt", before: "Old", after: "New" }],
    files: [],
  };
  const fetchMock = vi.fn().mockResolvedValueOnce(json(diff));
  vi.stubGlobal("fetch", fetchMock);

  await expect(fetchAgentDiff(AGENT_ID, 1, 2)).resolves.toEqual(diff);
  expect(fetchMock).toHaveBeenCalledWith(
    `/api/agents/${AGENT_ID}/versions/1/diff/2`,
  );

  fetchMock.mockResolvedValueOnce(
    json({ error: { code: "not_found", message: "Missing agent" } }, 404),
  );
  await expect(fetchAgentDiff(AGENT_ID, 1, 2)).rejects.toMatchObject({
    status: 404,
    message: "Missing agent",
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

  const diff = await fetchAgentDiff(AGENT_ID, 1, 2);
  expect(diff.fields).toStrictEqual([
    { path: "rules.new_rule", before: undefined, after: "deny" },
    { path: "rules.old_rule", before: "allow", after: undefined },
    { path: "model", before: undefined, after: undefined },
  ]);
  expect(diff.files).toEqual([]);
});
