import {
  Alert,
  Button,
  Group,
  Stack,
  Text,
  ThemeIcon,
  Title,
  VisuallyHidden,
} from "@mantine/core";
import { IconSparkles } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { RunTimeline } from "@xone/contracts/run-timeline";
import { type RunView } from "../lib/run-state";
import type { useAgentRuns } from "../lib/use-agent-runs";
import type { RunStop } from "./run-actions";
import { AiDisclosure } from "./ai-disclosure";
import { McpAppFrames } from "./mcp-app";
import { RunCard } from "./run-card";
import { Transcript } from "./transcript";
import { TurnSkeleton } from "./workspace-skeleton";

export function ChatThread({
  threadKey,
  history,
  state,
  turns,
  session,
  byID,
  stopFor,
  onBranch,
  onOpenActivity,
}: {
  threadKey: string;
  history: boolean;
  state: ReturnType<typeof useAgentRuns>;
  turns: RunView[];
  session: ReturnType<typeof useAgentRuns>["sessions"][number] | undefined;
  byID: ReadonlyMap<string, RunView>;
  stopFor: (runID: string) => RunStop;
  onBranch: (runID: string, task?: string) => Promise<void>;
  onOpenActivity: (id: string) => void;
}) {
  const t = useTranslations("Agent");
  const delegated = turns.flatMap((run) => delegatedRuns(run, byID));
  const needsApproval = [...turns, ...delegated].some(
    (run) => RunTimeline.pendingApprovals(run) > 0,
  );
  const latestAnswerIndex = turns.findLastIndex((run) => run.answer);
  const latestAnswer = turns[latestAnswerIndex];
  const busy = [...turns, ...delegated].some((run) => run.status === "running");
  const followUp =
    history || busy
      ? undefined
      : (task: string) =>
          state.start(task, session?.agentID ?? null, () => undefined);
  return (
    <Transcript
      key={threadKey}
      label={history ? t("runHistory") : t("transcript")}
      jumpLabel={t("jumpLatest")}
      empty={turns.length === 0}
    >
      <VisuallyHidden role="status">
        {needsApproval
          ? t("approvalTitle")
          : latestAnswer &&
            t("answerReady", {
              agent: latestAnswer.agent,
              turn: latestAnswerIndex + 1,
            })}
      </VisuallyHidden>
      {state.error && (
        <Alert color="red" title={t("workspaceError")}>
          <Text size="sm">{state.error}</Text>
          <Button
            variant="subtle"
            size="compact-sm"
            onClick={() => void state.reload()}
          >
            {t("retry")}
          </Button>
        </Alert>
      )}
      {state.conversationError && (
        <Alert color="red" title={t("conversationError")}>
          <Text size="sm">{state.conversationError}</Text>
          <Button
            variant="subtle"
            size="compact-sm"
            onClick={() => void state.reloadConversation()}
          >
            {t("retry")}
          </Button>
        </Alert>
      )}
      {history && state.historyError && (
        <Alert color="red" title={t("workspaceError")}>
          <Text size="sm">{state.historyError}</Text>
          <Button
            variant="subtle"
            size="compact-sm"
            onClick={() => void state.reloadHistory()}
          >
            {t("retry")}
          </Button>
        </Alert>
      )}
      {(state.loading || state.conversationLoading || state.historyLoading) &&
        turns.length === 0 && (
          <Stack gap="xl" role="status" aria-busy="true">
            <VisuallyHidden>{t("loadingChat")}</VisuallyHidden>
            {[0, 1].map((turn) => (
              <TurnSkeleton key={turn} />
            ))}
          </Stack>
        )}
      {!state.loading &&
        !state.conversationLoading &&
        !state.conversationError &&
        !state.historyLoading &&
        !state.historyError &&
        turns.length === 0 &&
        (history ? (
          <Text ta="center" c="dimmed">
            {t("noStandaloneRuns")}
          </Text>
        ) : state.agents.length > 0 || session ? (
          <Group justify="center" gap="sm" wrap="nowrap">
            <ThemeIcon variant="transparent" size="lg">
              <IconSparkles size={28} aria-hidden />
            </ThemeIcon>
            <Title ta="center" order={2} fw={500}>
              {t("empty")}
            </Title>
          </Group>
        ) : (
          !state.error && (
            <Stack align="center" gap="sm">
              <Title order={2} size="h3">
                {t("noAgents")}
              </Title>
              <Text c="dimmed" ta="center">
                {t("configureAgent")}
              </Text>
            </Stack>
          )
        ))}
      {history && state.hasMoreHistory && (
        <Button variant="subtle" onClick={() => void state.loadMoreHistory()}>
          {t("olderRuns")}
        </Button>
      )}
      <McpAppFrames>
        {turns.map((run) => (
          <RunCard
            key={run.runID}
            run={run}
            delegated={delegatedRuns(run, byID)}
            latest={run === turns.at(-1)}
            onReply={state.reply}
            onAnswer={state.answer}
            stop={stopFor(run.runID)}
            reconnecting={state.reconnecting.has(run.runID)}
            onRetryArtifacts={() => state.refreshArtifacts(run.runID)}
            onOpenActivity={() => onOpenActivity(run.runID)}
            onFollowUp={followUp}
            // A handed-off agent's turn holds no message of the person's.
            onBranch={
              history || busy || run.parentRunID
                ? undefined
                : (task) => onBranch(run.runID, task)
            }
          />
        ))}
      </McpAppFrames>
      {history && <AiDisclosure />}
    </Transcript>
  );
}

export function delegatedRuns(
  root: RunView,
  byID: ReadonlyMap<string, RunView>,
) {
  const seen = new Set([root.runID]);
  const found: RunView[] = [];

  function visit(run: RunView) {
    for (const item of run.trace) {
      if (
        item.kind !== "tool" ||
        !item.subagent ||
        seen.has(item.subagent.childRunID)
      )
        continue;
      const child = byID.get(item.subagent.childRunID);
      if (!child) continue;
      seen.add(child.runID);
      found.push(child);
      visit(child);
    }
  }

  visit(root);
  return found;
}
