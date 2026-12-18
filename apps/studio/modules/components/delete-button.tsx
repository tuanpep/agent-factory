"use client";

import { Button, Text } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { useTranslations } from "next-intl";

import { ConfirmModal } from "./confirm-modal";

export function DeleteButton({
  name,
  onConfirm,
  disabled,
  pending,
}: {
  name: string;
  /** Resolves true when the delete succeeded so the modal can close. */
  onConfirm: () => void | boolean | Promise<void | boolean>;
  disabled?: boolean;
  pending?: boolean;
}) {
  const t = useTranslations("Common");
  const [opened, { open, close }] = useDisclosure(false);

  return (
    <>
      <Button variant="subtle" color="red" onClick={open} disabled={disabled}>
        {t("delete")}
      </Button>
      <ConfirmModal
        opened={opened}
        onClose={close}
        onConfirm={onConfirm}
        title={t("delete")}
        confirmLabel={t("delete")}
        pending={pending}
      >
        <Text size="sm">{t("confirmDelete", { name })}</Text>
      </ConfirmModal>
    </>
  );
}
