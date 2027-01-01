"use client";

import { Group, Select, SimpleGrid, Stack, Text } from "@mantine/core";
import { Spend } from "@xone/contracts/spend";
import type { Usage } from "@xone/contracts/usage";
import { PageHeader } from "@xone/ui/components/page-header";
import { useFormatter, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { useCallback, useState } from "react";

import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { EmptyState } from "@/app/_components/empty-state";
import { FormSection } from "@/app/_components/form-section";
import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { mapError } from "@/app/_lib/errors";
import { useResource } from "@/app/_lib/use-request";

const GROUPS: Usage.GroupBy[] = ["agent", "team", "user", "model"];
const ORIGINS: NonNullable<Usage.Query["origin"]>[] = [
  "chat",
  "api",
  "mcp",
  "a2a",
  "cron",
  "webhook",
  "agent_key",
];

export function UsagePage() {
  const t = useTranslations("Usage");
  const format = useFormatter();
  const [groupBy, setGroupBy] = useState<Usage.GroupBy>("agent");
  // A link may ask for one origin, as an agent's A2A section does. An unknown one shows every origin.
  const asked = useSearchParams().get("origin");
  const [origin, setOrigin] = useState<Usage.Query["origin"]>(() =>
    ORIGINS.find((item) => item === asked),
  );
  const [month, setMonth] = useState(false);
  const load = useCallback(
    () =>
      client.usage.get({
        ...(month ? { since: Spend.windowStart("month", new Date()) } : {}),
        groupBy,
        ...(origin === undefined ? {} : { origin }),
      }),
    [groupBy, origin, month],
  );
  const resource = useResource<Usage.Report>(
    `usage:${groupBy}:${origin ?? "all"}:${month ? "month" : "all"}`,
    load,
  );

  const columns: DataTableColumn<Usage.Row>[] = [
    {
      key: "key",
      header: t("columns.key"),
      render: (row) => (
        <Stack gap={0}>
          <Text size="sm" fw={600}>
            {row.label ??
              (groupBy === "team" && row.key === "none"
                ? t("noTeam")
                : row.key)}
          </Text>
          {row.label && row.label !== row.key ? (
            <Text size="xs" c="dimmed" ff="monospace">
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
        {totals && (
          <SimpleGrid cols={{ base: 2, md: 4 }}>
            <SummaryCard
              label={t("totals.cost")}
              value={format.number(totals.cost, {
                style: "currency",
                currency: "USD",
                maximumFractionDigits: 4,
              })}
            />
            <SummaryCard
              label={t("totals.runs")}
              value={format.number(
                rows.reduce((sum, row) => sum + row.runs, 0),
              )}
            />
            <SummaryCard
              label={t("columns.input")}
              value={format.number(totals.input)}
              note={`${t("columns.cached")}: ${format.number(totals.cached)}`}
            />
            <SummaryCard
              label={t("columns.output")}
              value={format.number(totals.output)}
            />
          </SimpleGrid>
        )}
        <FormSection title={t("breakdown")}>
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
            <Select
              label={t("period")}
              value={month ? "month" : "all"}
              onChange={(value) => setMonth(value === "month")}
              data={[
                { value: "all", label: t("periods.all") },
                { value: "month", label: t("periods.month") },
              ]}
              allowDeselect={false}
              w={220}
            />
          </Group>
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
        </FormSection>
      </Stack>
    </PageContainer>
  );
}

function SummaryCard({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note?: string;
}) {
  return (
    <Stack gap="xs" className="studio-surface">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text size="lg" fw={600}>
        {value}
      </Text>
      {note && (
        <Text size="xs" c="dimmed">
          {note}
        </Text>
      )}
    </Stack>
  );
}
