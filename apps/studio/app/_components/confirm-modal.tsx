"use client";

import { Button, Group, Modal, Text } from "@mantine/core";
import { BaseProviders } from "@xone/ui/components/providers";
import {
  NextIntlClientProvider,
  useTranslations,
  type AbstractIntlMessages,
} from "next-intl";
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
  const [trigger] = useState<HTMLElement | null>(() => {
    if (typeof document === "undefined" || !opened) return null;
    const active = document.activeElement;
    return active instanceof HTMLElement &&
      active !== document.body &&
      !active.closest('[role="dialog"]')
      ? active
      : null;
  });
  function restoreFocus() {
    const target = trigger;
    if (target?.isConnected && !target.closest('[role="dialog"]')) {
      target.focus({ preventScroll: true });
    }
  }

  function close() {
    if (!blocked) {
      onClose();
      restoreFocus();
    }
  }

  async function confirm() {
    if (blocked) return;
    setBusy(true);
    const result = await Promise.resolve(onConfirm()).catch(() => false);
    setBusy(false);
    if (result !== false) close();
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

/** Standalone host used when a confirm dialog opens outside an existing tree. */
export function ConfirmModalRoot({
  locale,
  messages,
  ...props
}: {
  locale: string;
  messages: AbstractIntlMessages;
  opened: boolean;
  onClose: () => void;
  onConfirm: () => void | boolean | Promise<void | boolean>;
  title: ReactNode;
  children?: ReactNode;
}) {
  return (
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <BaseProviders>
        <ConfirmModal {...props} />
      </BaseProviders>
    </NextIntlClientProvider>
  );
}
