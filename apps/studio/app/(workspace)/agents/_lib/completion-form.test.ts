import { AgentSpec } from "@xone/contracts/agent-spec";
import { expect, it } from "vitest";

import { emptyDraft, toDraft, toInput } from "./agent-form";
import { blankCompletion, blankJudge } from "./completion-form";

const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";
const PROVIDER_ID = "prv_01900000-0000-7000-8000-000000000015";

const stored = (completion?: unknown) =>
  AgentSpec.Info.parse({
    id: AGENT_ID,
    name: "claims",
    ...(completion ? { completion } : {}),
  });

const saved = (draft: ReturnType<typeof toDraft>) => {
  const result = toInput(draft);
  if (!("input" in result)) throw new Error(JSON.stringify(result.issues));
  return result.input;
};

const full = {
  enabled: true,
  maxCorrections: 3,
  evidence: [
    { type: "citation", document: "policy.md" },
    { type: "citation" },
    { type: "tool", tool: "tickets_create" },
  ],
  judge: {
    rubric: { version: 4, text: "States the amount." },
    threshold: 0.6,
    timeoutSeconds: 45,
    maxCost: 0.2,
    provider: PROVIDER_ID,
    model: "gpt-4.1",
  },
};

it("saves every field of stored rules, edited or not", () => {
  const draft = toDraft(stored(full));
  expect(saved(draft).completion).toEqual(full);

  draft.completion = { ...draft.completion!, maxCorrections: 2 };
  expect(saved(draft).completion).toEqual({ ...full, maxCorrections: 2 });

  draft.completion = { ...draft.completion, enabled: false };
  expect(saved(draft).completion).toEqual({
    ...full,
    maxCorrections: 2,
    enabled: false,
  });
});

it("adds nothing to an agent that was given no rules", () => {
  expect(saved(toDraft(stored()))).not.toHaveProperty("completion");
  expect(
    saved({ ...toDraft(stored()), completion: blankCompletion() }),
  ).not.toHaveProperty("completion");
  // A stored policy without the field stays without it.
  const old = toDraft(stored({ enabled: true, evidence: full.evidence }));
  old.completion = {
    ...old.completion!,
    evidence: old.completion!.evidence.slice(1),
  };
  expect(saved(old).completion).not.toHaveProperty("maxCorrections");
});

it("sets rules on a new draft and says what is missing", () => {
  const draft = { ...emptyDraft(), name: "claims" };
  draft.completion = { enabled: true, evidence: [] };
  expect(toInput(draft)).toMatchObject({
    issues: { "completion.evidence": "Add required evidence or a rubric." },
  });

  draft.completion = {
    enabled: true,
    evidence: [],
    judge: { ...blankJudge(), maxCost: "" },
  };
  expect(toInput(draft)).toMatchObject({
    issues: {
      "completion.judge.rubric.text": "Add a rubric",
      "completion.judge.maxCost": "Enter a number.",
    },
  });
});
