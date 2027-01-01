"use client";

import { Text } from "@mantine/core";
import type { Portfolio } from "@xone/contracts/portfolio";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { DataTable } from "@/app/_components/data-table";
import { FormSection } from "@/app/_components/form-section";
import { client } from "@/app/_lib/client";

/** What each release was forecast to cost per run, beside what its runs have cost. */
export function ReleaseCosts({ agentID }: { agentID: string }) {
  const t = useTranslations("ReleaseCosts");
  const format = useFormatter();
  const [costs, setCosts] = useState<Portfolio.AgentCosts>();

  useEffect(() => {
    // A reader who may not see costs gets no section.
    void Promise.resolve()
      .then(() => client.portfolio.costs(agentID))
      .then(setCosts, () => undefined);
  }, [agentID]);

  if (!costs?.versions.length) return null;

  const money = (value: number | null, none: string) =>
    value === null
      ? none
      : format.number(value, {
          style: "currency",
          currency: "USD",
          maximumFractionDigits: 4,
        });

  return (
    <FormSection title={t("title")} description={t("description")}>
      <DataTable
        ariaLabel={t("title")}
        rows={costs.versions}
        getRowKey={(row) => String(row.version)}
        empty={<Text c="dimmed">{t("empty")}</Text>}
        columns={[
          {
            key: "version",
            header: t("columns.version"),
            render: (row) => row.version,
          },
          {
            key: "forecast",
            header: t("columns.forecast"),
            align: "right",
            render: (row) => money(row.forecastPerRun, t("noTests")),
          },
          {
            key: "actual",
            header: t("columns.actual"),
            align: "right",
            render: (row) => money(row.actualPerRun, t("noRuns")),
          },
          {
            key: "runs",
            header: t("columns.runs"),
            align: "right",
            render: (row) => row.actualRuns,
          },
          {
            key: "total",
            header: t("columns.total"),
            align: "right",
            render: (row) => money(row.actualCost, ""),
          },
        ]}
      />
    </FormSection>
  );
}
