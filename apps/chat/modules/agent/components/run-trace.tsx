"use client";

import { Group, Stack, Text } from "@mantine/core";
import {
  IconArrowsExchange,
  IconArrowsMinimize,
  IconBrain,
  IconBulb,
  IconCoin,
  IconPlayerPlay,
  IconRefresh,
  IconRepeat,
  IconShieldExclamation,
} from "@tabler/icons-react";
import { useTranslations } from "next-intl";

import type { ToolItem, TraceItem } from "../lib/run-state";
import classes from "./agent.module.css";
import { ToolCallItem } from "./tool-call-item";

/** The agent's steps in order, with every call's arguments and result. */
export function RunTrace({
  trace,
  onOpen,
}: {
  trace: TraceItem[];
  onOpen: (runID: string) => Promise<void>;
}) {
  return (
    <Stack gap="xs">
      {trace.map((item, index) =>
        item.kind === "tool" ? (
          <ToolCallItem
            key={`${item.step}:${item.callID}`}
            item={item}
            onOpen={onOpen}
          />
        ) : (
          <TraceNote key={`${item.kind}-${index}`} item={item} />
        ),
      )}
    </Stack>
  );
}

type Note = Exclude<TraceItem, ToolItem>;

const noteIcon: Record<Note["kind"], typeof IconBulb> = {
  thought: IconBulb,
  compacted: IconArrowsMinimize,
  resumed: IconPlayerPlay,
  retried: IconRefresh,
  switched: IconArrowsExchange,
  loop: IconRepeat,
  guard: IconShieldExclamation,
  memory: IconBrain,
  budget: IconCoin,
};

const noteColor: Partial<Record<Note["kind"], string>> = {
  retried: "var(--mantine-color-orange-text)",
  switched: "var(--mantine-color-orange-text)",
  loop: "var(--mantine-color-orange-text)",
  guard: "var(--mantine-color-red-text)",
  budget: "var(--mantine-color-red-text)",
};

/** A plan the agent wrote, or something that happened to the run. */
export function TraceNote({ item }: { item: Note }) {
  const t = useTranslations("Agent");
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
        className={classes.text}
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
