"use client";

import {
  Alert,
  Button,
  Group,
  Paper,
  Stack,
  Text,
  Textarea,
  VisuallyHidden,
} from "@mantine/core";
import { IconPencil } from "@tabler/icons-react";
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
import { useState, type FormEvent } from "react";

import { client } from "@/modules/auth/client";
import { downloadKnowledgeDocument } from "../lib/download-knowledge";
import { errorMessage } from "../lib/format";
import { known } from "../lib/openui-known";
import type { OnAnswer, OnReply } from "../lib/reply";
import type { RunView } from "../lib/run-state";
import classes from "./agent.module.css";
import { AgentAnswer } from "./agent-answer";
import { AgentAvatar } from "./agent-avatar";
import { AiGeneratedMark } from "./ai-disclosure";
import { CopyAction, IconAction } from "./icon-action";
import { RunActions, type RunStop } from "./run-actions";
import { RunMcpApps } from "./mcp-app";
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
  onBranch,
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
  /** Regenerates this turn, or with a task sends it again edited. Absent while that is not possible. */
  onBranch?: (task?: string) => Promise<void>;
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
  const [draft, setDraft] = useState<string | null>(null);
  const [branching, setBranching] = useState(false);
  const [branchError, setBranchError] = useState<string | null>(null);

  async function branch(task?: string) {
    if (!onBranch || branching) return;
    setBranching(true);
    setBranchError(null);
    try {
      await onBranch(task);
      setDraft(null);
    } catch (cause) {
      setBranchError(errorMessage(cause));
    } finally {
      setBranching(false);
    }
  }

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
        {draft === null ? (
          <>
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
            <Group className={classes.actions} gap={2}>
              <CopyAction text={run.task} label={t("copyMessage")} />
              {onBranch && (
                <IconAction
                  label={t("editMessage")}
                  onClick={() => setDraft(run.task)}
                >
                  <IconPencil size={16} aria-hidden />
                </IconAction>
              )}
            </Group>
          </>
        ) : (
          <Stack
            component="form"
            gap="xs"
            w="100%"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              void branch(draft.trim());
            }}
          >
            <Textarea
              aria-label={t("editMessage")}
              value={draft}
              onChange={(event) => setDraft(event.currentTarget.value)}
              autosize
              maxRows={12}
              autoFocus
            />
            <Text size="xs" c="dimmed">
              {t("branchNotice")}
            </Text>
            <Group justify="end" gap="xs">
              <Button
                variant="default"
                size="xs"
                onClick={() => setDraft(null)}
              >
                {t("editCancel")}
              </Button>
              <Button
                type="submit"
                size="xs"
                loading={branching}
                disabled={!onBranch || !draft.trim()}
              >
                {t("editSend")}
              </Button>
            </Group>
          </Stack>
        )}
        {branchError && (
          <Alert color="red" role="alert">
            {branchError}
          </Alert>
        )}
      </Stack>
      <Stack gap="md" className={classes.message}>
        <Group gap="sm" wrap="nowrap">
          <AgentAvatar name={run.agent} size={22} />
          <Text size="xs" fw={600} className={classes["answer-author"]}>
            {run.agent}
          </Text>
          <AiGeneratedMark />
        </Group>
        <RunSteps run={run} />
        <RunMcpApps run={run} />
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
          regenerating={branching}
          onRegenerate={onBranch && (() => void branch())}
        />
      </Stack>
    </Stack>
  );
}
