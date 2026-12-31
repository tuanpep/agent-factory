"use client";

import { Group, Stack, Text, UnstyledButton } from "@mantine/core";
import {
  IconEye,
  IconFile,
  IconLibrary,
  IconRefresh,
} from "@tabler/icons-react";
import type { Artifact } from "@xone/contracts/artifact";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { formatBytes } from "../lib/format";
import type { RunView } from "../lib/run-state";
import classes from "./agent.module.css";
import { AiGeneratedFileMark } from "./ai-disclosure";
import { ArtifactDownloadAction, ArtifactPreview } from "./artifact-preview";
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
  const [previewing, setPreviewing] = useState<Artifact.Info | null>(null);
  if (!run.artifacts?.length && !run.artifactListFailed) return null;
  return (
    <Stack gap="xs" role="group" aria-label={t("artifacts")}>
      {!!run.artifacts?.length && (
        <Group gap="xs" align="start">
          {run.artifacts.map((file) => (
            <ArtifactCard
              key={file.id}
              file={file}
              runID={run.runID}
              onPreview={() => setPreviewing(file)}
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
      <ArtifactPreview
        file={previewing}
        runID={run.runID}
        onClose={() => setPreviewing(null)}
      />
    </Stack>
  );
}

function ArtifactCard({
  file,
  runID,
  onPromote,
  onPreview,
}: {
  file: Artifact.Info;
  runID: string;
  onPromote: () => void;
  onPreview: () => void;
}) {
  const t = useTranslations("Agent");
  return (
    <Group gap={2} maw="100%">
      <UnstyledButton
        className={classes.artifact}
        aria-label={t("viewArtifactNamed", { filename: file.filename })}
        aria-haspopup="dialog"
        onClick={onPreview}
      >
        <IconFile size={18} aria-hidden style={{ flex: "none" }} />
        <Text span size="sm" truncate>
          {file.filename}
        </Text>
        <Text span size="xs" c="dimmed" flex="none">
          {formatBytes(file.sizeBytes)}
        </Text>
        <AiGeneratedFileMark />
        <IconEye size={16} aria-hidden style={{ flex: "none" }} />
      </UnstyledButton>
      <ArtifactDownloadAction runID={runID} file={file} />
      <IconAction
        label={t("promoteArtifactNamed", { filename: file.filename })}
        onClick={onPromote}
      >
        <IconLibrary size={16} aria-hidden />
      </IconAction>
    </Group>
  );
}
