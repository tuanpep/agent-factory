"use client";

import { Anchor, Badge, Text } from "@mantine/core";
import type { Run } from "@xone/contracts/run";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";

import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { FormSection } from "@/app/_components/form-section";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { useResource } from "@/app/_lib/use-request";
import { formatHistoryDate } from "../_lib/history";

const SHOWN = 10;
const loadRuns = () => client.run.list();

/** The newest runs of this agent among the ones the viewer may see. */
export function AgentRuns({ agentID }: { agentID: string }) {
  const t = useTranslations("Agents.runs");
  const locale = useLocale();
  const runs = useResource("run.list", loadRuns);
  const rows = (runs.data ?? [])
    .filter((run) => run.agentID === agentID)
    .toSorted((left, right) => right.createdAt.localeCompare(left.createdAt))
    .slice(0, SHOWN);
  const columns: DataTableColumn<Run.Info>[] = [
    {
      key: "task",
      header: t("task"),
      render: (row) => (
        <Anchor
          component={Link}
          href={`/audit/runs?run=${row.id}`}
          size="sm"
          lineClamp={2}
        >
          {row.task}
        </Anchor>
      ),
    },
    {
      key: "status",
      header: t("status"),
      render: (row) => (
        <Badge
          variant="light"
          color={
            row.status === "completed"
              ? "green"
              : row.status === "running"
                ? "blue"
                : "red"
          }
        >
          {t(`statuses.${row.status}`)}
        </Badge>
      ),
    },
    {
      key: "createdAt",
      header: t("started"),
      render: (row) => (
        <Text size="xs" c="dimmed">
          <time dateTime={row.createdAt}>
            {formatHistoryDate(row.createdAt, locale)}
          </time>
        </Text>
      ),
    },
  ];
  return (
    <FormSection id="runs" title={t("title")} description={t("description")}>
      <DataTable
        caption={t("title")}
        columns={columns}
        rows={rows}
        getRowKey={(row) => row.id}
        loading={runs.data === undefined && runs.error === undefined}
        error={runs.error === undefined ? undefined : errorMessage(runs.error)}
        onRetry={runs.reload}
        minWidth={420}
        empty={
          <Text size="sm" c="dimmed">
            {t("empty")}
          </Text>
        }
      />
    </FormSection>
  );
}
