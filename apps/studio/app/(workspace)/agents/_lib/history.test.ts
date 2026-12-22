import { AgentSpec } from "@xone/contracts/agent-spec";
import { afterEach, expect, it, vi } from "vitest";

import {
  defaultVersionPair,
  diffValueText,
  fetchAgentDiff,
  fetchAgentDraft,
  fetchAgentVersions,
  formatHistoryDate,
  hasUnpublishedChanges,
  parseAgentEditorTab,
  promoteAgent,
  promoteInput,
  publishAgent,
  publishInput,
  saveAgentDraft,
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
  expect(parseAgentEditorTab("scores", true)).toBe("scores");
  expect(parseAgentEditorTab("memory", true)).toBe("memory");
  expect(parseAgentEditorTab("tests", true)).toBe("tests");
  expect(parseAgentEditorTab("test", true)).toBe("test");
  expect(parseAgentEditorTab("triggers", true)).toBe("triggers");
  expect(parseAgentEditorTab("effective", true)).toBe("effective");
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

it("reads and saves the agent draft with its revision and error details", async () => {
  const draft = {
    agentID: AGENT_ID,
    revision: 2,
    hash: "a".repeat(64),
    spec: { id: AGENT_ID, name: "orders-agent" },
    errors: [],
    labels: { latest: 1, production: 1 },
    createdAt: STAMP,
    updatedAt: STAMP,
  };
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(json(draft))
    .mockResolvedValueOnce(json({ ...draft, revision: 3 }));
  vi.stubGlobal("fetch", fetchMock);

  await expect(fetchAgentDraft(AGENT_ID)).resolves.toEqual(
    AgentSpec.Draft.parse(draft),
  );
  expect(fetchMock).toHaveBeenCalledWith(`/api/agents/${AGENT_ID}/draft`);

  await saveAgentDraft(
    AGENT_ID,
    {
      name: "orders-agent",
      description: "",
      category: "common",
      prompts: [],
      prompt: "",
      tools: [],
      skills: [],
      subagents: [],
      policies: [],
      guardrails: [],
      permission: {},
      memory: { scope: "user_agent", shared: { access: "none" } },
      limits: {},
      mode: "primary",
      fallbacks: [],
      scoring: { scorers: [] },
      changelog: "ignored on draft save",
    },
    draft.revision,
  );
  expect(fetchMock).toHaveBeenLastCalledWith(
    `/api/agents/${AGENT_ID}/draft`,
    expect.objectContaining({
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: expect.any(String),
    }),
  );
  const body = JSON.parse(String(fetchMock.mock.calls[1]![1].body)) as Record<
    string,
    unknown
  >;
  expect(body).toMatchObject({
    name: "orders-agent",
    expectedRevision: 2,
  });
  expect(body).not.toHaveProperty("changelog");

  fetchMock.mockResolvedValueOnce(
    json(
      {
        error: {
          code: "conflict",
          message: "The agent changed in storage",
          fields: [{ path: ["revision"], message: "changed" }],
          current: { ...draft, revision: 3 },
        },
      },
      409,
    ),
  );
  await expect(
    saveAgentDraft(
      AGENT_ID,
      {
        name: "orders-agent",
        description: "",
        category: "common",
        prompts: [],
        prompt: "",
        tools: [],
        skills: [],
        subagents: [],
        policies: [],
        guardrails: [],
        permission: {},
        memory: { scope: "user_agent", shared: { access: "none" } },
        limits: {},
        mode: "primary",
        fallbacks: [],
        scoring: { scorers: [] },
      },
      2,
    ),
  ).rejects.toMatchObject({
    status: 409,
    message: "The agent changed in storage",
    current: { revision: 3 },
  });
});

it("publishes a draft and promotes or rolls back a label", async () => {
  const version = {
    agentID: AGENT_ID,
    version: 2,
    hash: "b".repeat(64),
    changelog: "Second",
    author: "admin",
    createdAt: STAMP,
    spec: { id: AGENT_ID, name: "orders-agent" },
  };
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(json(version))
    .mockResolvedValueOnce(json({ label: "production", version: 2 }));
  vi.stubGlobal("fetch", fetchMock);

  await expect(
    publishAgent(AGENT_ID, {
      changelog: "Second",
      expectedDraftRevision: 3,
    }),
  ).resolves.toMatchObject({ version: 2 });
  expect(fetchMock).toHaveBeenNthCalledWith(
    1,
    `/api/agents/${AGENT_ID}/versions`,
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({
        changelog: "Second",
        expectedDraftRevision: 3,
      }),
    }),
  );

  await expect(
    promoteAgent(AGENT_ID, "production", {
      version: 2,
      expectedVersion: 1,
      reason: "Promote",
    }),
  ).resolves.toEqual({ label: "production", version: 2 });
  expect(fetchMock).toHaveBeenNthCalledWith(
    2,
    `/api/agents/${AGENT_ID}/labels/production`,
    expect.objectContaining({
      method: "PUT",
      body: JSON.stringify({
        version: 2,
        expectedVersion: 1,
        reason: "Promote",
      }),
    }),
  );
});

it("validates publish and promote inputs with the contracts schemas", () => {
  expect(publishInput("  Third  ", 4)).toEqual({
    input: { changelog: "Third", expectedDraftRevision: 4 },
  });
  expect(publishInput("")).toEqual({ input: {} });
  expect(publishInput("x".repeat(501))).toHaveProperty("issues.changelog");

  expect(promoteInput("production", 2, "  Tested  ", 1)).toEqual({
    label: "production",
    input: { version: 2, expectedVersion: 1, reason: "Tested" },
  });
  expect(promoteInput("Bad_Label", 2, "", null)).toHaveProperty("issues.label");
  expect(promoteInput("production", 0, "")).toHaveProperty("issues.version");
});

it("detects unpublished changes from the draft hash and latest label", () => {
  const versions = [
    {
      agentID: AGENT_ID,
      version: 1,
      hash: "a",
      changelog: null,
      author: "x",
      createdAt: STAMP,
    },
    {
      agentID: AGENT_ID,
      version: 2,
      hash: "b",
      changelog: null,
      author: "x",
      createdAt: STAMP,
    },
  ];
  expect(hasUnpublishedChanges("b", versions, { latest: 2 })).toBe(false);
  expect(hasUnpublishedChanges("c", versions, { latest: 2 })).toBe(true);
  expect(hasUnpublishedChanges("a", versions, { latest: 2 })).toBe(true);
  expect(hasUnpublishedChanges("x", [], {})).toBe(true);
  expect(hasUnpublishedChanges(undefined, versions, { latest: 2 })).toBe(false);
  expect(hasUnpublishedChanges("b", undefined, { latest: 2 })).toBe(false);
});
