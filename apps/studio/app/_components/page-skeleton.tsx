"use client";

import { Card, Skeleton, Stack } from "@mantine/core";
import { useTranslations } from "next-intl";

import { PageContainer, type PageWidth } from "./page-container";

/** Shell-safe placeholder shown while a route or its search params resolve. */
export function PageSkeleton({
  variant = "full",
  rows = 5,
}: {
  variant?: PageWidth;
  rows?: number;
}) {
  const t = useTranslations("Common");
  return (
    <PageContainer variant={variant}>
      <Stack gap="md" role="status" aria-label={t("loading")}>
        <Skeleton height={32} width={200} />
        <Skeleton height={14} width="55%" />
        <Card withBorder padding="sm" radius="sm">
          <Stack gap="sm">
            {Array.from({ length: rows }, (_, index) => (
              <Skeleton key={index} height={20} />
            ))}
          </Stack>
        </Card>
      </Stack>
    </PageContainer>
  );
}
