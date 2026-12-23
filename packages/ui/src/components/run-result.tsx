"use client";

import { Box, Code, Paper, Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";

/**
 * The answer text to show beside a structured result. Text that is itself JSON only restates the validated
 * object, or contradicts it, so the object is shown instead.
 */
export function visibleAnswer(answer: string | null, output: unknown) {
  if (answer === null || output === undefined) return answer;
  const text = answer.trim().replace(/^```\w*\s*|\s*```$/g, "");
  return text === "" || /^[[{]/.test(text) ? null : answer;
}

/** The run's validated structured result. Only the server's `output` belongs here, never parsed answer text. */
export function RunResult({ value }: { value: unknown }) {
  const t = useTranslations("RunOutcome");
  if (value === undefined) return null;
  const fields =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? Object.entries(value)
      : null;
  return (
    <Paper
      component="section"
      aria-label={t("result")}
      withBorder
      radius="md"
      p="sm"
    >
      <Stack gap="xs">
        <Text size="xs" fw={600} c="dimmed">
          {t("result")}
        </Text>
        {fields ? (
          <Box component="dl" m={0}>
            {fields.map(([name, field]) => (
              <Box key={name} mb={4}>
                <Text component="dt" size="xs" c="dimmed">
                  {name}
                </Text>
                <Box component="dd" m={0}>
                  <Value value={field} />
                </Box>
              </Box>
            ))}
          </Box>
        ) : (
          <Value value={value} />
        )}
      </Stack>
    </Paper>
  );
}

function Value({ value }: { value: unknown }) {
  return typeof value === "object" && value !== null ? (
    <Code block style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
      {JSON.stringify(value, null, 2)}
    </Code>
  ) : (
    <Text
      size="sm"
      style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
    >
      {String(value)}
    </Text>
  );
}
