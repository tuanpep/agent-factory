"use client";

import { ActionIcon, Group, Text, VisuallyHidden } from "@mantine/core";
import { useClipboard } from "@mantine/hooks";
import { IconAlertTriangle, IconCheck, IconCopy } from "@tabler/icons-react";
import { useTranslations } from "next-intl";

/** An identifier or hash shown in full, with a button that copies it and says whether that worked. */
export function CopyValue({ value, label }: { value: string; label: string }) {
  const t = useTranslations("Common");
  const clipboard = useClipboard();
  const failed = clipboard.error !== null;
  const Icon = failed
    ? IconAlertTriangle
    : clipboard.copied
      ? IconCheck
      : IconCopy;
  const result = failed
    ? t("copyFailed")
    : clipboard.copied
      ? t("copied")
      : "";

  return (
    <Group component="span" gap={4} wrap="nowrap" align="flex-start">
      <Text span ff="monospace" size="xs" style={{ wordBreak: "break-all" }}>
        {value}
      </Text>
      <ActionIcon
        variant="subtle"
        color={failed ? "red" : "gray"}
        aria-label={label}
        title={result || label}
        onClick={() => clipboard.copy(value)}
      >
        <Icon size={14} aria-hidden />
      </ActionIcon>
      <VisuallyHidden role="status">{result}</VisuallyHidden>
    </Group>
  );
}
