"use client";

import { Box, Button, Drawer, Group, Loader, Stack, Text } from "@mantine/core";
import { IconDownload } from "@tabler/icons-react";
import type { Artifact } from "@xone/contracts/artifact";
import { Client } from "@xone/contracts/client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { client } from "@/modules/auth/client";
import { downloadArtifact } from "../lib/download-artifact";
import { MarkdownDocument } from "./agent-answer";
import { IconAction } from "./icon-action";

type ArtifactProps = { runID: string; file: Artifact.Info };

export function ArtifactDownloadAction({
  runID,
  file,
  labeled,
}: ArtifactProps & { labeled?: boolean }) {
  const t = useTranslations("Agent");
  const [state, setState] = useState<
    "downloading" | "failed" | "unavailable" | null
  >(null);

  async function download() {
    setState("downloading");
    try {
      await downloadArtifact(runID, file);
      setState(null);
    } catch (cause) {
      setState(
        cause instanceof Client.Error && cause.status === 404
          ? "unavailable"
          : "failed",
      );
    }
  }

  // Focus was on the button that goes away, so it moves to the reason.
  if (state === "unavailable")
    return (
      <Text
        ref={(node: HTMLParagraphElement | null) => node?.focus()}
        tabIndex={-1}
        size="xs"
        c="dimmed"
        role="status"
      >
        {t("artifactUnavailable")}
      </Text>
    );

  return (
    <Stack gap={4} align="flex-start">
      {labeled ? (
        <Button
          variant="light"
          size="compact-sm"
          leftSection={<IconDownload size={16} aria-hidden />}
          loading={state === "downloading"}
          onClick={() => void download()}
        >
          {t("downloadArtifact")}
        </Button>
      ) : (
        <IconAction
          label={t("downloadArtifactNamed", { filename: file.filename })}
          loading={state === "downloading"}
          onClick={() => void download()}
        >
          <IconDownload size={16} aria-hidden />
        </IconAction>
      )}
      {state === "failed" && (
        <Text size="xs" c="red" role="alert">
          {t("artifactDownloadFailed")}
        </Text>
      )}
    </Stack>
  );
}

const rasterTypes = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/bmp",
]);
const maxTextBytes = 1024 * 1024;
const maxImageBytes = 25 * maxTextBytes;

function previewType(file: Artifact.Info) {
  const type = file.mediaType.split(";")[0].trim().toLowerCase();
  if (rasterTypes.has(type))
    return { kind: "image", type, limit: maxImageBytes } as const;
  if (type === "text/markdown" || /\.(md|markdown)$/i.test(file.filename))
    return { kind: "markdown", limit: maxTextBytes } as const;
  if (
    type.startsWith("text/") ||
    type === "application/json" ||
    type === "application/xml" ||
    ((type === "application/octet-stream" || !type) &&
      /\.(txt|csv|tsv|json|xml|log|ya?ml|html?|svg)$/i.test(file.filename))
  )
    return { kind: "text", limit: maxTextBytes } as const;
  return null;
}

export function ArtifactPreview({
  runID,
  file,
  onClose,
}: {
  runID: string;
  file: Artifact.Info | null;
  onClose: () => void;
}) {
  const t = useTranslations("Agent");
  return (
    <Drawer
      opened={file !== null}
      onClose={onClose}
      position="right"
      size="min(100%, 48rem)"
      title={file?.filename}
      styles={{ title: { overflowWrap: "anywhere", minWidth: 0 } }}
      closeButtonProps={{ "aria-label": t("closeArtifactPreview") }}
    >
      {file && (
        <Stack gap="sm">
          <ArtifactDownloadAction runID={runID} file={file} labeled />
          <ArtifactPreviewContent
            key={`${runID}:${file.id}`}
            runID={runID}
            file={file}
          />
        </Stack>
      )}
    </Drawer>
  );
}

type PreviewState =
  | { kind: "loading" | "failed" | "unavailable" }
  | { kind: "text" | "markdown" | "image"; value: string };

function ArtifactPreviewContent({ runID, file }: ArtifactProps) {
  const t = useTranslations("Agent");
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<PreviewState>({ kind: "loading" });
  const preview = previewType(file);

  useEffect(() => {
    const preview = previewType(file);
    if (!preview || file.sizeBytes > preview.limit) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(15_000),
    ]);
    let imageURL: string | undefined;

    async function load(format: NonNullable<ReturnType<typeof previewType>>) {
      const response = await client.run.download(runID, file.id, signal);
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      if (blob.size > format.limit) {
        setState({ kind: "unavailable" });
      } else if (format.kind === "image") {
        imageURL = URL.createObjectURL(blob.slice(0, blob.size, format.type));
        setState({ kind: "image", value: imageURL });
      } else {
        const value = await blob.text();
        if (!controller.signal.aborted) setState({ kind: format.kind, value });
      }
    }

    void load(preview).catch(() => {
      if (!controller.signal.aborted) setState({ kind: "failed" });
    });
    return () => {
      controller.abort();
      if (imageURL) URL.revokeObjectURL(imageURL);
    };
  }, [attempt, file, runID]);

  if (
    !preview ||
    file.sizeBytes > preview.limit ||
    state.kind === "unavailable"
  ) {
    return (
      <Text c="dimmed" size="sm">
        {t("artifactPreviewUnavailable")}
      </Text>
    );
  }
  if (state.kind === "failed") {
    return (
      <Stack align="flex-start" gap="xs">
        <Text c="red" size="sm" role="alert">
          {t("artifactPreviewFailed")}
        </Text>
        <Button
          variant="light"
          size="xs"
          onClick={() => {
            setState({ kind: "loading" });
            setAttempt(attempt + 1);
          }}
        >
          {t("retry")}
        </Button>
      </Stack>
    );
  }
  if (state.kind === "loading") {
    return (
      <Group role="status">
        <Loader size="sm" aria-hidden />
        {t("artifactPreviewLoading")}
      </Group>
    );
  }
  if (state.kind === "image") {
    return (
      <Box
        component="img"
        src={state.value}
        alt={file.filename}
        maw="100%"
        onError={() => setState({ kind: "failed" })}
      />
    );
  }
  if (state.kind === "markdown") {
    return state.value.trim() ? (
      <MarkdownDocument text={state.value} />
    ) : (
      <Text c="dimmed" size="sm">
        {t("artifactPreviewEmpty")}
      </Text>
    );
  }
  if (state.kind === "text") {
    return (
      <Box
        component="pre"
        m={0}
        style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
      >
        {state.value || t("artifactPreviewEmpty")}
      </Box>
    );
  }
}
