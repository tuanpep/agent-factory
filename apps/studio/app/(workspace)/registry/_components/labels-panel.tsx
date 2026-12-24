"use client";

import {
  Alert,
  Anchor,
  Badge,
  Button,
  Group,
  List,
  NativeSelect,
  Stack,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import { Registry } from "@xone/contracts/registry";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useCallback, useState } from "react";

import { ConfirmModal } from "@/app/_components/confirm-modal";
import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { FormSection } from "@/app/_components/form-section";
import { conflictOf, errorMessage, mapError } from "@/app/_lib/errors";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import {
  diffValueText,
  fetchRegistryDiff,
  fetchRegistryVersions,
  promoteRegistryLabel,
} from "../_lib/history";
import {
  buildPromoteInput,
  comparisonPair,
  defaultTargetVersion,
  labelEntries,
  labelImpact,
  labelsOf,
  parseLabelName,
  rollbackTargets,
  type LabelEntry,
  type MoveMode,
} from "../_lib/labels";

type LabelDialog =
  | { mode: "add" }
  | { mode: "promote"; label: string }
  | { mode: "rollback"; label: string };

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

function VersionDiff({
  itemID,
  from,
  to,
}: {
  itemID: string;
  from?: number;
  to?: number;
}) {
  const t = useTranslations("Registry.labels");
  const tDiff = useTranslations("Registry.versions.diff");
  const loadDiff = useCallback(() => {
    if (from === undefined || to === undefined) {
      return Promise.resolve(undefined);
    }
    return fetchRegistryDiff(itemID, from, to);
  }, [itemID, from, to]);
  const diff = useResource(
    `registry:${itemID}:diff:${from ?? "none"}:${to ?? "none"}`,
    loadDiff,
  );

  if (from === undefined || to === undefined) {
    return (
      <Text size="sm" c="dimmed">
        {t("diffUnavailable")}
      </Text>
    );
  }

  if (diff.error !== undefined) {
    return (
      <Alert color="red" role="alert">
        <Stack gap="sm">
          <Text size="sm">{errorMessage(diff.error)}</Text>
          <Button
            type="button"
            variant="default"
            size="xs"
            w="fit-content"
            onClick={diff.reload}
          >
            {t("retry")}
          </Button>
        </Stack>
      </Alert>
    );
  }

  if (!diff.loaded || diff.data === undefined) {
    return (
      <Text size="sm" c="dimmed">
        {t("diffLoading")}
      </Text>
    );
  }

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
      header: tDiff("before", { version: from }),
      render: (change) => <DiffValue value={change.before} />,
    },
    {
      key: "after",
      header: tDiff("after", { version: to }),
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
      header: tDiff("before", { version: from }),
      render: (change) => (
        <Text size="xs" ff="monospace" style={{ wordBreak: "break-all" }}>
          {change.before ?? tDiff("missing")}
        </Text>
      ),
    },
    {
      key: "after",
      header: tDiff("after", { version: to }),
      render: (change) => (
        <Text size="xs" ff="monospace" style={{ wordBreak: "break-all" }}>
          {change.after ?? tDiff("missing")}
        </Text>
      ),
    },
  ];

  const files = diff.data.files ?? [];
  return (
    <Stack gap="sm">
      <DataTable
        caption={tDiff("caption")}
        columns={fieldColumns}
        rows={diff.data.fields}
        getRowKey={(row) => row.path}
        minWidth={520}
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
    </Stack>
  );
}

function ImpactList({
  label,
  usage,
}: {
  label: string;
  usage?: Registry.Usage;
}) {
  const t = useTranslations("Registry.labels");
  if (!usage) {
    return (
      <Text size="sm" c="dimmed">
        {t("impactLoading")}
      </Text>
    );
  }
  const impact = labelImpact(usage, label);
  return (
    <Stack gap="sm">
      <Text size="sm" fw={600}>
        {t("impactTitle")}
      </Text>
      <Stack gap={4}>
        <Text size="sm" fw={500}>
          {t("followingLabel", { name: label })}
        </Text>
        {impact.followers.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("followingEmpty", { name: label })}
          </Text>
        ) : (
          <List size="sm">
            {impact.followers.map((entry) => (
              <List.Item key={entry.id}>
                <Anchor component={Link} href={`/agents/${entry.id}`} size="sm">
                  {entry.name}
                </Anchor>
                {" · "}
                {entry.resolvedVersion !== null
                  ? t("followsDetail", {
                      name: label,
                      version: entry.resolvedVersion,
                    })
                  : t("followsUnresolved", { name: label })}
              </List.Item>
            ))}
          </List>
        )}
      </Stack>
      <Stack gap={4}>
        <Text size="sm" fw={500}>
          {t("pinned")}
        </Text>
        {impact.pins.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("pinnedEmpty")}
          </Text>
        ) : (
          <List size="sm">
            {impact.pins.map((entry) => (
              <List.Item key={entry.id}>
                <Anchor component={Link} href={`/agents/${entry.id}`} size="sm">
                  {entry.name}
                </Anchor>
                {" · "}
                {"version" in entry.ref
                  ? t("pinnedDetail", { version: entry.ref.version })
                  : ""}{" "}
                <Badge variant="light" color="gray" size="xs">
                  {t("unaffected")}
                </Badge>
              </List.Item>
            ))}
          </List>
        )}
      </Stack>
      {impact.otherLabels.length > 0 && (
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            {t("otherLabels")}
          </Text>
          <List size="sm">
            {impact.otherLabels.map((entry) => {
              const other =
                "label" in entry.ref ? entry.ref.label : Registry.DEFAULT_LABEL;
              return (
                <List.Item key={entry.id}>
                  <Anchor
                    component={Link}
                    href={`/agents/${entry.id}`}
                    size="sm"
                  >
                    {entry.name}
                  </Anchor>
                  {" · "}
                  {entry.resolvedVersion !== null
                    ? t("followsDetail", {
                        name: other,
                        version: entry.resolvedVersion,
                      })
                    : t("followsUnresolved", { name: other })}{" "}
                  <Badge variant="light" color="gray" size="xs">
                    {t("unaffected")}
                  </Badge>
                </List.Item>
              );
            })}
          </List>
        </Stack>
      )}
    </Stack>
  );
}

function LabelMoveDialog({
  itemID,
  mode,
  label,
  currentVersion,
  versions,
  usage,
  effect,
  onClose,
  onMoved,
}: {
  itemID: string;
  mode: MoveMode;
  label?: string;
  currentVersion?: number;
  versions: Registry.VersionSummary[];
  usage?: Registry.Usage;
  effect?: string;
  onClose: () => void;
  onMoved: (item: Registry.Item) => void;
}) {
  const t = useTranslations("Registry.labels");
  const [labelName, setLabelName] = useState(label ?? "");
  const [nameError, setNameError] = useState<string>();
  const [target, setTarget] = useState<number | undefined>(() =>
    defaultTargetVersion(mode, versions, currentVersion),
  );
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string>();
  const [error, setError] = useState<string>();
  const action = useAction();

  const available =
    mode === "rollback" ? rollbackTargets(versions, currentVersion) : versions;
  const selectedTarget =
    target ?? defaultTargetVersion(mode, versions, currentVersion);
  const effectiveLabel =
    mode === "add" ? labelName.trim() : (label ?? labelName.trim());
  const pair =
    selectedTarget === undefined
      ? undefined
      : comparisonPair(
          mode === "add" ? undefined : currentVersion,
          selectedTarget,
          versions,
        );

  const options = available.map((entry) => ({
    value: String(entry.version),
    label:
      entry.deprecated === true
        ? t("versionOptionDeprecated", { version: entry.version })
        : t("versionOption", { version: entry.version }),
  }));

  async function confirm(): Promise<boolean> {
    setError(undefined);
    let finalLabel = label;
    if (mode === "add") {
      const parsed = parseLabelName(labelName);
      if ("error" in parsed) {
        setNameError(t(`errors.${parsed.error}`));
        return false;
      }
      setNameError(undefined);
      finalLabel = parsed.label;
    }
    if (!finalLabel || selectedTarget === undefined) return false;
    const built = buildPromoteInput({
      version: selectedTarget,
      ...(mode === "add" || currentVersion === undefined
        ? {}
        : { expectedVersion: currentVersion }),
      reason,
    });
    if ("issues" in built) {
      setReasonError(
        built.issues.reason ? t("errors.reason") : t("errors.invalid"),
      );
      return false;
    }
    setReasonError(undefined);
    const result = await action.runDetailed(() =>
      promoteRegistryLabel(itemID, finalLabel, built.input),
    );
    if ("failure" in result) {
      setError(mapError(result.failure).message);
      const conflict = conflictOf(result.failure);
      if (conflict) {
        const parsed = Registry.Item.safeParse(conflict.current);
        if (parsed.success) onMoved(parsed.data);
      }
      return false;
    }
    onMoved(result.value);
    return true;
  }

  const title =
    mode === "add"
      ? t("addTitle")
      : mode === "rollback"
        ? t("rollBackTitle", { name: label ?? "" })
        : t("promoteTitle", { name: label ?? "" });
  const confirmLabel =
    mode === "add"
      ? t("confirmAdd")
      : mode === "rollback"
        ? t("confirmRollBack")
        : t("confirmPromote");

  return (
    <ConfirmModal
      opened
      onClose={onClose}
      onConfirm={confirm}
      title={title}
      confirmLabel={confirmLabel}
      color={mode === "rollback" ? "orange" : "blue"}
      pending={action.pending}
    >
      <Stack gap="sm">
        {mode === "add" && (
          <TextInput
            label={t("labelField")}
            description={t("labelHint")}
            value={labelName}
            onChange={(event) => {
              setLabelName(event.currentTarget.value);
              setNameError(undefined);
            }}
            error={nameError}
            maxLength={40}
            required
          />
        )}
        {currentVersion !== undefined ? (
          <Text size="sm">
            {t("currentVersion", { version: currentVersion })}
          </Text>
        ) : (
          mode !== "add" && (
            <Text size="sm" c="dimmed">
              {t("noCurrentVersion")}
            </Text>
          )
        )}
        <NativeSelect
          label={t("versionField")}
          data={options}
          value={selectedTarget === undefined ? "" : String(selectedTarget)}
          onChange={(event) => setTarget(Number(event.currentTarget.value))}
          disabled={available.length === 0}
        />
        <Stack gap={4}>
          <Text size="sm" fw={600}>
            {t("diffTitle")}
          </Text>
          <VersionDiff itemID={itemID} from={pair?.from} to={pair?.to} />
        </Stack>
        {effect && <Text size="sm">{effect}</Text>}
        <ImpactList label={effectiveLabel} usage={usage} />
        <Textarea
          label={t("reason")}
          description={t("reasonHint")}
          value={reason}
          onChange={(event) => {
            setReason(event.currentTarget.value);
            setReasonError(undefined);
          }}
          error={reasonError}
          maxLength={500}
          autosize
          minRows={2}
        />
        {error && (
          <Alert color="red" role="alert">
            <Text size="sm">{error}</Text>
          </Alert>
        )}
      </Stack>
    </ConfirmModal>
  );
}

/** Labels pointing at published versions, with promote, rollback and impact dialogs. */
export function RegistryLabelsPanel({
  item,
  usage,
  readOnly = false,
  onChanged,
  effect,
}: {
  item: Registry.Item;
  usage?: Registry.Usage;
  readOnly?: boolean;
  onChanged?: () => void;
  effect?: string;
}) {
  const t = useTranslations("Registry.labels");
  const itemID = item.id;
  const loadVersions = useCallback(
    () => fetchRegistryVersions(itemID),
    [itemID],
  );
  const versions = useResource(`registry:${itemID}:versions`, loadVersions);
  const versionRows = versions.data ?? [];
  const [currentItem, setCurrentItem] = useState(item);
  const [sourceItem, setSourceItem] = useState(item);
  const [dialog, setDialog] = useState<LabelDialog>();
  if (sourceItem !== item) {
    setSourceItem(item);
    setCurrentItem(item);
  }

  const labels = labelsOf(currentItem);
  const entries = labelEntries(labels);

  function handleMoved(next: Registry.Item) {
    setCurrentItem(next);
    invalidate(`registry:${itemID}`);
    onChanged?.();
  }

  const columns: DataTableColumn<LabelEntry>[] = [
    {
      key: "label",
      header: t("columns.label"),
      render: (row) => (
        <Group gap="xs" wrap="wrap">
          <Text size="sm" fw={500} ff="monospace">
            {row.label}
          </Text>
          {row.label === Registry.DEFAULT_LABEL && (
            <Badge variant="light" color="blue" size="xs">
              {t("protected")}
            </Badge>
          )}
          {row.reserved && (
            <Badge variant="light" color="gray" size="xs">
              {t("server")}
            </Badge>
          )}
        </Group>
      ),
    },
    {
      key: "version",
      header: t("columns.version"),
      render: (row) => {
        const version = versionRows.find(
          (entry) => entry.version === row.version,
        );
        return (
          <Stack gap={2}>
            <Text size="sm">{t("versionLabel", { version: row.version })}</Text>
            {version?.deprecated === true && (
              <Badge variant="light" color="orange" size="xs">
                {t("deprecated")}
              </Badge>
            )}
          </Stack>
        );
      },
    },
    {
      key: "actions",
      header: t("columns.actions"),
      render: (row) => {
        if (row.reserved) {
          return (
            <Text size="sm" c="dimmed">
              {t("managed")}
            </Text>
          );
        }
        if (readOnly) return null;
        const canRollback =
          rollbackTargets(versionRows, row.version).length > 0;
        return (
          <Group gap="xs" wrap="wrap">
            <Button
              type="button"
              size="xs"
              variant="default"
              aria-label={t("promoteActionLabel", { name: row.label })}
              disabled={versionRows.length === 0}
              onClick={() => setDialog({ mode: "promote", label: row.label })}
            >
              {t("promote")}
            </Button>
            {canRollback && (
              <Button
                type="button"
                size="xs"
                variant="subtle"
                aria-label={t("rollBackActionLabel", { name: row.label })}
                onClick={() =>
                  setDialog({ mode: "rollback", label: row.label })
                }
              >
                {t("rollBack")}
              </Button>
            )}
          </Group>
        );
      },
    },
  ];

  return (
    <Stack gap="xl">
      <FormSection
        id="labels"
        title={t("title")}
        description={t("description")}
        actions={
          !readOnly ? (
            <Button
              type="button"
              variant="default"
              disabled={versionRows.length === 0}
              onClick={() => setDialog({ mode: "add" })}
            >
              {t("add")}
            </Button>
          ) : undefined
        }
      >
        {versions.error !== undefined ? (
          <Alert color="red" role="alert">
            <Stack gap="sm">
              <Text size="sm">{errorMessage(versions.error)}</Text>
              <Button
                type="button"
                variant="default"
                size="xs"
                w="fit-content"
                onClick={versions.reload}
              >
                {t("retry")}
              </Button>
            </Stack>
          </Alert>
        ) : (
          <DataTable
            caption={t("caption")}
            columns={columns}
            rows={entries}
            getRowKey={(row) => row.label}
            loading={
              versions.data === undefined && versions.error === undefined
            }
            minWidth={520}
            empty={
              <Text size="sm" c="dimmed">
                {t("empty")}
              </Text>
            }
          />
        )}
      </FormSection>
      {dialog?.mode === "add" && (
        <LabelMoveDialog
          key="add"
          itemID={itemID}
          mode="add"
          versions={versionRows}
          usage={usage}
          effect={effect}
          onClose={() => setDialog(undefined)}
          onMoved={handleMoved}
        />
      )}
      {dialog && dialog.mode !== "add" && (
        <LabelMoveDialog
          key={`${dialog.mode}:${dialog.label}`}
          itemID={itemID}
          mode={dialog.mode}
          label={dialog.label}
          currentVersion={labels[dialog.label]}
          versions={versionRows}
          usage={usage}
          effect={effect}
          onClose={() => setDialog(undefined)}
          onMoved={handleMoved}
        />
      )}
    </Stack>
  );
}
