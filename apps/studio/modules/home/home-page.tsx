"use client";

import { Stack, Text } from "@mantine/core";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";

/** Signed-in landing while feature modules are not present. */
export function HomePage() {
  const t = useTranslations("Home");
  return (
    <Stack gap="md" maw={520}>
      <PageHeader title={t("title")} />
      <Text size="sm" c="dimmed">
        {t("body")}
      </Text>
    </Stack>
  );
}
