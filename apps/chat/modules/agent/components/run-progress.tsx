"use client";

import { Group, Loader, Text } from "@mantine/core";
import { summarizeArguments } from "@xone/ui/components/run-call";
import { useInterval } from "@mantine/hooks";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { currentActivity, type RunView } from "../lib/run-state";

/** A phase shorter than this shows no time, so quick steps do not flicker. */
const SHOW_ELAPSED_AFTER_S = 5;

/** What the run is doing now, from its first thought to its last word. An approval prompt speaks for itself. */
export function RunProgress({
  run,
  delegated,
  reconnecting,
  stopping,
}: {
  run: RunView;
  delegated: RunView[];
  reconnecting: boolean;
  stopping: boolean;
}) {
  const t = useTranslations("Agent");
  const activity = currentActivity(run);
  if (!activity) return null;
  const waiting = [run, ...delegated].some(
    (item) => currentActivity(item)?.kind === "waiting",
  );
  // A wait ends the AG-UI stream and Chat opens it again. The prompt is the decision; do not call that reconnecting.
  if (waiting && !stopping) return null;

  const settling = reconnecting || stopping;
  const call =
    !settling && activity.kind === "running" && activity.calls.length === 1
      ? activity.calls[0]
      : undefined;
  return (
    <Group gap="xs" wrap="nowrap" mih="1.75rem">
      <Loader size="xs" type="dots" aria-hidden style={{ flex: "none" }} />
      {/* Only the phase is announced: the target can be long and the time changes every second. */}
      <Text
        size="sm"
        role="status"
        truncate
        flex={call ? "none" : undefined}
        maw={call ? "60%" : undefined}
      >
        {reconnecting
          ? t("reconnecting")
          : stopping
            ? t("stopping")
            : describe(run)}
      </Text>
      {call && !call.subagent && (
        <Text size="sm" c="dimmed" truncate miw={0}>
          {summarizeArguments(call.arguments)}
        </Text>
      )}
      {!settling && activity.kind !== "responding" && (
        <Elapsed since={run.since} />
      )}
    </Group>
  );

  function describe(item: RunView): string {
    const now = currentActivity(item);
    switch (now?.kind) {
      case "responding":
        return t("responding");
      case "retrying":
        return t("retrying", { attempt: now.attempt });
      case "running":
        return t("runningTool", {
          tool: [...new Set(now.calls.map((running) => running.tool))].join(
            ", ",
          ),
        });
      case "agents": {
        if (now.calls.length > 1)
          return t("waitingOnAgents", {
            count: now.calls.length,
            agents: now.calls.map((call) => call.subagent.agent).join(", "),
          });
        const { subagent } = now.calls[0];
        const child = delegated.find(
          (candidate) => candidate.runID === subagent.childRunID,
        );
        return child && currentActivity(child)
          ? t("delegatedActivity", {
              agent: subagent.agent,
              activity: describe(child),
            })
          : t("subagentRunning", { agent: subagent.agent });
      }
      default:
        return t("thinking");
    }
  }
}

function Elapsed({ since }: { since: string }) {
  const t = useTranslations("Agent");
  const [now, setNow] = useState(() => Date.now());
  useInterval(() => setNow(Date.now()), 1000, { autoInvoke: true });
  const seconds = Math.floor((now - Date.parse(since)) / 1000);
  if (seconds < SHOW_ELAPSED_AFTER_S) return null;
  return (
    <Text span size="xs" c="dimmed" flex="none">
      {seconds < 60
        ? t("durationSeconds", { seconds })
        : t("durationMinutes", {
            minutes: Math.floor(seconds / 60),
            seconds: seconds % 60,
          })}
    </Text>
  );
}
