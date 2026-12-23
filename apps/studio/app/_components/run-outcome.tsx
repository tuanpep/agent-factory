"use client";

import { Button, Group, Stack, Text } from "@mantine/core";
import type { Artifact } from "@xone/contracts/artifact";
import { Client } from "@xone/contracts/client";
import type { Event } from "@xone/contracts/event";
import type { Knowledge } from "@xone/contracts/knowledge";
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
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { client } from "@/app/_lib/client";
import { downloadBlob } from "@/app/_lib/download";

/** A run's outcome and steps, read from the same timeline as the reply in Chat. */
export function RunOutcome({
  run,
  events,
  reconnecting,
}: {
  run: Run.Info;
  events: Event.Info[];
  reconnecting: boolean;
}) {
  const t = useTranslations("RunDetail");
  const view = RunTimeline.fold(run, events);
  const answer = RunTimeline.answerText(view);
  // Files can appear while the run works, and the end of the run settles the list.
  const revision = events.filter(
    (event) =>
      event.type === "run.finished" ||
      (event.type === "tool.finished" && event.tool === "write_file"),
  ).length;
  return (
    <Stack gap="sm">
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
      <PendingAsks view={view} />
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
      <RunSources citations={view.citations} onDownload={downloadSource} />
      <RunFiles runID={run.id} revision={revision} />
      <Steps view={view} />
    </Stack>
  );
}

/** What the run waits for, shown to read only: this screen does not answer for it. */
function PendingAsks({ view }: { view: RunTimeline.Info }) {
  if (view.status !== "running") return null;
  return view.trace.map((item) => {
    if (item.kind !== "tool") return null;
    const key = `${item.step}:${item.callID}`;
    if (item.permission?.state === "pending")
      return (
        <RunApproval
          key={item.permission.request.id}
          tool={item.tool}
          agentName={view.agent}
          resources={item.permission.request.resources}
          arguments={item.permission.request.arguments}
        />
      );
    if (item.input?.state === "pending")
      return (
        <RunQuestion
          key={key}
          agentName={view.agent}
          question={item.input.request.question}
          choices={item.input.request.choices}
        />
      );
    return item.connection?.state === "pending" ? (
      <RunConnection key={key} toolbox={item.connection.request.toolbox} />
    ) : null;
  });
}

function Steps({ view }: { view: RunTimeline.Info }) {
  const t = useTranslations("RunOutcome");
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
          <RunCall
            key={key}
            call={item}
            state={RunTimeline.toolState(item, ended)}
          />
        );
      })}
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
