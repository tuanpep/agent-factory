"use client";

import { ActionIcon, Button, Stack, Text, Tooltip } from "@mantine/core";
import { IconDownload } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

/**
 * Downloads one file the API listed for a run. The app owns the call. A file the server no longer serves loses its
 * download action.
 */
export function RunFileDownload({
  filename,
  onDownload,
  isUnavailable,
  compact = false,
}: {
  filename: string;
  onDownload: () => Promise<unknown>;
  /** Whether a failed download means the file is gone, not that trying again could work. */
  isUnavailable: (cause: unknown) => boolean;
  /** An icon alone, where the filename is already beside it. */
  compact?: boolean;
}) {
  const t = useTranslations("RunOutcome");
  const [state, setState] = useState<
    "downloading" | "failed" | "unavailable" | null
  >(null);
  const label = t("downloadNamed", { name: filename });

  async function download() {
    setState("downloading");
    try {
      await onDownload();
      setState(null);
    } catch (cause) {
      setState(isUnavailable(cause) ? "unavailable" : "failed");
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
        {t("file.unavailable")}
      </Text>
    );

  return (
    <Stack gap={4} align="flex-start">
      {compact ? (
        <Tooltip label={label}>
          <ActionIcon
            type="button"
            size="md"
            variant="subtle"
            color="gray"
            aria-label={label}
            loading={state === "downloading"}
            onClick={() => void download()}
          >
            <IconDownload size={16} aria-hidden />
          </ActionIcon>
        </Tooltip>
      ) : (
        <Button
          variant="light"
          size="compact-sm"
          aria-label={label}
          leftSection={<IconDownload size={16} aria-hidden />}
          loading={state === "downloading"}
          onClick={() => void download()}
        >
          {t("file.download")}
        </Button>
      )}
      {state === "failed" && (
        <Text size="xs" c="red" role="alert">
          {t("file.failed")}
        </Text>
      )}
    </Stack>
  );
}
