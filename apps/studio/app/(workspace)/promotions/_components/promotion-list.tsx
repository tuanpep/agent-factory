"use client";

import { Anchor, Badge, Stack, Text } from "@mantine/core";
import type { Promotion } from "@xone/contracts/promotion";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useCallback } from "react";

import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { EmptyState } from "@/app/_components/empty-state";
import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { useResource } from "@/app/_lib/use-request";

/** Personal agents waiting to be shared. The server lists only those this person may see. */
export function PromotionList() {
  const t = useTranslations("Promotions");
  const load = useCallback(() => client.promotion.list(), []);
  const queue = useResource("promotion.list", load);
  const rows = queue.data ?? [];
  const loading = queue.data === undefined && queue.error === undefined;
  const columns: DataTableColumn<Promotion.Info>[] = [
    {
      key: "name",
      header: t("name"),
      render: (item) => (
        <Anchor component={Link} href={`/promotions/${item.id}`} size="sm">
          {item.name}
        </Anchor>
      ),
    },
    {
      key: "creator",
      header: t("creator"),
      render: (item) => <Text size="sm">{item.creatorName}</Text>,
    },
    {
      key: "state",
      header: t("state"),
      render: (item) => (
        <Badge variant="light">{t(`states.${item.state}`)}</Badge>
      ),
    },
  ];
  return (
    <PageContainer variant="full">
      <Stack gap="lg">
        <PageHeader title={t("title")} />
        <DataTable
          ariaLabel={t("title")}
          columns={columns}
          rows={rows}
          getRowKey={(row) => row.id}
          loading={loading}
          error={
            queue.error !== undefined ? errorMessage(queue.error) : undefined
          }
          onRetry={queue.reload}
          empty={
            !loading && queue.error === undefined && rows.length === 0 ? (
              <EmptyState
                title={t("empty.title")}
                description={t("empty.description")}
              />
            ) : undefined
          }
        />
      </Stack>
    </PageContainer>
  );
}
