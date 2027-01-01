import { afterEach, describe, expect, it, vi } from "vitest";

import {
  assertionSummary,
  createAgentTestCase,
  draftFromCase,
  emptyCaseDraft,
  listAgentTestCases,
  runAgentTestCase,
  toCandidate,
  toCaseInput,
  simpleCaseDraft,
} from "./agent-tests";

const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";
const CASE_ID = "ats_01900000-0000-7000-8000-000000000001";
const RUN_ID = "atr_01900000-0000-7000-8000-000000000001";
const STAMP = "2026-01-15T10:30:00.000Z";

const messages = {
  nameRequired: "Enter a name.",
  taskRequired: "Enter a task.",
  assertionsInvalid: "Enter a JSON array of valid assertions.",
  conversationInvalid: "Bad conversation.",
  scriptInvalid: "Bad script.",
  datasetInvalid: "Bad dataset.",
  approvalsInvalid: "Bad approvals.",
  trialsInvalid: "Bad trials.",
  passRateInvalid: "Bad pass rate.",
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it("builds empty and case drafts and validates CaseInput", () => {
  expect(emptyCaseDraft().assertionsText).toContain("finished_ok");
  const draft = draftFromCase({
    id: CASE_ID,
    agentID: AGENT_ID,
    name: "refund",
    task: "Refund 42",
    assertions: [{ type: "finished_ok" }],
    revision: 1,
    datasetRevision: 1,
    createdAt: STAMP,
    updatedAt: STAMP,
  });
  expect(draft.name).toBe("refund");
  expect(toCaseInput(draft, messages)).toEqual({
    input: {
      name: "refund",
      task: "Refund 42",
      assertions: [{ type: "finished_ok" }],
    },
  });
  expect(toCaseInput({ ...draft, name: " " }, messages)).toMatchObject({
    issues: { name: messages.nameRequired },
  });
  expect(
    toCaseInput({ ...draft, assertionsText: "{" }, messages),
  ).toMatchObject({ issues: { assertions: messages.assertionsInvalid } });
  expect(
    toCaseInput({ ...draft, assertionsText: "[]" }, messages),
  ).toMatchObject({ issues: { assertions: messages.assertionsInvalid } });
});

it("keeps the script, dataset and approvals of a case, and starts a new one with an empty dataset", () => {
  const draft = {
    ...emptyCaseDraft(),
    name: "ticket",
    task: "Open a ticket",
  };
  // A new case is strict from the start: a call nothing answers fails it.
  expect(toCaseInput(draft, messages)).toMatchObject({
    input: { dataset: { fixtures: [], guardrails: [] } },
  });
  const filled = {
    ...draft,
    scriptText: '[{"calls":[{"name":"create","arguments":{"amount":1}}]}]',
    datasetText: '{"fixtures":[{"tool":"create","outcome":"timeout"}]}',
    approvalsText: '[{"tool":"create","reply":"reject"}]',
  };
  expect(toCaseInput(filled, messages)).toMatchObject({
    input: {
      script: [{ calls: [{ name: "create", arguments: { amount: 1 } }] }],
      dataset: { fixtures: [{ tool: "create", outcome: "timeout" }] },
      approvals: [{ tool: "create", reply: "reject" }],
    },
  });
  expect(
    toCaseInput(
      { ...filled, datasetText: '{"fixtures":[{}]}', approvalsText: "{" },
      messages,
    ),
  ).toMatchObject({ issues: { approvals: messages.approvalsInvalid } });
  expect(
    toCaseInput({ ...filled, datasetText: '{"fixtures":[{}]}' }, messages),
  ).toEqual({ issues: { dataset: messages.datasetInvalid } });
  // A case saved before datasets stays without one when edited.
  expect(
    toCaseInput({ ...draft, datasetText: "" }, messages),
  ).not.toHaveProperty("input.dataset");
});

it("summarises assertions and builds candidates", () => {
  expect(assertionSummary({ type: "finished_ok" })).toContain("finished");
  expect(assertionSummary({ type: "answer_contains", text: "ok" })).toContain(
    "ok",
  );
  expect(toCandidate({ kind: "draft" })).toEqual({
    agent: { draft: true },
    overrides: [],
  });
  expect(toCandidate({ kind: "version", version: 3 })).toEqual({
    agent: { version: 3 },
    overrides: [],
  });
});

it("lists, creates and runs agent test cases through the API routes", async () => {
  const stored = {
    id: CASE_ID,
    agentID: AGENT_ID,
    name: "refund",
    task: "Refund 42",
    assertions: [{ type: "finished_ok" }],
    revision: 1,
    datasetRevision: 1,
    createdAt: STAMP,
    updatedAt: STAMP,
  };
  const run = {
    id: RUN_ID,
    caseID: CASE_ID,
    candidate: { agent: { draft: true }, overrides: [] },
    model: "scripted",
    status: "passed",
    results: [{ index: 0, passed: true }],
    createdAt: STAMP,
    finishedAt: STAMP,
  };
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (
        url.endsWith(`/api/agents/${AGENT_ID}/tests`) &&
        (!init || init.method === undefined || init.method === "GET")
      ) {
        return json([stored]);
      }
      if (
        url.endsWith(`/api/agents/${AGENT_ID}/tests`) &&
        init?.method === "POST"
      ) {
        return json(stored, 201);
      }
      if (
        url.endsWith(`/api/agents/${AGENT_ID}/tests/run`) &&
        init?.method === "POST"
      ) {
        return json(run);
      }
      return json({ error: { code: "not_found", message: "missing" } }, 404);
    },
  );
  vi.stubGlobal("fetch", fetchMock);

  await expect(listAgentTestCases(AGENT_ID)).resolves.toEqual([stored]);
  await expect(
    createAgentTestCase(AGENT_ID, {
      name: "refund",
      task: "Refund 42",
      assertions: [{ type: "finished_ok" }],
    }),
  ).resolves.toEqual(stored);
  await expect(
    runAgentTestCase(AGENT_ID, {
      caseID: CASE_ID,
      candidate: { agent: { draft: true }, overrides: [] },
      model: "scripted",
    }),
  ).resolves.toMatchObject({
    status: "passed",
    results: [{ index: 0, passed: true }],
  });
});

it("sends trials and a pass rate only when a case repeats", () => {
  const draft = { ...emptyCaseDraft(), name: "repeat", task: "Say yes" };
  expect(
    toCaseInput({ ...draft, trials: 5, passPercent: 80 }, messages),
  ).toMatchObject({ input: { trials: 5, passRate: 0.8 } });
  const once = toCaseInput({ ...draft, trials: 1, passPercent: 80 }, messages);
  expect(once).not.toHaveProperty("input.trials");
  expect(once).not.toHaveProperty("input.passRate");
  expect(toCaseInput({ ...draft, trials: 21 }, messages)).toEqual({
    issues: { trials: messages.trialsInvalid },
  });
  expect(
    toCaseInput({ ...draft, trials: 3, passPercent: 0 }, messages),
  ).toEqual({ issues: { passRate: messages.passRateInvalid } });
});

it("reads a conversation as JSON and leaves it out when empty", () => {
  const draft = { ...emptyCaseDraft(), name: "talk", task: "Hello" };
  expect(toCaseInput(draft, messages)).not.toHaveProperty("input.conversation");
  const conversationText = '{"type":"scripted","turns":["And then?"]}';
  expect(toCaseInput({ ...draft, conversationText }, messages)).toMatchObject({
    input: { conversation: { type: "scripted", turns: ["And then?"] } },
  });
  expect(toCaseInput({ ...draft, conversationText: "{}" }, messages)).toEqual({
    issues: { conversation: messages.conversationInvalid },
  });
});

describe("simpleCaseDraft", () => {
  it("makes a case from a question and what the answer should say", () => {
    const draft = simpleCaseDraft({
      question: "How long do refunds take?",
      contains: " 30 days ",
      excludes: "",
      refuses: false,
    });
    expect(draft.name).toBe("How long do refunds take?");
    expect(JSON.parse(draft.assertionsText)).toEqual([
      { type: "finished_ok" },
      { type: "answer_contains", text: "30 days" },
    ]);
    const found = toCaseInput(draft, messages);
    expect("input" in found).toBe(true);
  });
});
