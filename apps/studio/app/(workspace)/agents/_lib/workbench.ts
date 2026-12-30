import type { Issues } from "@/app/_lib/issues";
import type { AgentDraft } from "./agent-form";

/** The sections of Build that have a link, in the order they show. */
export const BUILD_SECTIONS = [
  "instructions",
  "model",
  "tools",
  "references",
  "io",
  "completion",
  "memory",
  "permissions",
] as const;
export type BuildSection = (typeof BUILD_SECTIONS)[number];

/** Where the field behind a validation issue lives. Name, category and their neighbours are in Settings. */
export function issueSection(path: string): BuildSection | "settings" {
  const [head = ""] = path.split(".");
  if (["name", "description", "category", "mode"].includes(head))
    return "settings";
  if (
    [
      "provider",
      "model",
      "effort",
      "thinkingBudget",
      "maxOutputTokens",
      "fallbacks",
      "routing",
    ].includes(head)
  )
    return "model";
  if (head === "tools" || head === "taskList") return "tools";
  if (
    [
      "skills",
      "subagents",
      "policies",
      "guardrails",
      "knowledgeBases",
    ].includes(head)
  )
    return "references";
  if (/^(io|input|result|output|filenameTemplate)/.test(head)) return "io";
  if (head === "completion") return "completion";
  if (head === "memory") return "memory";
  if (["permission", "rules", "limits"].includes(head) || /^max/.test(head))
    return "permissions";
  return "instructions";
}

export function issueCounts(issues: Issues) {
  const counts: Partial<Record<BuildSection | "settings", number>> = {};
  for (const path of Object.keys(issues)) {
    const section = issueSection(path);
    counts[section] = (counts[section] ?? 0) + 1;
  }
  return counts;
}

/** What the collapsed optional sections say they hold. */
export function sectionCounts(draft: AgentDraft) {
  return {
    tools: draft.tools.length,
    references:
      draft.skills.length +
      draft.subagents.length +
      draft.policies.length +
      draft.guardrails.length +
      (draft.knowledgeBases?.length ?? 0),
    io:
      draft.inputFields.length +
      draft.resultFields.length +
      draft.outputFiles.length +
      (draft.inputFiles.accept.trim() ? 1 : 0),
    completion: draft.completion?.enabled ? 1 : 0,
    memory:
      draft.memory?.scope === "none" &&
      (draft.memory.shared?.access ?? "none") === "none"
        ? 0
        : 1,
    permissions:
      draft.rules.length +
      [
        draft.maxSteps,
        draft.maxDelegations,
        draft.maxTokens,
        draft.maxCost,
      ].filter((value) => String(value).trim() !== "").length,
  };
}

export type ReleaseState = {
  live?: number;
  latest?: number;
  /** The saved draft differs from the newest published version. */
  draftAhead: boolean;
  /** `production` takes a passing release report before it can move. */
  guarded: boolean;
  action?: "publish" | "makeLive" | "checkRelease";
};

/** The release step a saved agent is waiting on: publishing the draft first, then making it live. */
export function releaseState(input: {
  labels: Record<string, number> | undefined;
  draftAhead: boolean;
  guarded: boolean;
}): ReleaseState {
  const live = input.labels?.production;
  const latest = input.labels?.latest;
  const action = input.draftAhead
    ? ("publish" as const)
    : latest !== undefined && latest !== live
      ? input.guarded
        ? ("checkRelease" as const)
        : ("makeLive" as const)
      : undefined;
  return {
    live,
    latest,
    draftAhead: input.draftAhead,
    guarded: input.guarded,
    ...(action ? { action } : {}),
  };
}
