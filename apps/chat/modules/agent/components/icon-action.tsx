"use client";

import { ActionIcon, Tooltip, type ActionIconProps } from "@mantine/core";
import { useClipboard } from "@mantine/hooks";
import { IconAlertTriangle, IconCheck, IconCopy } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

/** An icon button. Its label is both the tooltip and the accessible name. */
export function IconAction({
  label,
  children,
  ...props
}: ActionIconProps & {
  label: string;
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <Tooltip label={label}>
      <ActionIcon
        type="button"
        size="md"
        variant="subtle"
        color="gray"
        aria-label={label}
        {...props}
      >
        {children}
      </ActionIcon>
    </Tooltip>
  );
}

export function CopyAction({ text, label }: { text: string; label: string }) {
  const t = useTranslations("Agent");
  const clipboard = useClipboard();
  const failed = clipboard.error !== null;
  const Icon = failed
    ? IconAlertTriangle
    : clipboard.copied
      ? IconCheck
      : IconCopy;
  return (
    <IconAction
      label={failed ? t("copyFailed") : clipboard.copied ? t("copied") : label}
      color={failed ? "red" : "gray"}
      onClick={() => clipboard.copy(text)}
    >
      <Icon size={16} aria-hidden />
    </IconAction>
  );
}
