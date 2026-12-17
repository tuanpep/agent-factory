"use client";

import { Button, Group, Modal, Text } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { useTranslations } from "next-intl";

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

  async function confirm() {
    const result = await onConfirm();
    if (result === false) return;
    close();
  }

  return (
    <>
      <Button variant="subtle" color="red" onClick={open} disabled={disabled}>
        {t("delete")}
      </Button>
      <Modal
        opened={opened}
        onClose={close}
        title={t("delete")}
        centered
        closeOnClickOutside={!pending}
        closeOnEscape={!pending}
      >
        <Text size="sm">{t("confirmDelete", { name })}</Text>
        <Group justify="flex-end" mt="md">
          <Button variant="default" onClick={close} disabled={pending}>
            {t("cancel")}
          </Button>
          <Button color="red" loading={pending} onClick={() => void confirm()}>
            {t("delete")}
          </Button>
        </Group>
      </Modal>
    </>
  );
}
