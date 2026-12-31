"use client";

import { Badge, Text } from "@mantine/core";
import { useTranslations } from "next-intl";

/** Visible notice that Chat replies come from an AI agent. */
export function AiDisclosure() {
  const t = useTranslations("Agent");
  return (
    <Text size="xs" c="dimmed" ta="center" role="note">
      {t("aiDisclosure")}
    </Text>
  );
}

/** Marks one generated reply in the conversation. */
export function AiGeneratedMark() {
  const t = useTranslations("Agent");
  return (
    <Badge size="xs" variant="light" color="gray">
      {t("aiGenerated")}
    </Badge>
  );
}

/** Marks a file a run produced, including when Chat offers it for download. */
export function AiGeneratedFileMark() {
  const t = useTranslations("Agent");
  return (
    <Badge size="xs" variant="light" color="gray">
      {t("aiGeneratedFile")}
    </Badge>
  );
}
