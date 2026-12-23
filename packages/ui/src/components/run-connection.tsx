"use client";

import { Paper, Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

/** A tool call that waits for an account connection. The app puts its connect controls inside, if it has any. */
export function RunConnection({
  toolbox,
  children,
}: {
  toolbox: string;
  children?: ReactNode;
}) {
  const t = useTranslations("RunOutcome.connection");
  const title = t("title", { toolbox });
  return (
    <Paper
      p="md"
      bg="var(--mantine-color-blue-light)"
      withBorder={false}
      role="group"
      aria-label={title}
    >
      <Stack gap="sm">
        <Text size="sm" fw={600}>
          {title}
        </Text>
        <Text size="sm" style={{ overflowWrap: "anywhere" }}>
          {t("prompt", { toolbox })}
        </Text>
        {children}
      </Stack>
    </Paper>
  );
}
