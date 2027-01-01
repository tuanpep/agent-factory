"use client";

import { Button, Group, Stack, Text } from "@mantine/core";
import type { Artifact } from "@xone/contracts/artifact";
import { Client } from "@xone/contracts/client";
import type { Connection } from "@xone/contracts/connection";
import type { Event } from "@xone/contracts/event";
import type { Knowledge } from "@xone/contracts/knowledge";
import type { Permission } from "@xone/contracts/permission";
import type { Run } from "@xone/contracts/run";
import { RunTimeline } from "@xone/contracts/run-timeline";
import { RunApproval } from "@xone/ui/components/run-approval";
import { RunCall } from "@xone/ui/components/run-call";
import { RunConnection } from "@xone/ui/components/run-connection";
import { RunError } from "@xone/ui/components/run-error";
import { RunFileDownload } from "@xone/ui/components/run-file-download";
import { RunNote } from "@xone/ui/components/run-note";
import {
  RunQuestion,
  RunQuestionRecord,
} from "@xone/ui/components/run-question";
import { RunResult } from "@xone/ui/components/run-result";
import { RunSources } from "@xone/ui/components/run-sources";
import { RunStatus } from "@xone/ui/components/run-status";
import { RunToolIssues } from "@xone/ui/components/run-tool-issues";
import { RunWarnings } from "@xone/ui/components/run-warnings";
import { RunWrites } from "@xone/ui/components/run-writes";
import { useTranslations } from "next-intl";
import { useEffect, useState, type ReactNode } from "react";

import { client } from "@/app/_lib/client";
import { downloadBlob } from "@/app/_lib/download";
import { useRunEvents } from "@/app/_lib/use-run-events";

export type RunActions = {
  reply: (
    requestID: string,
    reply: Permission.Reply,
    message?: string,
    remember?: boolean,
    edit?: Permission.Edit,
  ) => Promise<unknown>;
  answer: (
    runID: string,
    requestID: string,
    answer: string,
  ) => Promise<unknown>;
  connect: (request: Connection.Request) => ReactNode;
};

/** A run's outcome and steps, read from the same timeline as the reply in Chat. */
export function RunOutcome({
  run,
  events,
  reconnecting,
  actions,
}: {
  run: Run.Info;
  events: Event.Info[];
  reconnecting: boolean;
  /** How to answer what the run waits for. Without it the asks are shown to read only. */
  actions?: RunActions;
}) {
  const t = useTranslations("RunDetail");
  const view = RunTimeline.fold(run, events);
  const answer = RunTimeline.answerText(view);
  const children = RunTimeline.runningChildren(view);
  // Files can appear while the run works, and the end of the run settles the list.
  const revision = events.filter(
    (event) =>
      event.type === "run.finished" ||
      (event.type === "tool.finished" && event.tool === "write_file"),
  ).length;
  return (
    <Stack
      gap="sm"
      role="group"
      aria-label={t("run")}
      // Where the keyboard goes once the person has answered what the run asked.
      tabIndex={-1}
      data-run-focus
    >
      <RunStatus
        status={view.status}
        stopReason={view.stopReason}
        waiting={RunTimeline.waiting(view)}
      />
      {reconnecting && (
        <Text size="sm" c="dimmed" role="status">
          {t("reconnecting")}
        </Text>
      )}
      {children.length > 0 && (
        <Text size="sm" c="dimmed">
          {t("runningChildren", {
            names: children.map((item) => item.subagent.agent).join(", "),
          })}
        </Text>
      )}
      <PendingAsks view={view} actions={actions} />
      {answer && (
        <Stack gap={2}>
          <Text size="xs" fw={600} c="dimmed">
            {t("answer")}
          </Text>
          <Text
            size="sm"
            style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
          >
            {answer}
          </Text>
        </Stack>
      )}
      <RunError message={view.error} />
      <RunResult value={view.output} />
      <RunWarnings warnings={view.warnings} />
      <RunToolIssues issues={RunTimeline.problems(view)} />
      <RunWrites
        revision={RunTimeline.unknownWrites(view)}
        load={() => client.run.writes(run.id)}
        onReview={(writeID, finding) =>
          client.run.review(run.id, writeID, finding)
        }
      />
      <RunSources citations={view.citations} onDownload={downloadSource} />
      <RunFiles runID={run.id} revision={revision} />
      <Steps view={view} />
    </Stack>
  );
}

/** What the run waits for, and what its delegated runs wait for where the person can answer. */
function PendingAsks({
  view,
  actions,
}: {
  view: RunTimeline.Info;
  actions?: RunActions;
}) {
  const t = useTranslations("RunDetail");
  if (view.status !== "running") return null;
  const waiting = RunTimeline.waiting(view) !== undefined;
  return (
    <>
      {view.trace.map((item) => {
        if (item.kind !== "tool") return null;
        const key = `${item.step}:${item.callID}`;
        if (item.permission?.state === "pending") {
          const request = item.permission.request;
          return (
            <RunApproval
              key={request.id}
              tool={item.tool}
              agentName={view.agent}
              resources={request.resources}
              arguments={request.arguments}
              edited={(request.attempt ?? 1) > 1}
              onReply={
                actions &&
                ((...[value, message, remember, edit]) =>
                  actions.reply(request.id, value, message, remember, edit))
              }
              load={() => client.wait.settled(request.id)}
            />
          );
        }
        if (item.input?.state === "pending") {
          const request = item.input.request;
          return (
            <RunQuestion
              key={request.id}
              agentName={view.agent}
              question={request.question}
              choices={request.choices}
              onAnswer={
                actions &&
                ((answer) => actions.answer(view.runID, request.id, answer))
              }
              load={() => client.wait.settled(request.id)}
            />
          );
        }
        if (item.connection?.state === "pending")
          return (
            <RunConnection
              key={key}
              toolbox={item.connection.request.toolbox}
              load={loadOf(item.connection.request.id)}
            >
              {actions?.connect(item.connection.request)}
            </RunConnection>
          );
        return actions && item.subagent && !item.subagent.status ? (
          <DelegatedAsks
            key={key}
            runID={item.subagent.childRunID}
            actions={actions}
          />
        ) : null;
      })}
      {actions && waiting && (
        <Text size="xs" c="dimmed">
          {t("waitsInServer")}
        </Text>
      )}
    </>
  );
}

function loadOf(requestID: string) {
  return () => client.wait.settled(requestID);
}

/** A delegated run asks on its own events, so they are followed while it works. */
function DelegatedAsks({
  runID,
  actions,
}: {
  runID: string;
  actions: RunActions;
}) {
  const [run, setRun] = useState<Run.Info>();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    // The child can be announced a moment before it is stored.
    const load = () =>
      void client.run.get(runID).then(
        (found) => {
          if (!stopped) setRun(found);
        },
        () => {
          if (!stopped) timer = setTimeout(load, 1000);
        },
      );
    load();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [runID]);
  return run ? <ChildAsks run={run} actions={actions} /> : null;
}

function ChildAsks({ run, actions }: { run: Run.Info; actions: RunActions }) {
  const { events } = useRunEvents(run.id, run.status === "running");
  return <PendingAsks view={RunTimeline.fold(run, events)} actions={actions} />;
}

function Steps({ view }: { view: RunTimeline.Info }) {
  const t = useTranslations("RunOutcome");
  // Delegated runs whose own steps are shown under their call.
  const [opened, setOpened] = useState<string[]>([]);
  const questions = RunTimeline.questions(view);
  const steps = RunTimeline.steps(view);
  if (steps.length === 0) return null;
  const ended = view.status !== "running";
  return (
    <Stack component="section" aria-label={t("steps")} gap="xs">
      <Text size="xs" fw={600} c="dimmed">
        {t("steps")}
      </Text>
      {steps.map((item, index) => {
        if (item.kind !== "tool")
          return <RunNote key={`${item.kind}-${index}`} item={item} />;
        const key = `${item.step}:${item.callID}`;
        const asked = questions.find(
          (exchange) =>
            exchange.item.step === item.step &&
            exchange.item.callID === item.callID,
        );
        return asked ? (
          <RunQuestionRecord
            key={key}
            agentName={view.agent}
            question={asked.request.question}
            answer={asked.answer}
            timedOut={asked.timedOut}
          />
        ) : (
          <Stack key={key} gap="xs">
            <RunCall
              call={item}
              state={RunTimeline.toolState(item, ended)}
              onOpenRun={(runID) =>
                setOpened((ids) =>
                  ids.includes(runID)
                    ? ids.filter((id) => id !== runID)
                    : [...ids, runID],
                )
              }
            />
            {item.subagent && opened.includes(item.subagent.childRunID) ? (
              <DelegatedRun runID={item.subagent.childRunID} />
            ) : null}
          </Stack>
        );
      })}
    </Stack>
  );
}

/** What happened inside one delegated call: how it ended, its steps and its answer. */
function DelegatedRun({ runID }: { runID: string }) {
  const t = useTranslations("RunDetail");
  const [run, setRun] = useState<Run.Info>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void client.run.get(runID).then(setRun, () => setFailed(true));
  }, [runID]);
  if (failed)
    return (
      <Text size="xs" c="dimmed" role="status">
        {t("delegatedFailed")}
      </Text>
    );
  return run ? <DelegatedSteps run={run} /> : null;
}

function DelegatedSteps({ run }: { run: Run.Info }) {
  const t = useTranslations("RunDetail");
  const { events } = useRunEvents(run.id, run.status === "running");
  const view = RunTimeline.fold(run, events);
  const answer = RunTimeline.answerText(view);
  return (
    <Stack
      gap="xs"
      pl="md"
      role="group"
      aria-label={t("delegatedRun", { agent: view.agent })}
    >
      <RunStatus status={view.status} stopReason={view.stopReason} />
      <RunError message={view.error} />
      <Steps view={view} />
      {answer && (
        <Text
          size="sm"
          style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
        >
          {answer}
        </Text>
      )}
    </Stack>
  );
}

async function downloadSource(citation: Knowledge.Citation) {
  downloadBlob(
    await client.knowledge.download(
      citation.knowledgeBaseID,
      citation.documentID,
    ),
    citation.documentName,
  );
}

/** Only the files the API lists for this run get a download; a declared but missing one is a warning. */
function RunFiles({ runID, revision }: { runID: string; revision: number }) {
  const t = useTranslations("RunDetail");
  const [files, setFiles] = useState<Artifact.Info[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void client.run.artifacts(runID, controller.signal).then(
      (found) => {
        if (controller.signal.aborted) return;
        setFiles(found);
        setFailed(false);
      },
      () => {
        if (!controller.signal.aborted) setFailed(true);
      },
    );
    return () => controller.abort();
  }, [runID, revision, attempt]);

  if (files.length === 0 && !failed) return null;
  return (
    <Stack gap="xs" role="group" aria-label={t("files")}>
      <Text size="xs" fw={600} c="dimmed">
        {t("files")}
      </Text>
      {files.map((file) => (
        <RunFile key={file.id} runID={runID} file={file} />
      ))}
      {failed && (
        <Group gap="xs">
          <Text size="xs" c="dimmed" role="status">
            {t("filesFailed")}
          </Text>
          <Button
            variant="subtle"
            size="compact-xs"
            onClick={() => setAttempt((value) => value + 1)}
          >
            {t("retry")}
          </Button>
        </Group>
      )}
    </Stack>
  );
}

function RunFile({ runID, file }: { runID: string; file: Artifact.Info }) {
  return (
    <Group gap="xs">
      <Text size="sm" style={{ overflowWrap: "anywhere" }}>
        {file.filename}
      </Text>
      <RunFileDownload
        filename={file.filename}
        onDownload={async () => {
          const response = await client.run.download(runID, file.id);
          downloadBlob(await response.blob(), file.filename);
        }}
        isUnavailable={(cause) =>
          cause instanceof Client.Error && cause.status === 404
        }
      />
    </Group>
  );
}
