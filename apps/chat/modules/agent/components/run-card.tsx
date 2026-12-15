"use client";

import {
  Alert,
  Group,
  Paper,
  Stack,
  Text,
  VisuallyHidden,
} from "@mantine/core";
import { useTranslations } from "next-intl";

import type { OnReply } from "../lib/reply";
import { pendingApprovals, type RunView } from "../lib/run-state";
import classes from "./agent.module.css";
import { AgentAnswer } from "./agent-answer";
import { AgentAvatar } from "./agent-avatar";
import { CopyAction } from "./icon-action";
import { RunActions } from "./run-actions";
import { DelegatedDecisions, RunApprovals } from "./run-approvals";
import { RunArtifacts } from "./run-artifacts";
import { RunProgress, RunSteps } from "./run-steps";

/** One turn: the user's message, then the agent's reply from its steps to its actions. */
export function RunCard({
  run,
  delegated,
  latest,
  onReply,
  onCancel,
  onOpenActivity,
  onRetryArtifacts,
  reconnecting,
}: {
  run: RunView;
  delegated: RunView[];
  latest: boolean;
  onReply: OnReply;
  onCancel: () => Promise<void>;
  onOpenActivity: () => void;
  onRetryArtifacts: () => Promise<void>;
  reconnecting: boolean;
}) {
  const t = useTranslations("Agent");
  const text = run.answer ?? run.typing?.text;

  return (
    <Stack component="article" id={`run-${run.runID}`} gap="sm">
      <Stack gap={4} align="end" className={classes.message}>
        <VisuallyHidden>{t("you")}</VisuallyHidden>
        <Paper px="md" py="sm" radius="lg" className={classes.prompt} maw="90%">
          <Text className={classes.text}>{run.task}</Text>
        </Paper>
        <Group className={classes.actions}>
          <CopyAction text={run.task} label={t("copyMessage")} />
        </Group>
      </Stack>
      <Stack gap="sm" className={classes.message}>
        <Group gap="xs" wrap="nowrap">
          <AgentAvatar name={run.agent} size={28} />
          <Text size="sm" fw={600} className={classes["answer-author"]}>
            {run.agent}
          </Text>
        </Group>
        <RunSteps run={run} />
        {[run, ...delegated].map((item) => (
          <RunApprovals key={item.runID} run={item} onReply={onReply} />
        ))}
        {delegated.map((child) => (
          <DelegatedDecisions key={child.runID} run={child} />
        ))}
        {text && <AgentAnswer answer={text} streaming={run.answer === null} />}
        {run.error && (
          <Alert color="red" title={t("errorTitle")}>
            {run.error}
          </Alert>
        )}
        <RunArtifacts run={run} onRetry={onRetryArtifacts} />
        <RunProgress
          run={run}
          waiting={[run, ...delegated].some((item) => pendingApprovals(item))}
          reconnecting={reconnecting}
        />
        <RunActions
          run={run}
          pinned={latest}
          onOpenActivity={onOpenActivity}
          onCancel={onCancel}
        />
      </Stack>
    </Stack>
  );
}
