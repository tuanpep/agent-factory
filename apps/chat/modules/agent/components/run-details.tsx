"use client";

import { Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";

import type { RunView } from "../lib/run-state";
import { AiGeneratedMark } from "./ai-disclosure";
import classes from "./agent.module.css";
import { RunArtifacts } from "./run-artifacts";
import { RunTrace } from "./run-trace";

/** Everything recorded about one run, for the Activity panel. */
export function RunDetails({
  run,
  onOpen,
  onRetryArtifacts,
}: {
  run: RunView;
  onOpen: (runID: string) => Promise<void>;
  onRetryArtifacts: () => Promise<void>;
}) {
  const t = useTranslations("Agent");
  return (
    <Stack gap="sm">
      <Text size="xs" c="dimmed">
        {t("stats", {
          steps: run.steps,
          tools: run.toolCalls,
          errors: run.toolErrors,
          tokens: run.usage?.total ?? 0,
        })}
      </Text>
      {/* The conversation streams its own runs; a delegated run streams only here. */}
      {run.parentRunID && run.typing && (
        <div>
          <Text size="xs" c="dimmed">
            {t("streamPreview")}
          </Text>
          <AiGeneratedMark />
          <Text size="sm" className={classes.text}>
            {run.typing.text}
          </Text>
        </div>
      )}
      <RunTrace run={run} onOpen={onOpen} />
      {run.parentRunID && <RunArtifacts run={run} onRetry={onRetryArtifacts} />}
    </Stack>
  );
}
