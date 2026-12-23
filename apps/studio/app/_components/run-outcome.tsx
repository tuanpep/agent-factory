"use client";

import { Alert, Button, Group, Stack, Text } from "@mantine/core";
import type { Artifact } from "@xone/contracts/artifact";
import { Client } from "@xone/contracts/client";
import type { Event } from "@xone/contracts/event";
import type { Knowledge } from "@xone/contracts/knowledge";
import type { Run } from "@xone/contracts/run";
import { RunResult, visibleAnswer } from "@xone/ui/components/run-result";
import { RunSources } from "@xone/ui/components/run-sources";
import { RunStatus } from "@xone/ui/components/run-status";
import { RunToolIssues } from "@xone/ui/components/run-tool-issues";
import { RunWarnings } from "@xone/ui/components/run-warnings";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { client } from "@/app/_lib/client";
import { downloadBlob } from "@/app/_lib/download";
import { runFacts } from "@/app/_lib/run-facts";

/** A run's outcome, showing the same facts as the reply in Chat. */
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
  const facts = runFacts(run, events);
  const ended = facts.status !== "running";
  const answer = visibleAnswer(facts.answer, facts.output);
  // Files can appear while the run works, and the end of the run settles the list.
  const revision = events.filter(
    (event) =>
      event.type === "run.finished" ||
      (event.type === "tool.finished" && event.tool === "write_file"),
  ).length;
  return (
    <Stack gap="sm">
      <RunStatus
        status={facts.status}
        stopReason={facts.stopReason}
        waiting={facts.waiting[0]?.kind}
      />
      {reconnecting && (
        <Text size="sm" c="dimmed" role="status">
          {t("reconnecting")}
        </Text>
      )}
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
      {facts.error && (
        <Alert color="red" title={t("errorTitle")}>
          {facts.error}
        </Alert>
      )}
      <RunResult value={facts.output} />
      <RunWarnings warnings={facts.warnings} />
      <RunToolIssues calls={facts.calls} ended={ended} />
      <RunSources citations={facts.citations} onDownload={downloadSource} />
      <RunFiles runID={run.id} revision={revision} />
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
  const t = useTranslations("RunDetail");
  const [state, setState] = useState<
    "downloading" | "failed" | "unavailable" | null
  >(null);

  async function download() {
    setState("downloading");
    try {
      const response = await client.run.download(runID, file.id);
      downloadBlob(await response.blob(), file.filename);
      setState(null);
    } catch (cause) {
      setState(
        cause instanceof Client.Error && cause.status === 404
          ? "unavailable"
          : "failed",
      );
    }
  }

  return (
    <Group gap="xs">
      <Text size="sm" style={{ overflowWrap: "anywhere" }}>
        {file.filename}
      </Text>
      {state === "unavailable" ? (
        // Focus was on the button that goes away, so it moves to the reason.
        <Text
          ref={(node: HTMLParagraphElement | null) => node?.focus()}
          tabIndex={-1}
          size="xs"
          c="dimmed"
          role="status"
        >
          {t("unavailable")}
        </Text>
      ) : (
        <Button
          variant="light"
          size="compact-xs"
          aria-label={t("downloadNamed", { name: file.filename })}
          loading={state === "downloading"}
          onClick={() => void download()}
        >
          {t("download")}
        </Button>
      )}
      {state === "failed" && (
        <Text size="xs" c="red" role="alert">
          {t("downloadFailed")}
        </Text>
      )}
    </Group>
  );
}
