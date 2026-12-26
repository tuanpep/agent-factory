"use client";

import { Badge, Box, Group, Text } from "@mantine/core";
import { useTranslations } from "next-intl";

export type RunStatusValue =
  | "running"
  | "completed"
  | "max_steps"
  | "looped"
  | "blocked"
  | "budget_exceeded"
  | "aborted"
  | "failed"
  | "interrupted";

// The reasons whose words add to the status label. The others say what the label already says.
const DETAILED = [
  "tokens",
  "cost",
  "quota",
  "guard",
  "cancelled",
  "process_ended",
  "refusal",
  "context",
  "criteria_unmet",
  "criteria_unverified",
  "output_limit",
] as const;

export type RunWaitingValue =
  "approval" | "question" | "connection" | "review" | "external";

const colors: Record<RunStatusValue, string> = {
  running: "blue",
  completed: "gray",
  max_steps: "orange",
  looped: "orange",
  blocked: "red",
  budget_exceeded: "orange",
  aborted: "gray",
  failed: "red",
  interrupted: "gray",
};

export function useRunStatusLabel() {
  const t = useTranslations("RunOutcome.status");
  return (status: RunStatusValue) => t(status);
}

/**
 * How the run itself ended or what it waits for, which says nothing about the business result: a completed run may
 * hold a rejected claim. The live region stays mounted so that a run finishing on screen is announced.
 */
export function RunStatus({
  status,
  stopReason,
  waiting,
  visible = true,
}: {
  status: RunStatusValue;
  /** The recorded reason, when the run has one. Without it only the status is shown. */
  stopReason?: string;
  /** What a running run waits for. A running run that waits for nothing shows no status line. */
  waiting?: RunWaitingValue;
  /** False keeps the region but shows nothing, for a run that needs no status line. */
  visible?: boolean;
}) {
  const t = useTranslations("RunOutcome");
  const label = useRunStatusLabel();
  const detail = DETAILED.find((reason) => reason === stopReason);
  const shown = visible && (status !== "running" || waiting !== undefined);
  // Out of the flex flow while empty, so it adds no gap.
  return (
    <Box role="status" pos={shown ? undefined : "absolute"}>
      {shown && (
        <Group gap={6} wrap="nowrap">
          <Text size="xs" c="dimmed">
            {t("runStatus")}
            {": "}
          </Text>
          {/* An answer that was cut off, or that completion rules did not accept, is not a plain completion. */}
          <Badge
            color={status === "completed" && detail ? "orange" : colors[status]}
            variant="light"
          >
            {status === "running" && waiting
              ? t(`waiting.${waiting}`)
              : detail
                ? t(`stop.${detail}`)
                : label(status)}
          </Badge>
        </Group>
      )}
    </Box>
  );
}
