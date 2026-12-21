"use client";

import { Alert, Button, Group, Modal, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";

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
  const [failed, setFailed] = useState(false);
  const blocked = Boolean(pending) || busy;
  const opener = useRef<HTMLElement | null>(null);

  // Some callers unmount the dialog on close, before Mantine can restore focus.
  useEffect(() => {
    if (opened && document.activeElement instanceof HTMLElement) {
      opener.current = document.activeElement;
    }
  }, [opened]);

  function dismiss() {
    setFailed(false);
    onClose();
    opener.current?.focus({ preventScroll: true });
  }

  async function confirm() {
    if (blocked) return;
    setBusy(true);
    setFailed(false);
    try {
      if ((await onConfirm()) !== false) dismiss();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      opened={opened}
      onClose={() => {
        if (!blocked) dismiss();
      }}
      title={title}
      centered
      returnFocus={false}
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
      {failed && (
        <Alert color="red" role="alert" mt="sm">
          {tComponents("confirmFailed")}
        </Alert>
      )}
      <Group justify="flex-end" mt="md" gap="sm">
        <Button
          type="button"
          variant="default"
          onClick={dismiss}
          disabled={blocked}
          data-autofocus={blocked ? undefined : true}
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
