"use client";

import { Alert, Group, Text } from "@mantine/core";
import {
  IconActivity,
  IconPlayerStopFilled,
  IconRefresh,
  IconThumbDown,
  IconThumbUp,
} from "@tabler/icons-react";
import { RunTimeline } from "@xone/contracts/run-timeline";
import { RunStatus } from "@xone/ui/components/run-status";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { client } from "@/modules/auth/client";
import { errorMessage } from "../lib/format";
import type { RunView } from "../lib/run-state";
import classes from "./agent.module.css";
import { CopyAction, IconAction } from "./icon-action";
import { ShareExample } from "./share-example";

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
  onRegenerate,
  regenerating,
}: {
  run: RunView;
  pinned: boolean;
  onOpenActivity: () => void;
  stop: RunStop;
  onRegenerate?: () => void;
  regenerating?: boolean;
}) {
  const t = useTranslations("Agent");
  const { stopping, error, onStop } = stop;
  const { status } = run;
  const running = status === "running";

  return (
    <>
      <Group gap="xs">
        {/* A plain completed reply speaks for itself; a result or warning needs the run's status beside it. */}
        <RunStatus
          status={status}
          stopReason={run.stopReason}
          visible={
            status !== "completed" ||
            run.output !== undefined ||
            !!run.warnings?.length
          }
        />
        <Group
          gap={2}
          className={classes.actions}
          data-pinned={pinned || running || undefined}
        >
          {run.answer !== null && (
            <CopyAction
              text={
                RunTimeline.visibleAnswer(run.answer, run.output) ??
                JSON.stringify(run.output, null, 2)
              }
              label={t("copyAnswer")}
            />
          )}
          {onRegenerate && (
            <IconAction
              label={t("regenerate")}
              loading={regenerating}
              onClick={onRegenerate}
            >
              <IconRefresh size={16} aria-hidden />
            </IconAction>
          )}
          <IconAction label={t("activityLabel")} onClick={onOpenActivity}>
            <IconActivity size={16} aria-hidden />
          </IconAction>
          {!running && <FeedbackActions runID={run.runID} />}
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

/** Thumbs up/down on a finished run; each click records a user score through the feedback route. */
function FeedbackActions({ runID }: { runID: string }) {
  const t = useTranslations("Agent");
  const [rating, setRating] = useState<"up" | "down" | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function vote(next: "up" | "down") {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await client.run.feedback(runID, { rating: next });
      setRating(next);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <IconAction
        label={t("thumbsUp")}
        color={rating === "up" ? "green" : "gray"}
        loading={pending}
        onClick={() => void vote("up")}
      >
        <IconThumbUp size={16} aria-hidden />
      </IconAction>
      <IconAction
        label={t("thumbsDown")}
        color={rating === "down" ? "red" : "gray"}
        loading={pending}
        onClick={() => void vote("down")}
      >
        <IconThumbDown size={16} aria-hidden />
      </IconAction>
      {/* A changed rating offers sharing again, since the example carries the rating. */}
      {rating && <ShareExample key={rating} runID={runID} />}
      {error && (
        <Text size="xs" c="red" role="alert">
          {t("feedbackFailed")}
        </Text>
      )}
    </>
  );
}
