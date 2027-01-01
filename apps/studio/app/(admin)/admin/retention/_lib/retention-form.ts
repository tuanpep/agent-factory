import { Retention } from "@xone/contracts/retention";

export const CLASSES = ["chats", "runs", "files", "memory", "tests"] as const;
export type DataClass = (typeof CLASSES)[number];

/** `""` is not chosen yet: no class starts with a choice an admin did not make. */
export type PeriodDraft = { kind: "" | "days" | "forever"; days: number | "" };

export type Draft = {
  periods: Record<DataClass, PeriodDraft>;
  backupDays: number | "";
  memoryRules: Retention.MemoryRules;
};

export function toDraft(policy: Retention.Policy | null): Draft {
  const period = (name: DataClass): PeriodDraft => {
    const saved = policy?.[name];
    if (!saved) return { kind: "", days: "" };
    return {
      kind: saved.kind,
      days: saved.kind === "days" ? saved.days : "",
    };
  };
  return {
    periods: Object.fromEntries(
      CLASSES.map((name) => [name, period(name)]),
    ) as Draft["periods"],
    backupDays: policy?.backupDays ?? "",
    memoryRules: policy?.memoryRules ?? Retention.DEFAULT_MEMORY_RULES,
  };
}

/** The policy the form describes, or nothing while a choice is missing or out of range. */
export function toPolicy(draft: Draft): Retention.Policy | undefined {
  const parsed = Retention.Policy.safeParse({
    ...Object.fromEntries(
      CLASSES.map((name) => {
        const { kind, days } = draft.periods[name];
        return [name, kind === "days" ? { kind, days } : { kind }];
      }),
    ),
    runRecords: { kind: "forever" },
    audit: { kind: "forever" },
    backupDays: draft.backupDays,
    memoryRules: draft.memoryRules,
  });
  return parsed.success ? parsed.data : undefined;
}
