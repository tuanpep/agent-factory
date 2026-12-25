"use client";

import { Anchor, Badge, Checkbox, Stack, Text } from "@mantine/core";
import type { Run } from "@xone/contracts/run";
import type { Scoring } from "@xone/contracts/scoring";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { useState } from "react";

import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { FormSection } from "@/app/_components/form-section";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { useResource } from "@/app/_lib/use-request";
import { formatHistoryDate } from "../_lib/history";
import { PastScoring } from "./past-scoring";

const SHOWN = 10;

/** The newest runs of this agent among the ones the viewer may see. */
export function AgentRuns({
  agentID,
  scorers = [],
  canScore = false,
}: {
  agentID: string;
  scorers?: readonly Scoring.Scorer[];
  /** Whether the viewer maintains the agent and so may score its runs. */
  canScore?: boolean;
}) {
  const t = useTranslations("Agents.runs");
  const locale = useLocale();
  const runs = useResource(`run.list:agent:${agentID}`, () =>
    client.run.list({ agentID, limit: SHOWN }),
  );
  const [selected, setSelected] = useState<string[]>([]);
  const rows = runs.data?.items ?? [];
  const selection: DataTableColumn<Run.Info>[] = [
    {
      key: "select",
      header: t("scoring.select"),
      width: 60,
      render: (row) => (
        <Checkbox
          aria-label={t("scoring.selectRun", { task: row.task })}
          checked={selected.includes(row.id)}
          disabled={row.status === "running"}
          onChange={(event) => {
            const checked = event.currentTarget.checked;
            setSelected((current) =>
              checked
                ? [...current, row.id]
                : current.filter((id) => id !== row.id),
            );
          }}
        />
      ),
    },
  ];
  const columns: DataTableColumn<Run.Info>[] = [
    ...(canScore && scorers.length ? selection : []),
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
      <Stack gap="md">
        <DataTable
          caption={t("title")}
          columns={columns}
          rows={rows}
          getRowKey={(row) => row.id}
          loading={runs.data === undefined && runs.error === undefined}
          error={
            runs.error === undefined ? undefined : errorMessage(runs.error)
          }
          onRetry={runs.reload}
          minWidth={420}
          empty={
            <Text size="sm" c="dimmed">
              {t("empty")}
            </Text>
          }
        />
        {canScore && (
          <PastScoring
            agentID={agentID}
            scorers={scorers}
            runIDs={selected}
            taskOf={(runID) =>
              rows.find((row) => row.id === runID)?.task ?? runID
            }
          />
        )}
      </Stack>
    </FormSection>
  );
}
