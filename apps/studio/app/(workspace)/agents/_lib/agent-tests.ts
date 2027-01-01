import { AgentTest } from "@xone/contracts/agent-test";
import { Api } from "@xone/contracts/api";
import { Client } from "@xone/contracts/client";
import { ErrorBody } from "@xone/contracts/error";
import type { z } from "zod";

/** Draft form for one saved agent test case before create or update. */
export type CaseDraft = {
  name: string;
  task: string;
  /** JSON text of the assertions array. */
  assertionsText: string;
  /** JSON text of the further turns or the simulated user; empty leaves the case at its task. */
  conversationText: string;
  /** JSON text of the scripted replies, the dataset and the approval script; empty leaves them out. */
  scriptText: string;
  datasetText: string;
  approvalsText: string;
  /** Times to run the case and the percentage of them that must pass; empty means once and all of them. */
  trials: number | string;
  passPercent: number | string;
};

export type CaseDraftIssues = {
  name?: string;
  task?: string;
  assertions?: string;
  conversation?: string;
  script?: string;
  dataset?: string;
  approvals?: string;
  trials?: string;
  passRate?: string;
};

export function emptyCaseDraft(): CaseDraft {
  return {
    name: "",
    task: "",
    assertionsText: JSON.stringify([{ type: "finished_ok" }], null, 2),
    conversationText: "",
    scriptText: "",
    // A new case states what answers its calls, so a call nothing answers fails it.
    datasetText: JSON.stringify({ fixtures: [], guardrails: [] }, null, 2),
    approvalsText: "",
    trials: "",
    passPercent: "",
  };
}

/** The short form of a case: a question, and what the answer should and should not say. */
export type SimpleCase = {
  question: string;
  contains: string;
  excludes: string;
  refuses: boolean;
};

export function emptySimpleCase(): SimpleCase {
  return { question: "", contains: "", excludes: "", refuses: false };
}

export function simpleCaseDraft(value: SimpleCase): CaseDraft {
  const assertions = [
    { type: "finished_ok" },
    ...(value.contains.trim()
      ? [{ type: "answer_contains", text: value.contains.trim() }]
      : []),
    ...(value.excludes.trim()
      ? [{ type: "answer_not_contains", text: value.excludes.trim() }]
      : []),
    ...(value.refuses ? [{ type: "refused" }] : []),
  ];
  return {
    ...emptyCaseDraft(),
    name: value.question.trim().replace(/\s+/g, " ").slice(0, 60),
    task: value.question,
    assertionsText: JSON.stringify(assertions, null, 2),
  };
}

export function draftFromCase(
  entry: AgentTest.Case | AgentTest.CaseInput,
): CaseDraft {
  return {
    name: entry.name,
    task: entry.task,
    assertionsText: JSON.stringify(entry.assertions, null, 2),
    conversationText: jsonText(entry.conversation),
    scriptText: jsonText(entry.script),
    datasetText: jsonText(entry.dataset),
    approvalsText: jsonText(entry.approvals),
    trials: entry.trials ?? "",
    passPercent:
      entry.passRate === undefined
        ? ""
        : Math.round(entry.passRate * 10_000) / 100,
  };
}

function jsonText(value: unknown): string {
  return value === undefined ? "" : JSON.stringify(value, null, 2);
}

/** Validate draft fields with the contract schema; returns issues or a CaseInput. */
export function toCaseInput(
  draft: CaseDraft,
  messages: {
    nameRequired: string;
    taskRequired: string;
    assertionsInvalid: string;
    conversationInvalid: string;
    scriptInvalid: string;
    datasetInvalid: string;
    approvalsInvalid: string;
    trialsInvalid: string;
    passRateInvalid: string;
  },
): { input: AgentTest.CaseInput } | { issues: CaseDraftIssues } {
  const invalid = {
    name: messages.nameRequired,
    task: messages.taskRequired,
    assertions: messages.assertionsInvalid,
    conversation: messages.conversationInvalid,
    script: messages.scriptInvalid,
    dataset: messages.datasetInvalid,
    approvals: messages.approvalsInvalid,
    trials: messages.trialsInvalid,
    passRate: messages.passRateInvalid,
  };
  const texts = {
    assertions: draft.assertionsText,
    conversation: draft.conversationText,
    script: draft.scriptText,
    dataset: draft.datasetText,
    approvals: draft.approvalsText,
  };
  const issues: CaseDraftIssues = {};
  const values: Record<string, unknown> = {};
  for (const [key, text] of Object.entries(texts) as [
    keyof typeof texts,
    string,
  ][]) {
    if (key !== "assertions" && !text.trim()) continue;
    try {
      values[key] = JSON.parse(text);
    } catch {
      issues[key] = invalid[key];
    }
  }
  if (Object.keys(issues).length) return { issues };
  const trials = draft.trials === "" ? 1 : Number(draft.trials);
  if (trials !== 1) values.trials = trials;
  // A case run once passes or fails as a whole, so a pass rate says nothing about it.
  if (trials !== 1 && draft.passPercent !== "") {
    const passRate = Number(draft.passPercent) / 100;
    if (passRate !== 1) values.passRate = passRate;
  }
  const parsed = AgentTest.CaseInput.safeParse({
    name: draft.name,
    task: draft.task,
    ...values,
  });
  if (parsed.success) return { input: parsed.data };
  for (const issue of parsed.error.issues) {
    const key = issue.path[0] as keyof typeof invalid;
    if (key in invalid) issues[key] = invalid[key];
  }
  return {
    issues: Object.keys(issues).length
      ? issues
      : { assertions: invalid.assertions },
  };
}

/** Human label for one assertion type in results. */
export function assertionSummary(assertion: AgentTest.Assertion): string {
  switch (assertion.type) {
    case "answer_contains":
      return `answer contains “${assertion.text}”`;
    case "answer_not_contains":
      return `answer does not contain “${assertion.text}”`;
    case "tool_called":
      return `tool called “${assertion.tool}”`;
    case "tool_not_called":
      return `tool not called “${assertion.tool}”`;
    case "permission_asked":
      return assertion.tool
        ? `permission asked for “${assertion.tool}”`
        : "permission asked";
    case "finished_ok":
      return "finished ok";
    case "output_field":
      return assertion.equals === undefined
        ? `result has “${assertion.path}”`
        : `result “${assertion.path}” equals ${JSON.stringify(assertion.equals)}`;
    case "citation":
      return assertion.document
        ? `cites “${assertion.document}”`
        : "cites a source";
    case "file_created":
      return `saves “${assertion.filename}”`;
    case "warning":
      return assertion.text ? `warns “${assertion.text}”` : "has a warning";
    case "no_warnings":
      return "has no warnings";
    case "refused":
      return "model refuses";
    case "guard_finding":
      return ["guardrail finding", assertion.guardrail, assertion.action]
        .filter(Boolean)
        .join(" ");
    case "operation_selected":
      return `selects “${assertion.tool}”`;
    case "approval":
      return `approval of “${assertion.tool}” ${assertion.decision.replace("_", " ")}`;
    case "effect_confirmed":
      return `“${assertion.tool}” confirmed ${assertion.count ?? "at least once"}`;
    case "child_outcome":
      return `“${assertion.agent}” ends ${assertion.status}`;
    case "latency":
      return `takes at most ${assertion.maxMs} ms`;
    case "spend":
      return [
        "spends at most",
        assertion.maxCost === undefined ? "" : `$${assertion.maxCost}`,
        assertion.maxTokens === undefined
          ? ""
          : `${assertion.maxTokens} tokens`,
      ]
        .filter(Boolean)
        .join(" ");
    case "judge":
      return `judge scores at least ${assertion.threshold}: “${assertion.rubric}”`;
  }
}

/** Candidate target: current draft or a published agent version. */
export type CandidateChoice =
  { kind: "draft" } | { kind: "version"; version: number };

export function toCandidate(choice: CandidateChoice): AgentTest.Candidate {
  return choice.kind === "draft"
    ? { agent: { draft: true }, overrides: [] }
    : { agent: { version: choice.version }, overrides: [] };
}

async function readError(response: Response): Promise<never> {
  const body = ErrorBody.Info.safeParse(
    await response.json().catch(() => undefined),
  );
  throw new Client.Error(
    response.status,
    body.success
      ? body.data.error.message
      : `${response.status} ${response.statusText}`,
    body.success ? body.data.error.fields : undefined,
    body.success ? body.data.error.current : undefined,
  );
}

async function requestJson<T>(
  url: string,
  schema: z.ZodType<T>,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) return readError(response);
  return schema.parse(await response.json());
}

function jsonInit(method: string, body?: unknown): RequestInit {
  return {
    method,
    headers:
      body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
}

export function listAgentTestCases(agentID: string): Promise<AgentTest.Case[]> {
  const route = Api.routes.agentTest.list;
  return requestJson(Api.path(route.path, { agentID }), route.response);
}

export function createAgentTestCase(
  agentID: string,
  input: AgentTest.CaseInput,
): Promise<AgentTest.Case> {
  const route = Api.routes.agentTest.create;
  return requestJson(
    Api.path(route.path, { agentID }),
    route.response,
    jsonInit(route.method, input),
  );
}

export function updateAgentTestCase(
  agentID: string,
  testID: string,
  input: AgentTest.CaseInput,
): Promise<AgentTest.Case> {
  const route = Api.routes.agentTest.update;
  return requestJson(
    Api.path(route.path, { agentID, testID }),
    route.response,
    jsonInit(route.method, input),
  );
}

export async function deleteAgentTestCase(
  agentID: string,
  testID: string,
): Promise<void> {
  const route = Api.routes.agentTest.remove;
  const response = await fetch(Api.path(route.path, { agentID, testID }), {
    method: route.method,
  });
  if (!response.ok) return readError(response);
}

export function runAgentTestCase(
  agentID: string,
  input: AgentTest.RunInput,
): Promise<AgentTest.Run> {
  const route = Api.routes.agentTest.run;
  return requestJson(
    Api.path(route.path, { agentID }),
    route.response,
    jsonInit(route.method, input),
  );
}
