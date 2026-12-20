"use client";

import { Modal } from "@mantine/core";
import { useTranslations } from "next-intl";

import { SecurityPanel } from "./security-panel";

/** Chat's account security dialog, opened from the workspace menu. */
export function SecurityDialog({
  opened,
  onClose,
}: {
  opened: boolean;
  onClose: () => void;
}) {
  const t = useTranslations("Auth.security");
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={t("title")}
      size="lg"
      centered
      closeButtonProps={{ "aria-label": t("close") }}
    >
      <SecurityPanel />
    </Modal>
  );
}
