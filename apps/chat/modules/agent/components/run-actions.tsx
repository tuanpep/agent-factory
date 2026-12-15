"use client";

import { Alert, Badge, Group, Text } from "@mantine/core";
import { IconActivity, IconPlayerStopFilled } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { errorMessage } from "../lib/format";
import type { RunView } from "../lib/run-state";
import classes from "./agent.module.css";
import { CopyAction, IconAction } from "./icon-action";

const statusColor: Record<
  Exclude<RunView["status"], "running" | "completed">,
  string
> = {
  max_steps: "orange",
  looped: "orange",
  budget_exceeded: "orange",
  aborted: "gray",
  failed: "red",
  interrupted: "gray",
};

/** `pinned` keeps the actions in view; otherwise they appear on hover or focus. */
export function RunActions({
  run,
  pinned,
  onOpenActivity,
  onCancel,
}: {
  run: RunView;
  pinned: boolean;
  onOpenActivity: () => void;
  onCancel: () => Promise<void>;
}) {
  const t = useTranslations("Agent");
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState<string | null>(null);
  const { status } = run;
  const running = status === "running";

  async function stop() {
    setStopping(true);
    setStopError(null);
    await onCancel().catch((error: unknown) => {
      setStopError(errorMessage(error));
      setStopping(false);
    });
  }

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
              onClick={() => void stop()}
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
      {stopError && (
        <Alert color="red" role="alert">
          {stopError}
        </Alert>
      )}
    </>
  );
}
