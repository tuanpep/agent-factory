"use client";

import { Button, Group, Modal, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";

/** Accessible confirmation dialog: blocks closing while pending and reports failures by staying open. */
export function ConfirmModal({
  opened,
  onClose,
  onConfirm,
  title,
  children,
  confirmLabel,
  cancelLabel,
  color = "red",
  pending,
}: {
  opened: boolean;
  onClose: () => void;
  /** Resolves false to keep the dialog open. */
  onConfirm: () => void | boolean | Promise<void | boolean>;
  title: ReactNode;
  children?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  color?: string;
  pending?: boolean;
}) {
  const t = useTranslations("Common");
  const tComponents = useTranslations("Components");
  const [busy, setBusy] = useState(false);
  const blocked = Boolean(pending) || busy;

  function close() {
    if (!blocked) onClose();
  }

  async function confirm() {
    if (blocked) return;
    setBusy(true);
    const result = await Promise.resolve(onConfirm()).catch(() => false);
    setBusy(false);
    if (result !== false) onClose();
  }

  return (
    <Modal
      opened={opened}
      onClose={close}
      title={title}
      centered
      closeOnClickOutside={!blocked}
      closeOnEscape={!blocked}
      withCloseButton={!blocked}
      closeButtonProps={{ "aria-label": tComponents("close") }}
    >
      {typeof children === "string" ? (
        <Text size="sm">{children}</Text>
      ) : (
        children
      )}
      <Group justify="flex-end" mt="md" gap="sm">
        <Button
          type="button"
          variant="default"
          onClick={close}
          disabled={blocked}
        >
          {cancelLabel ?? t("cancel")}
        </Button>
        <Button
          type="button"
          color={color}
          loading={blocked}
          onClick={() => void confirm()}
        >
          {confirmLabel ?? t("confirm")}
        </Button>
      </Group>
    </Modal>
  );
}
