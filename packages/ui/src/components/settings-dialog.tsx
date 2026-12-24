"use client";

import { Modal } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { useTranslations } from "next-intl";

import {
  SettingsPanel,
  type AccountSettingsSource,
  type LinkResult,
} from "./settings-panel";

/** The settings dialog shared by both sites. */
export function SettingsDialog({
  opened,
  onClose,
  account,
  linkResult,
}: {
  opened: boolean;
  onClose: () => void;
  account?: AccountSettingsSource;
  linkResult?: LinkResult;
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
      <SettingsPanel account={account} linkResult={linkResult} />
    </Modal>
  );
}
