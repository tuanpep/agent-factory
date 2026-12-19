"use client";

import { Modal } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { useTranslations } from "next-intl";

import { SettingsPanel, type AccountSettingsSource } from "./settings-panel";

/** The settings dialog shared by both sites. */
export function SettingsDialog({
  opened,
  onClose,
  account,
}: {
  opened: boolean;
  onClose: () => void;
  account?: AccountSettingsSource;
}) {
  const t = useTranslations("Shell");
  const narrow = useMediaQuery("(max-width: 36em)");

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={t("settings")}
      size="64rem"
      centered
      fullScreen={narrow === true}
      closeButtonProps={{ "aria-label": t("closeSettings") }}
    >
      <SettingsPanel account={account} />
    </Modal>
  );
}
