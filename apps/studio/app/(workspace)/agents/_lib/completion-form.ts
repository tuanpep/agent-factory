import type { AgentSpec } from "@xone/contracts/agent-spec";

import type { Issues } from "@/app/_lib/issues";

export type CompletionPolicy = NonNullable<AgentSpec.Info["completion"]>;

/** A required piece of evidence; `value` is the document of a citation, or the tool of a tool call. */
export type EvidenceDraft = { type: "citation" | "tool"; value: string };

export type JudgeDraft = {
  rubricVersion: number | string;
  rubric: string;
  threshold: number | string;
  timeoutSeconds: number | string;
  maxCost: number | string;
  provider?: string;
  model?: string;
};

export type CompletionDraft = {
  enabled: boolean;
  /** Unset is one, and is not written. */
  maxCorrections?: number;
  evidence: EvidenceDraft[];
  judge?: JudgeDraft;
};

export type CompletionMessages = {
  /** An enabled policy with nothing to check. */
  empty: string;
  number: string;
};

export const DEFAULT_COMPLETION_MESSAGES: CompletionMessages = {
  empty: "Add required evidence or a rubric.",
  number: "Enter a number.",
};

export const blankCompletion = (): CompletionDraft => ({
  enabled: false,
  evidence: [],
});

export const blankJudge = (): JudgeDraft => ({
  rubricVersion: 1,
  rubric: "",
  threshold: 0.7,
  timeoutSeconds: 30,
  maxCost: 0.05,
});

export function toCompletionDraft(policy: CompletionPolicy): CompletionDraft {
  const { judge, maxCorrections } = policy;
  return {
    enabled: policy.enabled,
    ...(maxCorrections === undefined ? {} : { maxCorrections }),
    evidence: policy.evidence.map((rule) => ({
      type: rule.type,
      value: rule.type === "tool" ? rule.tool : (rule.document ?? ""),
    })),
    ...(judge
      ? {
          judge: {
            rubricVersion: judge.rubric.version,
            rubric: judge.rubric.text,
            threshold: judge.threshold,
            timeoutSeconds: judge.timeoutSeconds,
            maxCost: judge.maxCost,
            ...(judge.provider ? { provider: judge.provider } : {}),
            ...(judge.model ? { model: judge.model } : {}),
          },
        }
      : {}),
  };
}

const number = (value: number | string) =>
  value === "" ? undefined : Number(value);

/**
 * The policy to save, for the schema to check: the stored one as it was while nothing was edited, and none for an agent
 * that never had rules and was given none.
 */
export function completionInput(
  draft: CompletionDraft | undefined,
  base: CompletionPolicy | undefined,
): unknown {
  if (!draft) return undefined;
  const same = (other: CompletionDraft) =>
    JSON.stringify(draft) === JSON.stringify(other);
  if (base ? same(toCompletionDraft(base)) : same(blankCompletion()))
    return base;
  const { judge } = draft;
  return {
    enabled: draft.enabled,
    ...(draft.maxCorrections === undefined
      ? {}
      : { maxCorrections: draft.maxCorrections }),
    evidence: draft.evidence.map(({ type, value }) =>
      type === "tool"
        ? { type, tool: value }
        : { type, ...(value.trim() ? { document: value } : {}) },
    ),
    ...(judge
      ? {
          judge: {
            rubric: {
              version: number(judge.rubricVersion),
              text: judge.rubric,
            },
            threshold: number(judge.threshold),
            timeoutSeconds: number(judge.timeoutSeconds),
            maxCost: number(judge.maxCost),
            ...(judge.provider ? { provider: judge.provider } : {}),
            ...(judge.model ? { model: judge.model } : {}),
          },
        }
      : {}),
  };
}

/** What the schema would say in words a builder cannot act on, or only in English. */
export function completionIssues(
  draft: CompletionDraft | undefined,
  messages: CompletionMessages,
): Issues {
  if (!draft) return {};
  const issues: Issues = {};
  if (draft.enabled && draft.evidence.length === 0 && !draft.judge)
    issues["completion.evidence"] = messages.empty;
  const judge = draft.judge;
  if (!judge) return issues;
  if (judge.rubricVersion === "")
    issues["completion.judge.rubric.version"] = messages.number;
  if (judge.threshold === "")
    issues["completion.judge.threshold"] = messages.number;
  if (judge.maxCost === "")
    issues["completion.judge.maxCost"] = messages.number;
  return issues;
}
