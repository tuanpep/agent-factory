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
 * How the run itself ended, which says nothing about the business result: a completed run may hold a
 * rejected claim. The live region stays mounted so that a run finishing on screen is announced.
 */
export function RunStatus({
  status,
  visible = true,
}: {
  status: RunStatusValue;
  /** False keeps the region but shows nothing, for a run that needs no status line. */
  visible?: boolean;
}) {
  const t = useTranslations("RunOutcome");
  const label = useRunStatusLabel();
  // Out of the flex flow while empty, so it adds no gap.
  return (
    <Box
      role="status"
      pos={visible && status !== "running" ? undefined : "absolute"}
    >
      {visible && status !== "running" && (
        <Group gap={6} wrap="nowrap">
          <Text size="xs" c="dimmed">
            {t("runStatus")}
            {": "}
          </Text>
          <Badge color={colors[status]} variant="light">
            {label(status)}
          </Badge>
        </Group>
      )}
    </Box>
  );
}
