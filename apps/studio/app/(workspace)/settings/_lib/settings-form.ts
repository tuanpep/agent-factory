import type { AgentSpec } from "@xone/contracts/agent-spec";
import { Settings } from "@xone/contracts/settings";

import { toIssues, type Issues } from "@/app/_lib/issues";
import {
  toRows,
  toRuleset,
  type RuleError,
  type RuleRow,
} from "@/app/_lib/rules";

type NumberValue = number | string;

/** Editable form state for platform settings; numeric inputs hold "" while empty. */
export type SettingsDraft = {
  maxSteps: NumberValue;
  defaultAgent: string;
  maxTokens: NumberValue;
  compaction: { triggerTokens: NumberValue; keepRecent: NumberValue };
  toolOutputMaxChars: NumberValue;
  repeatLimit: NumberValue;
  retry: { attempts: NumberValue; baseMs: NumberValue; maxMs: NumberValue };
  workspace: string;
  artifactWrites: boolean;
  rules: RuleRow[];
  allowEnv: string[];
  approvedInternalHosts: string[];
  recovery: {
    resume: boolean;
    maxResumes: NumberValue;
    leaseSeconds: NumberValue;
  };
  permissionTimeoutSeconds: NumberValue;
};

export type RuleMessages = Record<RuleError, string>;

/** Converts persisted settings into an editable draft, keeping rule order. */
export function toDraft(info: Settings.Info): SettingsDraft {
  return {
    maxSteps: info.maxSteps,
    defaultAgent: info.defaultAgent ?? "",
    maxTokens: info.maxTokens,
    compaction: {
      triggerTokens: info.compaction.triggerTokens,
      keepRecent: info.compaction.keepRecent,
    },
    toolOutputMaxChars: info.toolOutputMaxChars,
    repeatLimit: info.repeatLimit,
    retry: {
      attempts: info.retry.attempts,
      baseMs: info.retry.baseMs,
      maxMs: info.retry.maxMs,
    },
    workspace: info.workspace,
    artifactWrites: info.artifactWrites,
    rules: toRows(info.permission),
    allowEnv: [...info.registry.allowEnv],
    approvedInternalHosts: [...info.egress.approvedInternalHosts],
    recovery: {
      resume: info.recovery.resume,
      maxResumes: info.recovery.maxResumes,
      leaseSeconds: info.recovery.leaseSeconds,
    },
    permissionTimeoutSeconds: info.permissionTimeoutSeconds,
  };
}

/** The complete Settings.Info body, or what is wrong with the draft. */
export function toInput(
  draft: SettingsDraft,
  ruleMessages: RuleMessages,
): { input: Settings.Info } | { issues: Issues } {
  const ruleset = toRuleset(draft.rules);
  const local: Issues =
    "error" in ruleset ? { permission: ruleMessages[ruleset.error] } : {};
  const defaultAgent = draft.defaultAgent.trim();
  const parsed = Settings.Info.safeParse({
    maxSteps: draft.maxSteps,
    ...(defaultAgent ? { defaultAgent } : {}),
    maxTokens: draft.maxTokens,
    compaction: {
      triggerTokens: draft.compaction.triggerTokens,
      keepRecent: draft.compaction.keepRecent,
    },
    toolOutputMaxChars: draft.toolOutputMaxChars,
    repeatLimit: draft.repeatLimit,
    retry: {
      attempts: draft.retry.attempts,
      baseMs: draft.retry.baseMs,
      maxMs: draft.retry.maxMs,
    },
    workspace: draft.workspace.trim(),
    artifactWrites: draft.artifactWrites,
    permission: "rules" in ruleset ? ruleset.rules : {},
    registry: {
      allowEnv: draft.allowEnv.map((name) => name.trim()).filter(Boolean),
    },
    egress: {
      approvedInternalHosts: draft.approvedInternalHosts
        .map((host) => host.trim())
        .filter(Boolean),
    },
    recovery: {
      resume: draft.recovery.resume,
      maxResumes: draft.recovery.maxResumes,
      leaseSeconds: draft.recovery.leaseSeconds,
    },
    permissionTimeoutSeconds: draft.permissionTimeoutSeconds,
  });
  if (parsed.success && Object.keys(local).length === 0) {
    return { input: parsed.data };
  }
  return {
    issues: {
      ...(parsed.success ? {} : toIssues(parsed.error.issues)),
      ...local,
    },
  };
}

/** Primary agent names usable as the default, keeping the current value selectable. */
export function defaultAgentChoices(
  specs: readonly AgentSpec.Detail[],
  current: string,
): string[] {
  const names = specs
    .filter(({ spec }) => spec.mode === "primary" || spec.mode === "all")
    .map(({ spec }) => spec.name);
  return [...new Set([...names, ...(current ? [current] : [])])].sort(
    (left, right) => left.localeCompare(right),
  );
}

const same = (left: unknown, right: unknown) =>
  JSON.stringify(left) === JSON.stringify(right);

/** Dotted field paths whose draft value differs from a baseline copy of the settings. */
export function changedPaths(
  draft: SettingsDraft,
  baseline: SettingsDraft,
): string[] {
  const changed: string[] = [];
  const check = (path: string, left: unknown, right: unknown) => {
    if (!same(left, right)) changed.push(path);
  };
  check("maxSteps", draft.maxSteps, baseline.maxSteps);
  check("defaultAgent", draft.defaultAgent, baseline.defaultAgent);
  check("maxTokens", draft.maxTokens, baseline.maxTokens);
  check(
    "compaction.triggerTokens",
    draft.compaction.triggerTokens,
    baseline.compaction.triggerTokens,
  );
  check(
    "compaction.keepRecent",
    draft.compaction.keepRecent,
    baseline.compaction.keepRecent,
  );
  check(
    "toolOutputMaxChars",
    draft.toolOutputMaxChars,
    baseline.toolOutputMaxChars,
  );
  check("repeatLimit", draft.repeatLimit, baseline.repeatLimit);
  check("retry.attempts", draft.retry.attempts, baseline.retry.attempts);
  check("retry.baseMs", draft.retry.baseMs, baseline.retry.baseMs);
  check("retry.maxMs", draft.retry.maxMs, baseline.retry.maxMs);
  check("workspace", draft.workspace, baseline.workspace);
  check("artifactWrites", draft.artifactWrites, baseline.artifactWrites);
  check("permission", draft.rules, baseline.rules);
  check("registry.allowEnv", draft.allowEnv, baseline.allowEnv);
  check(
    "egress.approvedInternalHosts",
    draft.approvedInternalHosts,
    baseline.approvedInternalHosts,
  );
  check("recovery.resume", draft.recovery.resume, baseline.recovery.resume);
  check(
    "recovery.maxResumes",
    draft.recovery.maxResumes,
    baseline.recovery.maxResumes,
  );
  check(
    "recovery.leaseSeconds",
    draft.recovery.leaseSeconds,
    baseline.recovery.leaseSeconds,
  );
  check(
    "permissionTimeoutSeconds",
    draft.permissionTimeoutSeconds,
    baseline.permissionTimeoutSeconds,
  );
  return changed;
}
