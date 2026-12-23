"use client";

import { Group, Text } from "@mantine/core";
import {
  IconArrowsExchange,
  IconArrowsMinimize,
  IconBrain,
  IconBulb,
  IconChecklist,
  IconCoin,
  IconPlayerPlay,
  IconRefresh,
  IconRepeat,
  IconShieldExclamation,
  IconTransform,
} from "@tabler/icons-react";
import { useTranslations } from "next-intl";

/** A plan the agent wrote, or something that happened to the run. */
export type RunNoteValue =
  | { kind: "thought"; text: string }
  | { kind: "compacted"; removedMessages: number }
  | { kind: "resumed"; step: number }
  | { kind: "retried"; attempt: number; reason: string; message: string }
  | { kind: "switched"; from: string; to: string; reason: string }
  | { kind: "unswitched"; model: string; reason: string; kept: string }
  | { kind: "loop"; repeats: number; action: "nudged" | "stopped" }
  | {
      kind: "guard";
      stage: string;
      guardrailID: string;
      action: string;
      reason: string;
    }
  | {
      kind: "completion";
      attempt: number;
      outcome: "met" | "unmet" | "unavailable";
      next: "publish" | "correct";
      missing?: string[];
      score?: number;
      threshold?: number;
      reason?: string;
      unavailable?:
        | "unconfigured"
        | "unpriced"
        | "cost_ceiling"
        | "budget"
        | "timeout"
        | "judge_error"
        | "unreadable_verdict"
        | "interrupted";
    }
  | {
      kind: "transform";
      transformID: string;
      stage: string;
      outcome: "applied" | "skipped" | "stopped";
    }
  | {
      kind: "memory";
      action: "saved" | "updated" | "forgotten";
      id: string;
      text?: string;
    }
  | {
      kind: "budget";
      limit: "tokens" | "cost" | "quota";
      used: number;
      max: number;
    };

const noteIcon: Record<RunNoteValue["kind"], typeof IconBulb> = {
  thought: IconBulb,
  compacted: IconArrowsMinimize,
  resumed: IconPlayerPlay,
  retried: IconRefresh,
  switched: IconArrowsExchange,
  unswitched: IconArrowsExchange,
  loop: IconRepeat,
  guard: IconShieldExclamation,
  transform: IconTransform,
  completion: IconChecklist,
  memory: IconBrain,
  budget: IconCoin,
};

const noteColor: Partial<Record<RunNoteValue["kind"], string>> = {
  retried: "var(--mantine-color-orange-text)",
  switched: "var(--mantine-color-orange-text)",
  unswitched: "var(--mantine-color-red-text)",
  loop: "var(--mantine-color-orange-text)",
  guard: "var(--mantine-color-red-text)",
  budget: "var(--mantine-color-red-text)",
};

export function RunNote({ item }: { item: RunNoteValue }) {
  const t = useTranslations("RunOutcome.note");
  const Icon = noteIcon[item.kind];
  return (
    <Group gap="xs" align="start" wrap="nowrap">
      <Icon
        size={16}
        aria-hidden
        color={noteColor[item.kind] ?? "var(--mantine-color-dimmed)"}
        style={{ flex: "none", marginTop: 2 }}
      />
      <Text
        size="sm"
        c="dimmed"
        style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
        title={item.kind === "retried" ? item.message : undefined}
      >
        {text()}
      </Text>
    </Group>
  );

  function text() {
    switch (item.kind) {
      case "thought":
        return item.text;
      case "compacted":
        return t("compacted", { count: item.removedMessages });
      case "resumed":
        return t("resumed", { step: item.step });
      case "retried":
        return t("retried", { reason: item.reason, attempt: item.attempt });
      case "switched":
        return t("switched", {
          from: item.from,
          to: item.to,
          reason: item.reason,
        });
      case "unswitched":
        return t("unswitched", {
          model: item.model,
          reason: item.reason,
          message: t.has(`kept.${item.kept}`) ? t(`kept.${item.kept}`) : item.kept,
        });
      case "loop":
        return t(item.action === "nudged" ? "loopNudged" : "loopStopped", {
          repeats: item.repeats,
        });
      case "guard":
        return t("guardrailTripped", {
          guardrail: item.guardrailID,
          action: item.action,
          stage: item.stage,
          reason: item.reason,
        });
      case "completion": {
        const detail =
          item.outcome === "unavailable"
            ? item.unavailable
              ? t(`completion.why.${item.unavailable}`)
              : ""
            : [
                ...(item.missing ?? []),
                ...(item.outcome === "unmet" && item.score !== undefined
                  ? [
                      t("completion.score", {
                        value: item.score,
                        max: item.threshold ?? 0,
                      }),
                    ]
                  : []),
                ...(item.reason ? [item.reason] : []),
              ].join("; ");
        const line = t(`completion.${item.outcome}`, {
          attempt: item.attempt,
          message: detail,
        });
        return item.next === "correct"
          ? `${line}. ${t("completion.correcting")}`
          : line;
      }
      case "transform":
        return t(`transform.${item.outcome}`, {
          name: item.transformID,
          stage: item.stage,
        });
      case "memory":
        if (item.action === "saved")
          return t("memorySaved", { text: item.text ?? item.id });
        if (item.action === "updated")
          return t("memoryUpdated", { text: item.text ?? item.id });
        return t("memoryForgotten");
      case "budget":
        return t("budgetExceeded", {
          limit: t(`budgetLimit.${item.limit}`),
          used: item.used,
          max: item.max,
        });
    }
  }
}
