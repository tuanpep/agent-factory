"use client";

import { Alert, Button, Stack } from "@mantine/core";
import { IconEraser } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { PageHeader } from "@/modules/ui/components/page-header";

import { useAgentRuns } from "../lib/use-agent-runs";
import { RunCard } from "./run-card";
import { SavedApprovals } from "./saved-approvals";
import { RunToolbar } from "./run-toolbar";
import { StarterTasks } from "./starter-tasks";
import { TaskComposer } from "./task-composer";

/** Give the expense agent a task and watch each step as it happens. */
export function AgentConsole() {
  const t = useTranslations("Agent");
  const {
    runs: all,
    error,
    agents,
    agent,
    setAgent,
    sessions,
    sessionID,
    createSession,
    selectSession,
    open,
    start,
    cancel,
    reply,
    rules,
    loadRules,
    forget,
    clear,
  } = useAgentRuns();
  const end = useRef<HTMLDivElement>(null);
  const focus = useRef<string | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  // Inside a session only its runs show; a subagent run opened from a trace stays visible.
  const runs = sessionID
    ? all.filter((run) => run.sessionID === sessionID || run.runID === shown)
    : all;
  const count = runs.length;

  // Bring a run opened from a trace into view once its card is on the page.
  useEffect(() => {
    const card =
      focus.current && document.getElementById(`run-${focus.current}`);
    if (!card) return;
    card.scrollIntoView({ block: "center" });
    focus.current = null;
  }, [count]);

  async function openRun(runID: string) {
    focus.current = runID;
    setShown(runID);
    await open(runID);
    // Already on the page: no new card will trigger the effect.
    document
      .getElementById(`run-${runID}`)
      ?.scrollIntoView({ block: "center" });
  }

  return (
    <Stack gap="md" maw={880} mx="auto">
      <PageHeader
        title={t("title")}
        actions={
          <Button
            variant="subtle"
            color="gray"
            leftSection={<IconEraser size={16} aria-hidden />}
            onClick={clear}
            disabled={runs.every((run) => run.status === "running")}
          >
            {t("clear")}
          </Button>
        }
      />

      <RunToolbar
        agents={agents}
        agent={agent}
        onAgent={setAgent}
        sessions={sessions}
        sessionID={sessionID}
        onSession={(id) => void selectSession(id)}
        onNewSession={() => void createSession()}
      />

      <Stack gap="md" role="log" aria-live="polite" aria-label={t("runs")}>
        {count === 0 ? (
          <StarterTasks onPick={start} />
        ) : (
          runs.map((run) => (
            <RunCard
              key={run.runID}
              run={run}
              onReply={reply}
              onOpen={openRun}
              onCancel={() => cancel(run.runID)}
            />
          ))
        )}
      </Stack>

      {error && (
        <Alert color="red" title={t("errorTitle")}>
          {error}
        </Alert>
      )}

      <SavedApprovals rules={rules} onOpen={loadRules} onForget={forget} />

      <div ref={end} />
      <TaskComposer onSubmit={start} />
    </Stack>
  );
}
