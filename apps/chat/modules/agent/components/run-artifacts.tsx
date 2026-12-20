"use client";

import { Group, Loader, Stack, Text, UnstyledButton } from "@mantine/core";
import {
  IconDownload,
  IconFile,
  IconLibrary,
  IconRefresh,
} from "@tabler/icons-react";
import type { Artifact } from "@xone/contracts/artifact";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { downloadArtifact } from "../lib/download-artifact";
import { formatBytes } from "../lib/format";
import type { RunView } from "../lib/run-state";
import classes from "./agent.module.css";
import { IconAction } from "./icon-action";
import { PromoteArtifactDialog } from "./promote-artifact-dialog";

export function RunArtifacts({
  run,
  onRetry,
}: {
  run: RunView;
  onRetry: () => Promise<void>;
}) {
  const t = useTranslations("Agent");
  const [retrying, setRetrying] = useState(false);
  const [promoting, setPromoting] = useState<Artifact.Info | null>(null);
  if (!run.artifacts?.length && !run.artifactListFailed) return null;
  return (
    <Stack gap="xs" role="group" aria-label={t("artifacts")}>
      {!!run.artifacts?.length && (
        <Group gap="xs" align="start">
          {run.artifacts.map((file) => (
            <ArtifactDownload
              key={file.id}
              file={file}
              runID={run.runID}
              onPromote={() => setPromoting(file)}
            />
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
      <PromoteArtifactDialog
        key={promoting?.id ?? "closed"}
        artifact={promoting}
        onClose={() => setPromoting(null)}
      />
    </Stack>
  );
}

function ArtifactDownload({
  file,
  runID,
  onPromote,
}: {
  file: Artifact.Info;
  runID: string;
  onPromote: () => void;
}) {
  const t = useTranslations("Agent");
  const [state, setState] = useState<"downloading" | "failed" | null>(null);

  async function download() {
    setState("downloading");
    try {
      await downloadArtifact(runID, file);
      setState(null);
    } catch {
      setState("failed");
    }
  }

  return (
    <Stack gap={4} maw="100%">
      <Group gap={2} wrap="nowrap">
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
        <IconAction
          label={t("promoteArtifactNamed", { filename: file.filename })}
          onClick={onPromote}
        >
          <IconLibrary size={16} aria-hidden />
        </IconAction>
      </Group>
      {state === "failed" && (
        <Text size="xs" c="red" role="alert">
          {t("artifactDownloadFailed")}
        </Text>
      )}
    </Stack>
  );
}
