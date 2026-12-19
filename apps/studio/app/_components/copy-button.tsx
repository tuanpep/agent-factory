"use client";

import { Button } from "@mantine/core";
import { useClipboard } from "@mantine/hooks";
import { IconAlertTriangle, IconCheck, IconCopy } from "@tabler/icons-react";
import { useTranslations } from "next-intl";

/** Copies a value once and confirms the result with text and an icon. */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const t = useTranslations("Common");
  const clipboard = useClipboard();
  const failed = clipboard.error !== null;
  const Icon = failed
    ? IconAlertTriangle
    : clipboard.copied
      ? IconCheck
      : IconCopy;

  return (
    <Button
      type="button"
      size="xs"
      variant="default"
      color={failed ? "red" : undefined}
      leftSection={<Icon size={14} aria-hidden />}
      onClick={() => clipboard.copy(text)}
    >
      {failed ? t("copyFailed") : clipboard.copied ? t("copied") : label}
    </Button>
  );
}
