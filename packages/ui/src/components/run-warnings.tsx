"use client";

import { Alert, Text } from "@mantine/core";
import { IconAlertTriangle } from "@tabler/icons-react";
import { useTranslations } from "next-intl";

/** The run's warnings, each once. Not an `alert` role: history would interrupt a screen reader on every load. */
export function RunWarnings({ warnings }: { warnings?: readonly string[] }) {
  const t = useTranslations("RunOutcome");
  if (!warnings?.length) return null;
  return (
    <Alert
      role="group"
      color="yellow"
      title={t("warnings")}
      icon={<IconAlertTriangle size={18} aria-hidden />}
    >
      {[...new Set(warnings)].map((warning) => (
        <Text key={warning} size="sm" style={{ overflowWrap: "anywhere" }}>
          {warning}
        </Text>
      ))}
    </Alert>
  );
}
