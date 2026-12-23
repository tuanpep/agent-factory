"use client";

import {
  Alert,
  Group,
  Paper,
  Stack,
  Text,
  VisuallyHidden,
} from "@mantine/core";
import { RunResult, visibleAnswer } from "@xone/ui/components/run-result";
import { RunSources } from "@xone/ui/components/run-sources";
import { RunToolIssues } from "@xone/ui/components/run-tool-issues";
import { RunWarnings } from "@xone/ui/components/run-warnings";
import { useTranslations } from "next-intl";

import { downloadKnowledgeDocument } from "../lib/download-knowledge";
import type { OnAnswer, OnReply } from "../lib/reply";
import {
  currentPlan,
  questionExchanges,
  toolFacts,
  type RunView,
} from "../lib/run-state";
import classes from "./agent.module.css";
import { AgentAnswer } from "./agent-answer";
import { AgentAvatar } from "./agent-avatar";
import { QuestionHistory } from "./approval-prompt";
import { CopyAction } from "./icon-action";
import { RunActions, type RunStop } from "./run-actions";
import { DelegatedDecisions, RunApprovals } from "./run-approvals";
import { RunArtifacts } from "./run-artifacts";
import { RunProgress } from "./run-progress";
import { RunSteps } from "./run-steps";

/** One turn: the user's message, then the agent's reply from its steps to its actions. */
export function RunCard({
  run,
  delegated,
  latest,
  onReply,
  onAnswer,
  stop,
  onOpenActivity,
  onRetryArtifacts,
  reconnecting,
}: {
  run: RunView;
  delegated: RunView[];
  latest: boolean;
  onReply: OnReply;
  onAnswer: OnAnswer;
  stop: RunStop;
  onOpenActivity: () => void;
  onRetryArtifacts: () => Promise<void>;
  reconnecting: boolean;
}) {
  const t = useTranslations("Agent");
  const text =
    run.answer === null
      ? run.typing?.text
      : visibleAnswer(run.answer, run.output);
  const streaming = run.status === "running" && run.answer === null;
  const plan = currentPlan(run);
  const questions = questionExchanges(run);

  return (
    <Stack component="article" id={`run-${run.runID}`} gap="md">
      <Stack gap={4} align="end" className={classes.message}>
        <VisuallyHidden>{t("you")}</VisuallyHidden>
        <Paper
          px="md"
          py="sm"
          radius="lg"
          withBorder={false}
          bg="var(--chat-prompt)"
          className={classes.prompt}
        >
          <Text className={classes.text}>{run.task}</Text>
        </Paper>
        <Group className={classes.actions}>
          <CopyAction text={run.task} label={t("copyMessage")} />
        </Group>
      </Stack>
      <Stack gap="md" className={classes.message}>
        <Group gap="sm" wrap="nowrap">
          <AgentAvatar name={run.agent} size={22} />
          <Text size="xs" fw={600} className={classes["answer-author"]}>
            {run.agent}
          </Text>
        </Group>
        <RunSteps run={run} />
        {plan && <AgentAnswer answer={plan.text} />}
        {[run, ...delegated].map((item) => (
          <RunApprovals
            key={item.runID}
            run={item}
            onReply={onReply}
            onAnswer={onAnswer}
          />
        ))}
        {questions.map((exchange) => (
          <QuestionHistory
            key={`${exchange.item.step}:${exchange.item.callID}:question`}
            agentName={run.agent}
            exchange={exchange}
            showText={plan?.step !== exchange.item.step}
          />
        ))}
        {delegated.map((child) => (
          <DelegatedDecisions key={child.runID} run={child} />
        ))}
        {(streaming || text) && (
          <AgentAnswer answer={text ?? ""} streaming={streaming} />
        )}
        {run.error && (
          <Alert color="red" title={t("errorTitle")}>
            {run.error}
          </Alert>
        )}
        <RunResult value={run.output} />
        <RunWarnings warnings={run.warnings} />
        <RunToolIssues
          calls={run.trace.flatMap((item) =>
            item.kind === "tool" ? [toolFacts(item)] : [],
          )}
          ended={run.status !== "running"}
        />
        <RunSources
          citations={run.citations}
          onDownload={downloadKnowledgeDocument}
        />
        <RunArtifacts run={run} onRetry={onRetryArtifacts} />
        <RunProgress
          run={run}
          delegated={delegated}
          reconnecting={reconnecting}
          stopping={stop.stopping}
        />
        <RunActions
          run={run}
          pinned={latest}
          onOpenActivity={onOpenActivity}
          stop={stop}
        />
      </Stack>
    </Stack>
  );
}
