"use client";

import {
  Alert,
  Badge,
  Button,
  Group,
  NativeSelect,
  Stack,
  Text,
  Textarea,
} from "@mantine/core";
import type { Audit } from "@xone/contracts/audit";
import type { Registry } from "@xone/contracts/registry";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { ConfirmModal } from "@/app/_components/confirm-modal";
import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { FormSection } from "@/app/_components/form-section";
import { errorMessage, mapError } from "@/app/_lib/errors";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import { manifestApi } from "../_lib/manifest-api";
import { downloadManifest, manifestFileName } from "../_lib/manifest";
import {
  defaultVersionPair,
  deprecateRegistryVersion,
  diffValueText,
  fetchRegistryDiff,
  fetchRegistryReleases,
  fetchRegistryVersions,
  formatHistoryDate,
} from "../_lib/history";
import { fetchItemLabels, labelNames, type ItemLabels } from "../_lib/promote";
import { PromoteDialog } from "./promote-dialog";
import { buildDeprecateInput } from "../_lib/labels";

function DiffValue({ value }: { value: unknown }) {
  const t = useTranslations("Registry.versions.diff");
  if (value === undefined) {
    return (
      <Text size="xs" c="dimmed">
        {t("missing")}
      </Text>
    );
  }
  return (
    <Text
      component="pre"
      size="xs"
      style={{
        margin: 0,
        whiteSpace: "pre-wrap",
        wordBreak: "break-word",
        fontFamily: "var(--mantine-font-family-monospace)",
      }}
    >
      {diffValueText(value)}
    </Text>
  );
}

function VersionComparison({
  itemID,
  versions,
}: {
  itemID: string;
  versions: Registry.VersionSummary[];
}) {
  const t = useTranslations("Registry.versions");
  const tDiff = useTranslations("Registry.versions.diff");
  const [from, setFrom] = useState<number>();
  const [to, setTo] = useState<number>();
  const pair = defaultVersionPair(versions);
  const selectedFrom = from ?? pair?.from;
  const selectedTo = to ?? pair?.to;
  const loadDiff = useCallback(() => {
    if (selectedFrom === undefined || selectedTo === undefined) {
      return Promise.resolve(undefined);
    }
    return fetchRegistryDiff(itemID, selectedFrom, selectedTo);
  }, [itemID, selectedFrom, selectedTo]);
  const diff = useResource(
    `registry:${itemID}:diff:${selectedFrom ?? "none"}:${selectedTo ?? "none"}`,
    loadDiff,
  );

  const options = versions.map((entry) => ({
    value: String(entry.version),
    label: t("versionLabel", { version: entry.version }),
  }));

  const fieldColumns: DataTableColumn<Registry.FieldChange>[] = [
    {
      key: "path",
      header: tDiff("path"),
      render: (change) => (
        <Text size="xs" ff="monospace">
          {change.path}
        </Text>
      ),
    },
    {
      key: "before",
      header: tDiff("before", { version: selectedFrom ?? "" }),
      render: (change) => <DiffValue value={change.before} />,
    },
    {
      key: "after",
      header: tDiff("after", { version: selectedTo ?? "" }),
      render: (change) => <DiffValue value={change.after} />,
    },
  ];

  const fileColumns: DataTableColumn<Registry.FileChange>[] = [
    {
      key: "name",
      header: tDiff("fileName"),
      render: (change) => (
        <Text size="xs" ff="monospace">
          {change.name}
        </Text>
      ),
    },
    {
      key: "before",
      header: tDiff("before", { version: selectedFrom ?? "" }),
      render: (change) => (
        <Text size="xs" ff="monospace" style={{ wordBreak: "break-all" }}>
          {change.before ?? tDiff("missing")}
        </Text>
      ),
    },
    {
      key: "after",
      header: tDiff("after", { version: selectedTo ?? "" }),
      render: (change) => (
        <Text size="xs" ff="monospace" style={{ wordBreak: "break-all" }}>
          {change.after ?? tDiff("missing")}
        </Text>
      ),
    },
  ];

  const files = diff.data?.files ?? [];

  return (
    <FormSection
      id="versions-diff"
      title={tDiff("title")}
      description={tDiff("description")}
    >
      <Group grow align="flex-end">
        <NativeSelect
          label={tDiff("from")}
          data={options}
          value={selectedFrom === undefined ? "" : String(selectedFrom)}
          onChange={(event) => setFrom(Number(event.currentTarget.value))}
          disabled={versions.length === 0}
        />
        <NativeSelect
          label={tDiff("to")}
          data={options}
          value={selectedTo === undefined ? "" : String(selectedTo)}
          onChange={(event) => setTo(Number(event.currentTarget.value))}
          disabled={versions.length === 0}
        />
      </Group>
      <DataTable
        caption={tDiff("caption")}
        columns={fieldColumns}
        rows={diff.data?.fields ?? []}
        getRowKey={(row) => row.path}
        loading={diff.data === undefined && diff.error === undefined}
        error={diff.error === undefined ? undefined : errorMessage(diff.error)}
        onRetry={diff.reload}
        minWidth={640}
        empty={
          <Text size="sm" c="dimmed">
            {tDiff("noChanges")}
          </Text>
        }
      />
      {files.length > 0 && (
        <Stack gap="xs">
          <Text size="sm" fw={600}>
            {tDiff("filesTitle")}
          </Text>
          <DataTable
            caption={tDiff("filesCaption")}
            columns={fileColumns}
            rows={files}
            getRowKey={(row) => row.name}
            minWidth={480}
          />
        </Stack>
      )}
    </FormSection>
  );
}

function actionColor(action: Audit.RegistryRelease["action"]) {
  if (action === "published") return "green";
  if (action === "promoted") return "blue";
  if (action === "rolled_back") return "orange";
  return "gray";
}

function LabelsSection({
  itemID,
  versions,
  usageAgents,
  readOnly,
  effect,
}: {
  itemID: string;
  versions: Registry.VersionSummary[];
  usageAgents: { id: string; name: string }[];
  readOnly: boolean;
  effect?: string;
}) {
  const t = useTranslations("Registry.labels");
  const tVersions = useTranslations("Registry.versions");
  const loadLabels = useCallback(() => fetchItemLabels(itemID), [itemID]);
  const labels = useResource(`registry:${itemID}:labels`, loadLabels);
  const [promoteLabel, setPromoteLabel] = useState<string>();

  const rows = labelNames(labels.data ?? {}).map((name) => ({
    label: name,
    version: labels.data?.[name],
  }));

  const columns: DataTableColumn<{ label: string; version?: number }>[] = [
    {
      key: "label",
      header: t("columns.label"),
      render: (row) => (
        <Text size="sm" fw={500}>
          {row.label}
        </Text>
      ),
    },
    {
      key: "version",
      header: t("columns.version"),
      render: (row) =>
        row.version === undefined ? (
          <Text size="sm" c="dimmed">
            {t("unset")}
          </Text>
        ) : (
          <Text size="sm">
            {tVersions("versionLabel", { version: row.version })}
          </Text>
        ),
    },
    {
      key: "actions",
      header: t("columns.actions"),
      render: (row) => (
        <Button
          type="button"
          size="xs"
          variant="default"
          disabled={readOnly || versions.length === 0}
          onClick={() => setPromoteLabel(row.label)}
        >
          {t("promote")}
        </Button>
      ),
    },
  ];

  return (
    <>
      <FormSection
        id="versions-labels"
        title={t("title")}
        description={t("description")}
      >
        <DataTable
          caption={t("caption")}
          columns={columns}
          rows={rows}
          getRowKey={(row) => row.label}
          loading={labels.data === undefined && labels.error === undefined}
          error={
            labels.error === undefined ? undefined : errorMessage(labels.error)
          }
          onRetry={labels.reload}
          minWidth={480}
          empty={
            <Text size="sm" c="dimmed">
              {t("empty")}
            </Text>
          }
        />
      </FormSection>
      {promoteLabel !== undefined && (
        <PromoteDialog
          opened
          onClose={() => setPromoteLabel(undefined)}
          itemID={itemID}
          label={promoteLabel}
          currentVersion={labels.data?.[promoteLabel]}
          versions={versions}
          usageAgents={usageAgents}
          readOnly={readOnly}
          note={effect}
          onPromoted={(next: ItemLabels) => {
            labels.reload();
            void next;
          }}
        />
      )}
    </>
  );
}

/** Published history, release history, changelog and side-by-side diff for one versioned registry item. */
export function RegistryVersionsPanel({
  itemID,
  name,
  kind,
  usageAgents = [],
  readOnly = false,
  onChanged,
  effect,
}: {
  itemID: string;
  name?: string;
  kind?: Registry.Kind;
  usageAgents?: { id: string; name: string }[];
  readOnly?: boolean;
  onChanged?: () => void;
  effect?: string;
}) {
  const t = useTranslations("Registry.versions");
  const tReleases = useTranslations("Registry.releases");
  const tManifest = useTranslations("Registry.manifest");
  const locale = useLocale();
  const loadVersions = useCallback(
    () => fetchRegistryVersions(itemID),
    [itemID],
  );
  const versions = useResource(`registry:${itemID}:versions`, loadVersions);
  const loadReleases = useCallback(
    () => fetchRegistryReleases(itemID),
    [itemID],
  );
  const releases = useResource(`registry:${itemID}:releases`, loadReleases);
  const [deprecateTarget, setDeprecateTarget] =
    useState<Registry.VersionSummary>();
  const [deprecateReason, setDeprecateReason] = useState("");
  const [deprecateError, setDeprecateError] = useState<string>();
  const deprecateAction = useAction();
  const [exportingVersion, setExportingVersion] = useState<number>();
  const [exportError, setExportError] = useState<string>();
  const rows = versions.data ?? [];

  async function handleDeprecate(): Promise<boolean> {
    if (!deprecateTarget) return true;
    const built = buildDeprecateInput(deprecateReason);
    if ("issues" in built) {
      setDeprecateError(Object.values(built.issues).join(" "));
      return false;
    }
    const done = await deprecateAction.runDetailed(() =>
      deprecateRegistryVersion(itemID, deprecateTarget.version, built.input),
    );
    if ("failure" in done) {
      setDeprecateError(mapError(done.failure).message);
      return false;
    }
    setDeprecateTarget(undefined);
    setDeprecateReason("");
    setDeprecateError(undefined);
    invalidate(`registry:${itemID}`);
    onChanged?.();
    return true;
  }

  async function handleExport(version: number) {
    setExportError(undefined);
    setExportingVersion(version);
    try {
      const fallback =
        name !== undefined &&
        (kind === "skill" || kind === "prompt" || kind === "policy")
          ? manifestFileName(name, kind)
          : `${name ?? itemID}.yaml`;
      const exported = await manifestApi.export(itemID, version, fallback);
      downloadManifest(exported.blob, exported.filename);
    } catch (cause) {
      setExportError(errorMessage(cause));
    } finally {
      setExportingVersion(undefined);
    }
  }

  const releaseColumns: DataTableColumn<Audit.RegistryRelease>[] = [
    {
      key: "time",
      header: tReleases("columns.time"),
      render: (row) => (
        <Text size="xs" c="dimmed">
          <time dateTime={row.time}>{formatHistoryDate(row.time, locale)}</time>
        </Text>
      ),
    },
    {
      key: "action",
      header: tReleases("columns.action"),
      render: (row) => (
        <Badge variant="light" color={actionColor(row.action)} size="sm">
          {tReleases(`actions.${row.action}`)}
        </Badge>
      ),
    },
    {
      key: "version",
      header: tReleases("columns.version"),
      render: (row) => (
        <Text size="sm" ff="monospace">
          {row.from !== undefined && row.from !== row.to
            ? tReleases("versionRange", {
                baseline: row.from,
                target: row.to,
              })
            : tReleases("versionSingle", { target: row.to })}
        </Text>
      ),
    },
    {
      key: "label",
      header: tReleases("columns.label"),
      render: (row) =>
        row.label ? (
          <Text size="sm" ff="monospace">
            {row.label}
          </Text>
        ) : (
          <Text size="sm" c="dimmed">
            {tReleases("none")}
          </Text>
        ),
    },
    {
      key: "actor",
      header: tReleases("columns.actor"),
      render: (row) => <Text size="sm">{row.actor}</Text>,
    },
    {
      key: "reason",
      header: tReleases("columns.reason"),
      render: (row) =>
        row.reason ? (
          <Text size="sm">{row.reason}</Text>
        ) : (
          <Text size="sm" c="dimmed">
            {tReleases("none")}
          </Text>
        ),
    },
  ];

  const columns: DataTableColumn<Registry.VersionSummary>[] = [
    {
      key: "version",
      header: t("columns.version"),
      render: (row) => (
        <Text size="sm" fw={500}>
          {t("versionLabel", { version: row.version })}
        </Text>
      ),
    },
    {
      key: "hash",
      header: t("columns.hash"),
      render: (row) => (
        <Text size="xs" ff="monospace" style={{ wordBreak: "break-all" }}>
          {row.hash}
        </Text>
      ),
    },
    {
      key: "changelog",
      header: t("columns.changelog"),
      render: (row) =>
        row.changelog ? (
          <Text size="sm">{row.changelog}</Text>
        ) : (
          <Text size="sm" c="dimmed">
            {t("noChangelog")}
          </Text>
        ),
    },
    {
      key: "author",
      header: t("columns.author"),
      render: (row) => <Text size="sm">{row.author}</Text>,
    },
    {
      key: "createdAt",
      header: t("columns.createdAt"),
      render: (row) => (
        <Text size="xs" c="dimmed">
          <time dateTime={row.createdAt}>
            {formatHistoryDate(row.createdAt, locale)}
          </time>
        </Text>
      ),
    },
    {
      key: "status",
      header: t("columns.status"),
      render: (row) =>
        row.deprecated === true ? (
          <Badge variant="light" color="orange" size="sm">
            {t("deprecated")}
          </Badge>
        ) : (
          <Text size="sm" c="dimmed">
            {t("active")}
          </Text>
        ),
    },
    {
      key: "actions",
      header: t("columns.actions"),
      render: (row) => (
        <Group gap="xs">
          {!(readOnly || row.deprecated === true) && (
            <Button
              type="button"
              size="xs"
              variant="subtle"
              color="orange"
              aria-label={t("deprecateVersion", { version: row.version })}
              onClick={() => {
                setDeprecateError(undefined);
                setDeprecateReason("");
                setDeprecateTarget(row);
              }}
            >
              {t("deprecate")}
            </Button>
          )}
          <Button
            type="button"
            size="xs"
            variant="subtle"
            aria-label={t("exportVersion", { version: row.version })}
            loading={exportingVersion === row.version}
            disabled={
              exportingVersion !== undefined && exportingVersion !== row.version
            }
            onClick={() => void handleExport(row.version)}
          >
            {t("export")}
          </Button>
        </Group>
      ),
    },
  ];

  return (
    <>
      <Stack gap="xl">
        {exportError && (
          <Alert color="red" title={tManifest("exportFailed")} role="alert">
            <Text size="sm">{exportError}</Text>
          </Alert>
        )}
        <FormSection
          id="versions-history"
          title={t("title")}
          description={t("description")}
        >
          <DataTable
            caption={t("caption")}
            columns={columns}
            rows={rows}
            getRowKey={(row) => String(row.version)}
            loading={
              versions.data === undefined && versions.error === undefined
            }
            error={
              versions.error === undefined
                ? undefined
                : errorMessage(versions.error)
            }
            onRetry={versions.reload}
            minWidth={840}
            empty={
              <Text size="sm" c="dimmed">
                {t("empty")}
              </Text>
            }
          />
        </FormSection>
        {rows.length > 0 && (
          <VersionComparison itemID={itemID} versions={rows} />
        )}
        {rows.length > 0 && (
          <LabelsSection
            itemID={itemID}
            versions={rows}
            usageAgents={usageAgents}
            readOnly={readOnly}
            effect={effect}
          />
        )}
        <FormSection
          id="release-history"
          title={tReleases("title")}
          description={tReleases("description")}
        >
          <DataTable
            caption={tReleases("caption")}
            columns={releaseColumns}
            rows={releases.data ?? []}
            getRowKey={(row, index) => `${row.time}:${row.action}:${index}`}
            loading={
              releases.data === undefined && releases.error === undefined
            }
            error={
              releases.error === undefined
                ? undefined
                : errorMessage(releases.error)
            }
            onRetry={releases.reload}
            minWidth={840}
            empty={
              <Text size="sm" c="dimmed">
                {tReleases("empty")}
              </Text>
            }
          />
        </FormSection>
      </Stack>
      <ConfirmModal
        opened={deprecateTarget !== undefined}
        onClose={() => {
          if (!deprecateAction.pending) {
            setDeprecateTarget(undefined);
            setDeprecateError(undefined);
          }
        }}
        onConfirm={handleDeprecate}
        title={
          deprecateTarget
            ? t("deprecateTitle", { version: deprecateTarget.version })
            : ""
        }
        confirmLabel={t("deprecateConfirm")}
        color="orange"
        pending={deprecateAction.pending}
      >
        <Stack gap="sm">
          <Text size="sm">{t("deprecateBody")}</Text>
          <Textarea
            label={t("deprecateReason")}
            value={deprecateReason}
            onChange={(event) => {
              setDeprecateReason(event.currentTarget.value);
              setDeprecateError(undefined);
            }}
            maxLength={500}
            autosize
            minRows={2}
          />
          {deprecateError && (
            <Alert color="red" role="alert">
              <Text size="sm">{deprecateError}</Text>
            </Alert>
          )}
        </Stack>
      </ConfirmModal>
    </>
  );
}
