"use client";

import { Alert, Badge, Button, Group, Stack, Text } from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useFormatter, useTranslations } from "next-intl";

import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { FormSection } from "@/app/_components/form-section";
import { LoadState } from "@/app/_components/load-state";
import { errorMessage } from "@/app/_lib/errors";
import { formatDateTimeValue } from "@/app/_lib/format";
import type { NavigateHandler, Loadable } from "./types";
import { VersionDetailCard } from "./version-detail-card";

export function VersionList({
  detail,
  versions,
  versionResource,
  selectedVersion,
  versionError,
  rollbackAllowed,
  blocked,
  preparingRollback,
  onSelectVersion,
  onCloseDetail,
  onRollback,
  onNavigate,
}: {
  detail: Toolbox.Detail;
  versions: Loadable<Toolbox.VersionSummary[]>;
  versionResource: Loadable<{
    version: Toolbox.VersionDetail;
    previous?: Toolbox.VersionDetail;
  }>;
  selectedVersion: number | undefined;
  versionError: string | undefined;
  rollbackAllowed: boolean;
  blocked: boolean;
  preparingRollback: number | undefined;
  onSelectVersion: (version: number) => void;
  onCloseDetail: () => void;
  onRollback: (version: number) => void;
  onNavigate?: NavigateHandler;
}) {
  const t = useTranslations("Toolboxes.versions");
  const format = useFormatter();
  const versionsLoading =
    versions.data === undefined && versions.error === undefined;
  const versionsError =
    versions.error === undefined ? undefined : errorMessage(versions.error);

  const versionColumns: DataTableColumn<Toolbox.VersionSummary>[] = [
    {
      key: "version",
      header: t("history.columns.version"),
      render: (row) => (
        <Text size="sm" fw={500}>
          {t("history.versionLabel", { version: row.version })}
        </Text>
      ),
    },
    {
      key: "status",
      header: t("history.columns.status"),
      render: (row) => (
        <Badge
          variant="light"
          color={row.status === "published" ? "green" : "gray"}
        >
          {t(`history.status.${row.status}`)}
        </Badge>
      ),
    },
    {
      key: "hash",
      header: t("history.columns.hash"),
      render: (row) => (
        <Text size="xs" ff="monospace" style={{ wordBreak: "break-all" }}>
          {row.hash}
        </Text>
      ),
    },
    {
      key: "details",
      header: t("history.columns.details"),
      render: (row) => (
        <Stack gap={2}>
          {row.note && (
            <Text size="sm">{t("history.note", { value: row.note })}</Text>
          )}
          {row.revertedFrom !== null && (
            <Text size="xs" c="dimmed">
              {t("history.revertedFrom", { version: row.revertedFrom })}
            </Text>
          )}
          <Text size="xs" c="dimmed">
            <time dateTime={row.createdAt}>
              {t("history.createdAt", {
                value: formatDateTimeValue(row.createdAt, format.dateTime),
              })}
            </time>
          </Text>
          {row.publishedAt && (
            <Text size="xs" c="dimmed">
              <time dateTime={row.publishedAt}>
                {t("history.publishedAt", {
                  value: formatDateTimeValue(row.publishedAt, format.dateTime),
                })}
              </time>
            </Text>
          )}
        </Stack>
      ),
    },
    {
      key: "actions",
      header: t("history.columns.actions"),
      render: (row) => (
        <Group gap="xs" wrap="wrap">
          <Button
            type="button"
            size="xs"
            variant="subtle"
            aria-label={t("history.viewVersion", { version: row.version })}
            disabled={blocked}
            onClick={() => onSelectVersion(row.version)}
          >
            {t("history.view")}
          </Button>
          {rollbackAllowed &&
            row.status === "published" &&
            row.version !== detail.publishedVersion && (
              <Button
                type="button"
                size="xs"
                variant="default"
                aria-label={t("history.rollbackVersion", {
                  version: row.version,
                })}
                loading={preparingRollback === row.version}
                disabled={blocked}
                onClick={() => onRollback(row.version)}
              >
                {t("history.rollback")}
              </Button>
            )}
        </Group>
      ),
    },
  ];

  return (
    <FormSection
      id="versions-history"
      title={t("history.title")}
      description={t("history.description")}
    >
      <DataTable
        caption={t("history.caption")}
        columns={versionColumns}
        rows={versions.data ?? []}
        getRowKey={(row) => String(row.version)}
        loading={versionsLoading}
        error={versionsError}
        onRetry={versions.reload}
        minWidth={720}
        empty={
          <Text size="sm" c="dimmed">
            {t("history.empty")}
          </Text>
        }
      />
      {versionError && (
        <Alert color="red" role="alert">
          <Text size="sm">{versionError}</Text>
        </Alert>
      )}
      {selectedVersion !== undefined &&
        (versionResource.data !== undefined ? (
          <VersionDetailCard
            version={versionResource.data.version}
            previous={versionResource.data.previous}
            currentPublished={detail.publishedVersion}
            onClose={onCloseDetail}
            onNavigate={onNavigate}
          />
        ) : versionResource.error !== undefined ? (
          <LoadState
            error={errorMessage(versionResource.error)}
            onRetry={versionResource.reload}
          />
        ) : (
          <LoadState />
        ))}
    </FormSection>
  );
}
