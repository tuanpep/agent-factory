"use client";

import { ActionIcon, Button, Group, Modal, Stack, Text } from "@mantine/core";
import { Registry } from "@xone/contracts/registry";
import { IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { ConfirmModal } from "@/app/_components/confirm-modal";
import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { errorMessage } from "@/app/_lib/errors";
import { useResource } from "@/app/_lib/use-request";
import {
  diffValueText,
  fetchPartDiff,
  fetchPartVersions,
  isPinned,
  labelRef,
  partID,
  partRefStatus,
  resolvedVersion,
  versionRef,
  type PartKind,
  type PartRefOf,
} from "../_lib/part-refs";

function DiffSide({ value }: { value: unknown }) {
  const t = useTranslations("Agents.partRef.update");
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

function UpdatePinModal({
  itemID,
  itemName,
  from,
  to,
  onClose,
  onConfirm,
}: {
  itemID: string;
  itemName: string;
  from: number;
  to: number;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const tComponents = useTranslations("Components");
  const t = useTranslations("Agents.partRef.update");
  const tCommon = useTranslations("Common");
  const loadVersions = useCallback(() => fetchPartVersions(itemID), [itemID]);
  const versions = useResource(`registry:${itemID}:versions`, loadVersions);
  const loadDiff = useCallback(
    () => fetchPartDiff(itemID, from, to),
    [itemID, from, to],
  );
  const diff = useResource(`registry:${itemID}:diff:${from}:${to}`, loadDiff);

  const loading =
    (versions.data === undefined && versions.error === undefined) ||
    (diff.data === undefined && diff.error === undefined);
  const error =
    versions.error !== undefined
      ? errorMessage(versions.error)
      : diff.error !== undefined
        ? errorMessage(diff.error)
        : undefined;
  const changes = diff.data?.fields ?? [];
  const files = diff.data?.files ?? [];
  const hasChanges = changes.length > 0 || files.length > 0;
  const changelog = (versions.data ?? [])
    .filter((entry) => entry.version > from && entry.version <= to)
    .toSorted((a, b) => a.version - b.version);

  const columns: DataTableColumn<Registry.FieldChange>[] = [
    {
      key: "path",
      header: t("path"),
      render: (change) => (
        <Text size="xs" ff="monospace">
          {change.path}
        </Text>
      ),
    },
    {
      key: "before",
      header: t("before", { version: from }),
      render: (change) => <DiffSide value={change.before} />,
    },
    {
      key: "after",
      header: t("after", { version: to }),
      render: (change) => <DiffSide value={change.after} />,
    },
  ];

  const fileColumns: DataTableColumn<Registry.FileChange>[] = [
    {
      key: "name",
      header: t("fileName"),
      render: (change) => (
        <Text size="xs" ff="monospace">
          {change.name}
        </Text>
      ),
    },
    {
      key: "before",
      header: t("before", { version: from }),
      render: (change) => (
        <Text size="xs" ff="monospace" style={{ wordBreak: "break-all" }}>
          {change.before ?? t("missing")}
        </Text>
      ),
    },
    {
      key: "after",
      header: t("after", { version: to }),
      render: (change) => (
        <Text size="xs" ff="monospace" style={{ wordBreak: "break-all" }}>
          {change.after ?? t("missing")}
        </Text>
      ),
    },
  ];

  if (error) {
    return (
      <Modal
        closeButtonProps={{ "aria-label": tComponents("close") }}
        opened
        onClose={onClose}
        title={t("title", { name: itemName })}
        centered
      >
        <Stack gap="md">
          <Text size="sm" c="red" role="alert">
            {error}
          </Text>
          <Group justify="flex-end" gap="sm">
            <Button type="button" variant="default" onClick={onClose}>
              {tCommon("cancel")}
            </Button>
            <Button
              type="button"
              onClick={() => {
                versions.reload();
                diff.reload();
              }}
            >
              {tCommon("retry")}
            </Button>
          </Group>
        </Stack>
      </Modal>
    );
  }

  return (
    <ConfirmModal
      opened
      onClose={onClose}
      onConfirm={() => {
        onConfirm();
      }}
      title={t("title", { name: itemName })}
      confirmLabel={t("confirm")}
      color="brand"
      pending={loading}
    >
      <Stack gap="md">
        <Text size="sm">{t("hint", { baseline: from, target: to })}</Text>
        {loading ? (
          <Text size="sm" c="dimmed">
            {t("loading")}
          </Text>
        ) : (
          <>
            <Stack gap="xs">
              <Text size="sm" fw={600}>
                {t("changelogTitle")}
              </Text>
              {changelog.length === 0 ? (
                <Text size="sm" c="dimmed">
                  {t("changelogEmpty")}
                </Text>
              ) : (
                <Stack gap={4}>
                  {changelog.map((entry) => (
                    <Text key={entry.version} size="sm">
                      {entry.changelog
                        ? t("changelogEntry", {
                            version: entry.version,
                            value: entry.changelog,
                          })
                        : t("changelogNoEntry", { version: entry.version })}
                    </Text>
                  ))}
                </Stack>
              )}
            </Stack>
            <Stack gap="xs">
              <Text size="sm" fw={600}>
                {t("diffTitle")}
              </Text>
              {!hasChanges ? (
                <Text size="sm" c="dimmed">
                  {t("noChanges")}
                </Text>
              ) : (
                <Stack gap="xs">
                  {changes.length > 0 && (
                    <DataTable
                      caption={t("diffCaption", { name: itemName })}
                      columns={columns}
                      rows={changes}
                      getRowKey={(row) => row.path}
                      minWidth={420}
                    />
                  )}
                  {files.length > 0 && (
                    <Stack gap="xs">
                      <Text size="sm" fw={500}>
                        {t("filesTitle")}
                      </Text>
                      <DataTable
                        caption={t("filesCaption", { name: itemName })}
                        columns={fileColumns}
                        rows={files}
                        getRowKey={(row) => row.name}
                        minWidth={420}
                      />
                    </Stack>
                  )}
                </Stack>
              )}
            </Stack>
          </>
        )}
      </Stack>
    </ConfirmModal>
  );
}

/** One prompt, skill or policy reference: resolution status, label/pin switch, update-pin and removal. */
export function PartRefRow<K extends PartKind>({
  kind,
  partRef,
  item,
  name,
  disabled,
  removeLabel,
  onChange,
  onRemove,
}: {
  kind: K;
  partRef: PartRefOf<K>;
  item?: Registry.Item;
  name: string;
  disabled?: boolean;
  removeLabel: string;
  onChange: (next: PartRefOf<K>) => void;
  onRemove: () => void;
}) {
  const t = useTranslations("Agents");
  const [updateOpen, setUpdateOpen] = useState(false);
  const id = partID(partRef);
  const status = partRefStatus(partRef, item);
  const resolved = resolvedVersion(partRef, item);
  const pinned = isPinned(partRef);
  const statusLabel =
    status.mode === "pin"
      ? status.available === undefined
        ? t("partRef.pinned", { version: status.version })
        : t("partRef.pinnedAvailable", {
            version: status.version,
            target: status.available,
          })
      : !status.known
        ? t("partRef.followsOnly", { name: status.label })
        : status.resolved === null
          ? t("partRef.followsUnresolved", { name: status.label })
          : t("partRef.follows", {
              name: status.label,
              version: status.resolved,
            });

  return (
    <Stack gap={2}>
      <Group
        justify="space-between"
        gap="xs"
        wrap="wrap"
        align="center"
        style={{ flex: 1, minWidth: 0 }}
      >
        <Stack gap={0} style={{ minWidth: 0 }}>
          <Text size="sm">{name}</Text>
          <Text size="xs" c="dimmed">
            {statusLabel}
          </Text>
        </Stack>
        <Group gap={4} wrap="nowrap">
          {status.mode === "pin" && status.available !== undefined && (
            <Button
              type="button"
              size="xs"
              variant="light"
              disabled={disabled}
              aria-label={t("partRef.updatePinAria", { name })}
              onClick={() => setUpdateOpen(true)}
            >
              {t("partRef.updatePin")}
            </Button>
          )}
          {pinned ? (
            <Button
              type="button"
              size="xs"
              variant="subtle"
              disabled={disabled}
              aria-label={t("partRef.followProductionAria", { name })}
              onClick={() =>
                onChange(labelRef(kind, id, Registry.DEFAULT_LABEL))
              }
            >
              {t("partRef.followProduction")}
            </Button>
          ) : (
            <Button
              type="button"
              size="xs"
              variant="subtle"
              disabled={disabled || resolved === null}
              aria-label={t("partRef.pinToAria", {
                name,
                version: resolved ?? "",
              })}
              onClick={() => {
                if (resolved !== null) onChange(versionRef(kind, id, resolved));
              }}
            >
              {resolved === null
                ? t("partRef.pinUnavailable")
                : t("partRef.pinTo", { version: resolved })}
            </Button>
          )}
          <ActionIcon
            variant="subtle"
            color="red"
            size="lg"
            aria-label={removeLabel}
            onClick={onRemove}
            disabled={disabled}
          >
            <IconTrash size={16} aria-hidden />
          </ActionIcon>
        </Group>
      </Group>
      {updateOpen &&
        status.mode === "pin" &&
        status.available !== undefined && (
          <UpdatePinModal
            itemID={id}
            itemName={name}
            from={status.version}
            to={status.available}
            onClose={() => setUpdateOpen(false)}
            onConfirm={() => {
              onChange(versionRef(kind, id, status.available!));
              setUpdateOpen(false);
            }}
          />
        )}
    </Stack>
  );
}
