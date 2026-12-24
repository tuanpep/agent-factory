"use client";

import { Alert } from "@mantine/core";
import { useTranslations } from "next-intl";

/** Why the run failed. */
export function RunError({ message }: { message: string | null }) {
  const t = useTranslations("RunOutcome");
  if (!message) return null;
  return (
    <Alert color="red" title={t("errorTitle")}>
      {message}
    </Alert>
  );
}
