"use client";

import { Paper, Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { RunSettledNotice, useSettled, type RunSettled } from "./run-settled";
import { useAnswerFocus } from "./use-answer-focus";

/** A tool call that waits for an account connection. The app puts its connect controls inside, if it has any. */
export function RunConnection({
  toolbox,
  children,
  load,
}: {
  toolbox: string;
  children?: ReactNode;
  /** Reads the stored decision, should the request have been closed already. */
  load?: () => Promise<RunSettled | undefined>;
}) {
  const t = useTranslations("RunOutcome.connection");
  const title = t("title", { toolbox });
  const { ref, answered } = useAnswerFocus();
  const [settled] = useSettled(load);
  return (
    <Paper
      p="md"
      bg="var(--mantine-color-blue-light)"
      withBorder={false}
      role="group"
      aria-label={title}
      ref={ref}
      tabIndex={-1}
      data-run-prompt
      // Only using its controls counts as answering here.
      onClickCapture={answered}
    >
      <Stack gap="sm">
        <Text size="sm" fw={600}>
          {title}
        </Text>
        <Text size="sm" style={{ overflowWrap: "anywhere" }}>
          {t("prompt", { toolbox })}
        </Text>
        {settled ? <RunSettledNotice settled={settled} /> : children}
      </Stack>
    </Paper>
  );
}
