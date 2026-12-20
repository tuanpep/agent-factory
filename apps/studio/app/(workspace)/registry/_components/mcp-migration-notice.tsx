"use client";

import { Alert, Anchor, Stack, Text } from "@mantine/core";
import { IconInfoCircle } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import Link from "next/link";

/** Explains that registry MCP servers are read-only now that MCP is a toolbox source. */
export function McpMigrationNotice() {
  const t = useTranslations("Registry");

  return (
    <Alert
      color="blue"
      title={t("mcp.migrationTitle")}
      icon={<IconInfoCircle size={18} aria-hidden />}
      role="note"
    >
      <Stack gap="xs">
        <Text size="sm">{t("mcp.migrationHint")}</Text>
        <Anchor component={Link} href="/toolboxes/new" size="sm" fw={500}>
          {t("mcp.migrationLink")}
        </Anchor>
      </Stack>
    </Alert>
  );
}
