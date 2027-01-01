"use client";

import { Stack, Text } from "@mantine/core";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";

import { PageContainer } from "./page-container";

/** Stands in for a workspace page that this account cannot open here. */
export function WorkspaceUnavailable({ title }: { title: string }) {
  const t = useTranslations("Workspace");
  return (
    <PageContainer>
      <Stack gap="lg">
        <PageHeader title={title} />
        <Text c="dimmed">{t("unavailable")}</Text>
      </Stack>
    </PageContainer>
  );
}
