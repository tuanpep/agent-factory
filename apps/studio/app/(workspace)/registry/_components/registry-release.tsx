"use client";

import { Alert, Badge, Stack, Text, Textarea } from "@mantine/core";
import type { Audit } from "@xone/contracts/audit";
import { Registry } from "@xone/contracts/registry";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { ConfirmModal } from "@/app/_components/confirm-modal";
import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { FormSection } from "@/app/_components/form-section";
import { ReleaseDiff } from "@/app/_components/release/diff";
import {
  ReleaseTimeline,
  type RowAction,
  type TimelineEntry,
} from "@/app/_components/release/timeline";
import { errorMessage, mapError } from "@/app/_lib/errors";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import { useUserNames } from "@/app/_lib/use-user-names";
import { manifestApi } from "../_lib/manifest-api";
import { downloadManifest, manifestFileName } from "../_lib/manifest";
import {
  deprecateRegistryVersion,
  fetchRegistryDiff,
  fetchRegistryReleases,
  fetchRegistryVersions,
  formatHistoryDate,
} from "../_lib/history";
import {
  buildDeprecateInput,
  labelEntries,
  labelsOf,
  type MoveMode,
} from "../_lib/labels";
import { PromoteDialog } from "./promote-dialog";

type Move = { mode: MoveMode; label?: string; target: number };

function actionColor(action: Audit.RegistryRelease["action"]) {
  if (action === "published") return "green";
  if (action === "promoted") return "blue";
  if (action === "rolled_back") return "orange";
  return "gray";
}

/**
 * How a library item is released: its versions and labels on the shared timeline, and the record of every move.
 * Rolling back moves a label; agents already published keep what they had until they are published again.
 */
export function RegistryRelease({
  item,
  usage,
  readOnly = false,
  summary,
  draftActions = [],
  onChanged,
  effect,
  admin = false,
}: {
  item: Registry.Item;
  usage?: Registry.Usage;
  readOnly?: boolean;
  /** Where the saved item stands against what is published. */
  summary: string;
  draftActions?: RowAction[];
  onChanged?: () => void;
  effect?: string;
  admin?: boolean;
}) {
  const t = useTranslations("Registry.versions");
  const tLabels = useTranslations("Registry.labels");
  const tReleases = useTranslations("Registry.releases");
  const tRelease = useTranslations("Release");
  const tManifest = useTranslations("Registry.manifest");
  const locale = useLocale();
  const nameOf = useUserNames(admin, item.maintainers);
  const itemID = item.id;
  const { name, kind } = item;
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
  const loadDiff = useCallback(
    async (from: number, to: number) => {
      const diff = await fetchRegistryDiff(itemID, from, to);
      return {
        rows: diff.fields,
        files: (diff.files ?? []).map((file) => ({
          path: file.name,
          before: file.before ?? undefined,
          after: file.after ?? undefined,
        })),
      };
    },
    [itemID],
  );
  const [moved, setMoved] = useState(item);
  const [source, setSource] = useState(item);
  if (source !== item) {
    setSource(item);
    setMoved(item);
  }
  const [move, setMove] = useState<Move>();
  const [deprecateTarget, setDeprecateTarget] =
    useState<Registry.VersionSummary>();
  const [deprecateReason, setDeprecateReason] = useState("");
  const [deprecateError, setDeprecateError] = useState<string>();
  const deprecateAction = useAction();
  const [exportError, setExportError] = useState<string>();
  const rows = versions.data ?? [];
  const labels = labelsOf(moved);
  // Agents take a guardrail's latest version, whatever its labels say.
  const live =
    labels[kind === "guardrail" ? Registry.LATEST : Registry.DEFAULT_LABEL];

  function handleMoved(next: Registry.Item) {
    setMoved(next);
    invalidate(`registry:${itemID}`);
    releases.reload();
    onChanged?.();
  }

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
      render: (row) => <Text size="sm">{nameOf(row.actor)}</Text>,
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

  /** What may be done to one version: move a label to or back to it, deprecate it, export it. */
  function actionsOf(entry: Registry.VersionSummary): RowAction[] {
    const version = entry.version;
    // Production and staging are always offered, then any other label set on the item. The server moves latest.
    const names = new Set([
      Registry.DEFAULT_LABEL,
      "staging",
      ...labelEntries(labels)
        .filter((label) => !label.reserved)
        .map((label) => label.label),
    ]);
    const moves: RowAction[] = [...names]
      .filter((name) => labels[name] !== version)
      .map((name) => {
        const mode: MoveMode =
          (labels[name] ?? 0) > version ? "rollback" : "promote";
        return {
          key: `${mode}:${name}`,
          label: tLabels(mode === "rollback" ? "rollBackTo" : "promoteTo", {
            name,
            version,
          }),
          onClick: () => setMove({ mode, label: name, target: version }),
        };
      });
    return [
      ...(readOnly
        ? []
        : [
            ...moves,
            {
              key: "add",
              label: tLabels("addHere", { version }),
              onClick: () => setMove({ mode: "add", target: version }),
            },
            ...(entry.deprecated === true
              ? []
              : [
                  {
                    key: "deprecate",
                    label: t("deprecateVersion", { version }),
                    color: "orange",
                    onClick: () => {
                      setDeprecateError(undefined);
                      setDeprecateReason("");
                      setDeprecateTarget(entry);
                    },
                  },
                ]),
          ]),
      {
        key: "export",
        label: t("exportVersion", { version }),
        onClick: () => void handleExport(version),
      },
    ];
  }

  const entries: TimelineEntry[] = rows.toReversed().map((entry) => ({
    key: String(entry.version),
    title: tRelease("versionLabel", { version: entry.version }),
    live: live === entry.version,
    labels: labelEntries(labels)
      .filter((label) => label.version === entry.version)
      .map((label) => label.label),
    badges:
      entry.deprecated === true
        ? [{ label: t("deprecated"), color: "orange" }]
        : [],
    note: entry.changelog ?? undefined,
    meta: (
      <>
        {nameOf(entry.author)} ·{" "}
        <time dateTime={entry.createdAt}>
          {formatHistoryDate(entry.createdAt, locale)}
        </time>
      </>
    ),
    details: (
      <Text size="xs" ff="monospace" style={{ wordBreak: "break-all" }}>
        {tRelease("hash")}: {entry.hash}
      </Text>
    ),
    actions: actionsOf(entry),
  }));

  return (
    <>
      <Stack gap="lg">
        {exportError && (
          <Alert color="red" title={tManifest("exportFailed")} role="alert">
            <Text size="sm">{exportError}</Text>
          </Alert>
        )}
        <ReleaseTimeline
          draft={{
            summary: effect ? `${summary} · ${effect}` : summary,
            actions: draftActions,
          }}
          entries={entries}
          loading={versions.data === undefined && versions.error === undefined}
          error={
            versions.error === undefined
              ? undefined
              : errorMessage(versions.error)
          }
          onRetry={versions.reload}
          empty={t("empty")}
        />
        <ReleaseDiff
          cacheKey={`registry:${itemID}:diff`}
          versions={rows.map((entry) => entry.version)}
          load={loadDiff}
        />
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
      {move && (
        <PromoteDialog
          opened
          onClose={() => setMove(undefined)}
          itemID={itemID}
          mode={move.mode}
          label={move.label}
          target={move.target}
          currentVersion={
            move.label === undefined ? undefined : labels[move.label]
          }
          versions={rows}
          usage={usage}
          note={effect}
          onPromoted={handleMoved}
        />
      )}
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
