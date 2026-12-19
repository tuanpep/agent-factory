"use client";

import { Alert, Badge, Card, Group, Stack, Text } from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useTranslations } from "next-intl";

import { RequestDetails } from "./request-details";

export function TestResultCard({ result }: { result: Toolbox.TestResult }) {
  const t = useTranslations("Toolboxes");

  return (
    <Card withBorder padding="sm" radius="sm">
      <Stack gap="sm">
        <Group justify="space-between" align="center" wrap="wrap">
          <Text fw={600} size="sm">
            {t("test.result.title")}
          </Text>
          <Badge variant="light" color={result.passed ? "green" : "red"}>
            {result.passed ? t("test.result.passed") : t("test.result.failed")}
          </Badge>
        </Group>
        <Text size="sm" fw={500}>
          {result.operation}
        </Text>
        <RequestDetails request={result.request} />
        {result.output !== undefined && (
          <>
            <Text size="sm" fw={600}>
              {t("test.result.output")}
            </Text>
            <Text
              component="pre"
              size="sm"
              ff="monospace"
              style={{
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
                margin: 0,
              }}
            >
              {result.output}
            </Text>
          </>
        )}
        {result.error !== undefined && (
          <Alert color="red" title={t("test.result.error")} role="alert">
            <Text
              component="pre"
              size="sm"
              ff="monospace"
              style={{
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
                margin: 0,
              }}
            >
              {result.error}
            </Text>
          </Alert>
        )}
      </Stack>
    </Card>
  );
}
