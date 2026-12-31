"use client";

import { Stack, Text } from "@mantine/core";
import type { Run } from "@xone/contracts/run";
import { useTranslations } from "next-intl";
import { useCallback } from "react";

import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { FormSection } from "@/app/_components/form-section";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { useResource } from "@/app/_lib/use-request";

function ResolvedRun({ runID }: { runID: string }) {
  const t = useTranslations("Audit.resolved");
  const load = useCallback(() => client.run.get(runID), [runID]);
  const run = useResource(`audit:run:${runID}`, load);

  const columns: DataTableColumn<Run.PartPin>[] = [
    {
      key: "kind",
      header: t("columns.kind"),
      render: (pin) => <Text size="sm">{t(`kinds.${pin.kind}`)}</Text>,
    },
    {
      key: "id",
      header: t("columns.id"),
      render: (pin) => (
        <Text size="xs" ff="monospace" style={{ wordBreak: "break-all" }}>
          {pin.id}
        </Text>
      ),
    },
    {
      key: "version",
      header: t("columns.version"),
      render: (pin) => (
        <Text size="sm">{t("version", { version: pin.version })}</Text>
      ),
    },
    {
      key: "label",
      header: t("columns.label"),
      render: (pin) => <Text size="sm">{pin.label ?? t("noLabel")}</Text>,
    },
    {
      key: "hash",
      header: t("columns.hash"),
      render: (pin) => (
        <Text size="xs" ff="monospace" style={{ wordBreak: "break-all" }}>
          {pin.hash}
        </Text>
      ),
    },
  ];

  return (
    <Stack gap="xs">
      <Text size="sm" fw={600}>
        {t("runTitle")} {runID}
      </Text>
      {run.data === undefined ? (
        run.error === undefined ? (
          <Text size="sm" c="dimmed">
            {t("loading")}
          </Text>
        ) : (
          <Text size="sm" c="red">
            {errorMessage(run.error)}
          </Text>
        )
      ) : run.data.parts === undefined ? (
        <Text size="sm" c="dimmed">
          {t("notRecorded")}
        </Text>
      ) : (
        <DataTable
          caption={`${t("caption")} ${runID}`}
          columns={columns}
          rows={run.data.parts}
          getRowKey={(pin, index) => `${pin.kind}:${pin.id}:${index}`}
          minWidth={720}
          empty={
            <Text size="sm" c="dimmed">
              {t("empty")}
            </Text>
          }
        />
      )}
    </Stack>
  );
}

/** Part pins resolved by each run in an audit export, read from the stored run. */
export function ResolvedRunParts({ runIDs }: { runIDs: readonly string[] }) {
  const t = useTranslations("Audit.resolved");
  if (runIDs.length === 0) return null;
  return (
    <FormSection
      id="audit-resolved"
      title={t("title")}
      description={t("description")}
    >
      <Stack gap="lg">
        {runIDs.map((runID) => (
          <ResolvedRun key={runID} runID={runID} />
        ))}
      </Stack>
    </FormSection>
  );
}
