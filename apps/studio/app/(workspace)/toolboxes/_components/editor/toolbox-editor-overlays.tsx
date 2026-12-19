"use client";

import { Alert, Button, Stack, Text } from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import { IconAlertTriangle } from "@tabler/icons-react";
import { useTranslations } from "next-intl";

import { ConfirmModal } from "@/app/_components/confirm-modal";

/** 409 conflict banner with the server versions and a reload action. */
export function ToolboxConflictAlert({
  conflict,
  onReload,
}: {
  conflict: Toolbox.Conflict;
  onReload: () => void;
}) {
  const tEditor = useTranslations("Toolboxes.editor");
  const publishedLabel =
    conflict.current.publishedVersion === null ||
    conflict.current.publishedVersion === undefined
      ? tEditor("meta.unpublished")
      : `v${conflict.current.publishedVersion}`;
  return (
    <Alert
      color="red"
      title={tEditor("conflict.title")}
      icon={<IconAlertTriangle size={18} aria-hidden />}
    >
      <Stack gap="sm">
        <Text size="sm">
          {tEditor("conflict.hint", {
            draft: conflict.current.draftVersion,
            published: publishedLabel,
          })}
        </Text>
        <Button size="xs" variant="default" w="fit-content" onClick={onReload}>
          {tEditor("conflict.reload")}
        </Button>
      </Stack>
    </Alert>
  );
}

/** Confirmation before replacing the local draft with the server's latest version. */
export function ReloadConfirmModal({
  opened,
  onClose,
  onConfirm,
}: {
  opened: boolean;
  onClose: () => void;
  onConfirm: () => boolean;
}) {
  const tEditor = useTranslations("Toolboxes.editor");
  return (
    <ConfirmModal
      opened={opened}
      onClose={onClose}
      onConfirm={onConfirm}
      title={tEditor("conflict.reloadTitle")}
      confirmLabel={tEditor("conflict.reloadConfirm")}
    >
      <Text size="sm">{tEditor("conflict.reloadBody")}</Text>
    </ConfirmModal>
  );
}

/** Delete confirmation that keeps the dialog open with the server refusal. */
export function DeleteConfirmModal({
  opened,
  onClose,
  onConfirm,
  pending,
  name,
  error,
}: {
  opened: boolean;
  onClose: () => void;
  onConfirm: () => Promise<boolean>;
  pending: boolean;
  name: string;
  error?: string;
}) {
  const tDelete = useTranslations("Toolboxes.delete");
  return (
    <ConfirmModal
      opened={opened}
      onClose={onClose}
      onConfirm={onConfirm}
      title={tDelete("title")}
      confirmLabel={tDelete("confirm")}
      pending={pending}
    >
      <Stack gap="sm">
        <Text size="sm">{tDelete("body", { name })}</Text>
        {error && (
          <Alert color="red" role="alert">
            <Text size="sm">{error}</Text>
          </Alert>
        )}
      </Stack>
    </ConfirmModal>
  );
}
