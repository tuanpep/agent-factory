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
  onConfirm: () => void;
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
      <Modal opened={opened} onClose={close} title={t("delete")} centered>
        <Text size="sm">{t("confirmDelete", { name })}</Text>
        <Group justify="flex-end" mt="md">
          <Button variant="default" onClick={close}>
            {t("cancel")}
          </Button>
          <Button
            color="red"
            loading={pending}
            onClick={() => {
              close();
              onConfirm();
            }}
          >
            {t("delete")}
          </Button>
        </Group>
      </Modal>
    </>
  );
}
