"use client";

import { Alert, Anchor, Stack, Text } from "@mantine/core";
import { PageHeader } from "@xone/ui/components/page-header";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useCallback } from "react";

import { DataTable } from "@/app/_components/data-table";
import { LoadState } from "@/app/_components/load-state";
import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { useResource } from "@/app/_lib/use-request";

/** Adoption, quality and value of every shared agent over the last 30 days. */
export function PortfolioPage() {
  const t = useTranslations("Portfolio");
  const format = useFormatter();
  const load = useCallback(() => client.portfolio.get(), []);
  const resource = useResource("portfolio", load);

  if (!resource.data)
    return (
      <PageContainer variant="full">
        <LoadState
          error={
            resource.error === undefined
              ? undefined
              : errorMessage(resource.error)
          }
          onRetry={resource.reload}
        />
      </PageContainer>
    );

  const report = resource.data;
  const money = (value: number) =>
    format.number(value, {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 4,
    });

  return (
    <PageContainer variant="full">
      <Stack gap="md">
        <PageHeader title={t("title")} />
        <Text size="sm">{t("description")}</Text>
        {report.truncated ? (
          <Alert color="yellow">{t("truncated")}</Alert>
        ) : null}
        <Text size="sm" c="dimmed">
          {t("testCost", { value: money(report.testCost) })}
        </Text>
        <DataTable
          ariaLabel={t("title")}
          rows={report.rows}
          getRowKey={(row) => row.agentID}
          minWidth={840}
          empty={<Text c="dimmed">{t("empty")}</Text>}
          columns={[
            {
              key: "name",
              header: t("columns.agent"),
              render: (row) => (
                <Anchor component={Link} href={`/agents/${row.agentID}`}>
                  {row.name}
                </Anchor>
              ),
            },
            {
              key: "people",
              header: t("columns.people"),
              align: "right",
              render: (row) => row.adoption.people,
            },
            {
              key: "runs",
              header: t("columns.runs"),
              align: "right",
              render: (row) => row.adoption.runs,
            },
            {
              key: "completed",
              header: t("columns.completed"),
              align: "right",
              render: (row) => row.quality.completed,
            },
            {
              key: "feedback",
              header: t("columns.feedback"),
              align: "right",
              render: (row) =>
                t("feedback", {
                  up: row.quality.thumbsUp,
                  down: row.quality.thumbsDown,
                }),
            },
            {
              key: "reversals",
              header: t("columns.reversals"),
              align: "right",
              render: (row) => row.quality.reversals,
            },
            {
              key: "actions",
              header: t("columns.actions"),
              align: "right",
              render: (row) => row.value.actions,
            },
            {
              key: "cost",
              header: t("columns.cost"),
              align: "right",
              render: (row) => money(row.value.cost),
            },
            {
              key: "perRun",
              header: t("columns.perCompleted"),
              align: "right",
              render: (row) =>
                row.value.costPerCompletedRun === null
                  ? "—"
                  : money(row.value.costPerCompletedRun),
            },
          ]}
        />
      </Stack>
    </PageContainer>
  );
}
