"use client";

import { Group, Paper, Select, SimpleGrid, Stack, Text } from "@mantine/core";
import type { Usage } from "@xone/contracts/usage";
import { PageHeader } from "@xone/ui/components/page-header";
import { useFormatter, useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { EmptyState } from "@/app/_components/empty-state";
import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { mapError } from "@/app/_lib/errors";
import { useResource } from "@/app/_lib/use-request";

const GROUPS: Usage.GroupBy[] = ["agent", "user", "model"];
const ORIGINS: NonNullable<Usage.Query["origin"]>[] = [
  "chat",
  "api",
  "mcp",
  "cron",
  "webhook",
  "agent_key",
];

export function UsagePage() {
  const t = useTranslations("Usage");
  const format = useFormatter();
  const [groupBy, setGroupBy] = useState<Usage.GroupBy>("agent");
  const [origin, setOrigin] = useState<Usage.Query["origin"]>();
  const load = useCallback(
    () => client.usage.get({ groupBy, ...(origin === undefined ? {} : { origin }) }),
    [groupBy, origin],
  );
  const resource = useResource<Usage.Report>(
    `usage:${groupBy}:${origin ?? "all"}`,
    load,
  );

  const columns: DataTableColumn<Usage.Row>[] = [
    {
      key: "key",
      header: t("columns.key"),
      render: (row) => (
        <Stack gap={0}>
          <Text size="sm" fw={600}>
            {row.label ?? row.key}
          </Text>
          {row.label && row.label !== row.key ? (
            <Text size="xs" c="dimmed">
              {row.key}
            </Text>
          ) : null}
        </Stack>
      ),
    },
    {
      key: "runs",
      header: t("columns.runs"),
      align: "right",
      render: (row) => format.number(row.runs),
    },
    {
      key: "input",
      header: t("columns.input"),
      align: "right",
      render: (row) => format.number(row.usage.input),
    },
    {
      key: "output",
      header: t("columns.output"),
      align: "right",
      render: (row) => format.number(row.usage.output),
    },
    {
      key: "cached",
      header: t("columns.cached"),
      align: "right",
      render: (row) => format.number(row.usage.cached),
    },
    {
      key: "total",
      header: t("columns.total"),
      align: "right",
      render: (row) => format.number(row.usage.total),
    },
    {
      key: "cost",
      header: t("columns.cost"),
      align: "right",
      render: (row) =>
        format.number(row.usage.cost, {
          style: "currency",
          currency: "USD",
          maximumFractionDigits: 4,
        }),
    },
  ];

  const rows = resource.data?.rows ?? [];
  const totals = resource.data?.totals;
  const loading = resource.data === undefined && resource.error === undefined;
  const loadError =
    resource.error === undefined ? undefined : mapError(resource.error).message;

  return (
    <PageContainer variant="full">
      <Stack gap="lg">
        <PageHeader title={t("title")} />
        <Text size="sm" c="dimmed">
          {t("hint")}
        </Text>
        <Group gap="sm">
          <Select
            label={t("groupBy")}
            value={groupBy}
            onChange={(value) => {
              const next = GROUPS.find((group) => group === value);
              if (next) setGroupBy(next);
            }}
            data={GROUPS.map((group) => ({
              value: group,
              label: t(`groups.${group}`),
            }))}
            allowDeselect={false}
            w={220}
          />
          <Select
            label={t("origin")}
            value={origin ?? ""}
            onChange={(value) => {
              setOrigin(
                value === "" || value === null
                  ? undefined
                  : ORIGINS.find((item) => item === value),
              );
            }}
            data={[
              { value: "", label: t("origins.all") },
              ...ORIGINS.map((item) => ({
                value: item,
                label: t(`origins.${item}`),
              })),
            ]}
            allowDeselect={false}
            w={220}
          />
        </Group>
        {totals && (
          <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }}>
            <SummaryCard
              label={t("totals.runs")}
              value={format.number(
                rows.reduce((sum, row) => sum + row.runs, 0),
              )}
            />
            <SummaryCard
              label={t("totals.tokens")}
              value={format.number(totals.total)}
            />
            <SummaryCard
              label={t("totals.cached")}
              value={format.number(totals.cached)}
            />
            <SummaryCard
              label={t("totals.cost")}
              value={format.number(totals.cost, {
                style: "currency",
                currency: "USD",
                maximumFractionDigits: 4,
              })}
            />
          </SimpleGrid>
        )}
        <DataTable
          ariaLabel={t("table.label")}
          columns={columns}
          rows={rows}
          getRowKey={(row) => row.key}
          loading={loading}
          error={loadError}
          onRetry={resource.reload}
          minWidth={760}
          empty={
            <EmptyState
              title={t("empty.title")}
              description={t("empty.description")}
            />
          }
        />
      </Stack>
    </PageContainer>
  );
}

function SummaryCard({ label, value }: { label: string; value: string }) {
  return (
    <Paper withBorder radius="sm" p="md">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text size="lg" fw={600}>
        {value}
      </Text>
    </Paper>
  );
}
