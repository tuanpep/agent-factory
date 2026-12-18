"use client";

import { Group, Loader, Text } from "@mantine/core";
import { IconAlertCircle, IconCheck } from "@tabler/icons-react";
import { useTranslations } from "next-intl";

export type SaveState = "clean" | "dirty" | "saving" | "saved" | "error";

/** Editor save indicator: status text plus colour, with error announced as an alert. */
export function SaveStatus({
  state,
  error,
}: {
  state: SaveState;
  error?: string;
}) {
  const t = useTranslations("Components");
  const tCommon = useTranslations("Common");

  if (state === "clean") return null;

  if (state === "error") {
    return (
      <Group gap={6} role="alert" wrap="nowrap" c="red">
        <IconAlertCircle size={16} aria-hidden />
        <Text size="sm" c="red">
          {error || tCommon("saveFailed")}
        </Text>
      </Group>
    );
  }

  if (state === "saving") {
    return (
      <Group gap={6} role="status" aria-live="polite" wrap="nowrap">
        <Loader size={14} aria-hidden />
        <Text size="sm" c="dimmed">
          {t("save.saving")}
        </Text>
      </Group>
    );
  }

  if (state === "saved") {
    return (
      <Group gap={6} role="status" aria-live="polite" wrap="nowrap" c="green">
        <IconCheck size={16} aria-hidden />
        <Text size="sm" c="green">
          {t("save.saved")}
        </Text>
      </Group>
    );
  }

  return (
    <Text size="sm" c="yellow" role="status" aria-live="polite">
      {t("save.unsaved")}
    </Text>
  );
}
