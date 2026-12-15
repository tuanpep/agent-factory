"use client";

import { Group, Loader, Stack, Text, UnstyledButton } from "@mantine/core";
import { IconDownload, IconFile, IconRefresh } from "@tabler/icons-react";
import type { Artifact } from "@xone/contracts/artifact";
import { Client } from "@xone/contracts/client";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { formatBytes } from "../lib/format";
import type { RunView } from "../lib/run-state";
import classes from "./agent.module.css";
import { IconAction } from "./icon-action";

const client = Client.create();

export function RunArtifacts({
  run,
  onRetry,
}: {
  run: RunView;
  onRetry: () => Promise<void>;
}) {
  const t = useTranslations("Agent");
  const [retrying, setRetrying] = useState(false);
  if (!run.artifacts?.length && !run.artifactListFailed) return null;
  return (
    <Stack gap="xs" role="group" aria-label={t("artifacts")}>
      {!!run.artifacts?.length && (
        <Group gap="xs" align="start">
          {run.artifacts.map((file) => (
            <ArtifactDownload key={file.id} file={file} runID={run.runID} />
          ))}
        </Group>
      )}
      {run.artifactListFailed && (
        <Group gap={4}>
          <Text size="xs" c="dimmed" role="status">
            {t("artifactListFailed")}
          </Text>
          <IconAction
            label={t("retryArtifacts")}
            loading={retrying}
            onClick={() => {
              setRetrying(true);
              void onRetry().finally(() => setRetrying(false));
            }}
          >
            <IconRefresh size={16} aria-hidden />
          </IconAction>
        </Group>
      )}
    </Stack>
  );
}

function ArtifactDownload({
  file,
  runID,
}: {
  file: Artifact.Info;
  runID: string;
}) {
  const t = useTranslations("Agent");
  const [state, setState] = useState<"downloading" | "failed" | null>(null);

  async function download() {
    setState("downloading");
    try {
      const response = await client.run.download(
        runID,
        file.id,
        AbortSignal.timeout(15_000),
      );
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = file.filename;
      try {
        anchor.click();
      } finally {
        // Give the browser time to start loading the URL before releasing its bytes.
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      setState(null);
    } catch {
      setState("failed");
    }
  }

  return (
    <Stack gap={4} maw="100%">
      <UnstyledButton
        className={classes.artifact}
        aria-label={t("downloadArtifactNamed", { filename: file.filename })}
        disabled={state === "downloading"}
        onClick={() => void download()}
      >
        <IconFile size={18} aria-hidden style={{ flex: "none" }} />
        <Text span size="sm" truncate>
          {file.filename}
        </Text>
        <Text span size="xs" c="dimmed" flex="none">
          {formatBytes(file.sizeBytes)}
        </Text>
        {state === "downloading" ? (
          <Loader size={16} aria-hidden />
        ) : (
          <IconDownload size={16} aria-hidden style={{ flex: "none" }} />
        )}
      </UnstyledButton>
      {state === "failed" && (
        <Text size="xs" c="red" role="alert">
          {t("artifactDownloadFailed")}
        </Text>
      )}
    </Stack>
  );
}
