"use client";

import { Alert, List, Stack, Text } from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useTranslations } from "next-intl";

import { issueRows, toIssues, type PathLabelOptions } from "@/app/_lib/issues";

/** Result of the last server validation: compiled tools or readable field errors. */
export function ValidationAlert({
  validation,
  labels,
}: {
  validation: Toolbox.Validation;
  labels: PathLabelOptions;
}) {
  const t = useTranslations("Toolboxes.validation");
  if (validation.ok) {
    return (
      <Alert color="green" title={t("ok")} role="status">
        {validation.tools.length > 0 ? (
          <Stack gap={4}>
            <Text size="sm">
              {t("tools", { count: validation.tools.length })}
            </Text>
            <List size="sm">
              {validation.tools.map((tool) => (
                <List.Item key={tool.toolName}>{tool.toolName}</List.Item>
              ))}
            </List>
          </Stack>
        ) : (
          <Text size="sm">{t("noTools")}</Text>
        )}
      </Alert>
    );
  }
  const rows = issueRows(toIssues(validation.errors), labels);
  return (
    <Alert color="red" title={t("failed")} role="alert">
      <List size="sm">
        {rows.map((row) => (
          <List.Item key={row.path}>
            {row.label}: {row.message}
          </List.Item>
        ))}
      </List>
    </Alert>
  );
}
