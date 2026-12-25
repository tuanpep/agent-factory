"use client";

import { Group, Paper, Stack, Text, VisuallyHidden } from "@mantine/core";
import { RunTimeline } from "@xone/contracts/run-timeline";
import dynamic from "next/dynamic";
import { RunError } from "@xone/ui/components/run-error";
import { RunQuestionRecord } from "@xone/ui/components/run-question";
import { RunResult } from "@xone/ui/components/run-result";
import { RunSources } from "@xone/ui/components/run-sources";
import { RunToolIssues } from "@xone/ui/components/run-tool-issues";
import { RunWarnings } from "@xone/ui/components/run-warnings";
import { RunWrites } from "@xone/ui/components/run-writes";
import { useTranslations } from "next-intl";

import { client } from "@/modules/auth/client";
import { downloadKnowledgeDocument } from "../lib/download-knowledge";
import { known } from "../lib/openui-known";
import type { OnAnswer, OnReply } from "../lib/reply";
import type { RunView } from "../lib/run-state";
import classes from "./agent.module.css";
import { AgentAnswer } from "./agent-answer";
import { AgentAvatar } from "./agent-avatar";
import { CopyAction } from "./icon-action";
import { RunActions, type RunStop } from "./run-actions";
import { DelegatedDecisions, RunApprovals } from "./run-approvals";
import { RunArtifacts } from "./run-artifacts";
import { RunProgress } from "./run-progress";
import { RunSteps } from "./run-steps";

const RunOpenUI = dynamic(
  async () => {
    Reflect.set(globalThis, Symbol.for("openui.devtools.autoMount"), true);
    return (await import("./run-openui")).RunOpenUI;
  },
  { ssr: false },
);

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
  onFollowUp,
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
  onFollowUp?: (task: string) => void | Promise<void>;
}) {
  const t = useTranslations("Agent");
  const text = RunTimeline.answerText(run);
  const streaming = run.status === "running" && run.answer === null;
  const presentation =
    !streaming && run.presentation && known(run.presentation)
      ? run.presentation
      : undefined;
  const plan = RunTimeline.currentPlan(run);
  const questions = RunTimeline.questions(run);

  return (
    <Stack
      component="article"
      id={`run-${run.runID}`}
      gap="md"
      // Where the keyboard goes once the person has answered what the run asked.
      tabIndex={-1}
      data-run-focus
    >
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
          <Stack
            key={`${exchange.item.step}:${exchange.item.callID}:question`}
            gap="md"
          >
            {plan?.step !== exchange.item.step && exchange.text && (
              <AgentAnswer answer={exchange.text} />
            )}
            <RunQuestionRecord
              agentName={run.agent}
              question={exchange.request.question}
              answer={exchange.answer}
              timedOut={exchange.timedOut}
            />
          </Stack>
        ))}
        {delegated.map((child) => (
          <DelegatedDecisions key={child.runID} run={child} />
        ))}
        {presentation ? (
          <RunOpenUI
            presentation={presentation}
            fallback={text ?? ""}
            onFollowUp={latest ? onFollowUp : undefined}
          />
        ) : (
          (streaming || text) && (
            <AgentAnswer answer={text ?? ""} streaming={streaming} />
          )
        )}
        <RunError message={run.error} />
        <RunResult value={run.output} />
        <RunWarnings warnings={run.warnings} />
        <RunToolIssues issues={RunTimeline.problems(run)} />
        {[run, ...delegated].map((item) => (
          <RunWrites
            key={item.runID}
            revision={RunTimeline.unknownWrites(item)}
            load={() => client.run.writes(item.runID)}
            onReview={(writeID, finding) =>
              client.run.review(item.runID, writeID, finding)
            }
          />
        ))}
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
