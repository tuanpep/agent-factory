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
};

export type CaseDraftIssues = {
  name?: string;
  task?: string;
  assertions?: string;
};

export function emptyCaseDraft(): CaseDraft {
  return {
    name: "",
    task: "",
    assertionsText: JSON.stringify([{ type: "finished_ok" }], null, 2),
  };
}

export function draftFromCase(entry: AgentTest.Case): CaseDraft {
  return {
    name: entry.name,
    task: entry.task,
    assertionsText: JSON.stringify(entry.assertions, null, 2),
  };
}

/** Validate draft fields with the contract schema; returns issues or a CaseInput. */
export function toCaseInput(
  draft: CaseDraft,
  messages: {
    nameRequired: string;
    taskRequired: string;
    assertionsInvalid: string;
  },
): { input: AgentTest.CaseInput } | { issues: CaseDraftIssues } {
  let assertions: unknown;
  try {
    assertions = JSON.parse(draft.assertionsText);
  } catch {
    return { issues: { assertions: messages.assertionsInvalid } };
  }
  const parsed = AgentTest.CaseInput.safeParse({
    name: draft.name,
    task: draft.task,
    assertions,
  });
  if (!parsed.success) {
    const issues: CaseDraftIssues = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0];
      if (key === "name" && !issues.name) issues.name = messages.nameRequired;
      if (key === "task" && !issues.task) issues.task = messages.taskRequired;
      if (key === "assertions" && !issues.assertions) {
        issues.assertions = messages.assertionsInvalid;
      }
    }
    if (!issues.name && !issues.task && !issues.assertions) {
      issues.assertions = messages.assertionsInvalid;
    }
    return { issues };
  }
  return { input: parsed.data };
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

export function listAgentTestRuns(
  agentID: string,
  testID: string,
): Promise<AgentTest.Run[]> {
  const route = Api.routes.agentTest.runs;
  return requestJson(Api.path(route.path, { agentID, testID }), route.response);
}
