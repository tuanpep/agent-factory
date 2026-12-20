"use client";

import { Alert, Badge, Group, Text } from "@mantine/core";
import { IconActivity, IconPlayerStopFilled } from "@tabler/icons-react";
import { useTranslations } from "next-intl";

import type { RunView } from "../lib/run-state";
import classes from "./agent.module.css";
import { CopyAction, IconAction } from "./icon-action";

const statusColor: Record<
  Exclude<RunView["status"], "running" | "completed">,
  string
> = {
  max_steps: "orange",
  looped: "orange",
  blocked: "red",
  budget_exceeded: "orange",
  aborted: "gray",
  failed: "red",
  interrupted: "gray",
};

export type RunStop = {
  stopping: boolean;
  error: string | null;
  onStop: () => void;
};

/** `pinned` keeps the actions in view; otherwise they appear on hover or focus. */
export function RunActions({
  run,
  pinned,
  onOpenActivity,
  stop,
}: {
  run: RunView;
  pinned: boolean;
  onOpenActivity: () => void;
  stop: RunStop;
}) {
  const t = useTranslations("Agent");
  const { stopping, error, onStop } = stop;
  const { status } = run;
  const running = status === "running";

  return (
    <>
      <Group gap="xs">
        {status !== "running" && status !== "completed" && (
          <Badge color={statusColor[status]} variant="light">
            {t(`status.${status}`)}
          </Badge>
        )}
        <Group
          gap={2}
          className={classes.actions}
          data-pinned={pinned || running || undefined}
        >
          {run.answer !== null && (
            <CopyAction text={run.answer} label={t("copyAnswer")} />
          )}
          <IconAction label={t("activityLabel")} onClick={onOpenActivity}>
            <IconActivity size={16} aria-hidden />
          </IconAction>
          {running && (
            <IconAction
              label={stopping ? t("stopping") : t("stop")}
              loading={stopping}
              onClick={onStop}
            >
              <IconPlayerStopFilled size={16} aria-hidden />
            </IconAction>
          )}
        </Group>
      </Group>
      {((running && stopping) || status === "aborted") && (
        <Text size="xs" c="dimmed">
          {t("stopNotice")}
        </Text>
      )}
      {running && error && (
        <Alert color="red" role="alert">
          {error}
        </Alert>
      )}
    </>
  );
}
