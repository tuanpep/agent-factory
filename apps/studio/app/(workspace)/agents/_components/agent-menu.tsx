"use client";

import { Alert, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { ConfirmModal } from "@/app/_components/confirm-modal";
import { errorMessage } from "@/app/_lib/errors";
import { useAction } from "@/app/_lib/use-request";
import { manifestApi } from "../_lib/manifest-api";
import { downloadManifest } from "../_lib/manifest";

/** Export and delete from the agent's menu, with the notice and dialog they need. */
export function useAgentMenu({
  agentID,
  name,
  readOnly,
  pending,
  onDelete,
}: {
  agentID?: string;
  name?: string;
  readOnly: boolean;
  pending: boolean;
  onDelete: () => Promise<boolean>;
}) {
  const t = useTranslations("Agents");
  const tCommon = useTranslations("Common");
  const [exportError, setExportError] = useState<string>();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const exportAction = useAction();

  async function exportManifest() {
    if (!agentID || !name || exportAction.pending) return;
    setExportError(undefined);
    const result = await exportAction.runDetailed(() =>
      manifestApi.export(agentID, undefined, `${name}.yaml`),
    );
    if ("failure" in result) {
      setExportError(errorMessage(result.failure));
      return;
    }
    downloadManifest(result.value.blob, result.value.filename);
  }

  return {
    menu: {
      export: {
        label: t("manifest.export"),
        onClick: () => void exportManifest(),
        disabled: exportAction.pending || pending,
      },
      ...(readOnly
        ? {}
        : {
            delete: {
              label: tCommon("delete"),
              onClick: () => setDeleteOpen(true),
              disabled: pending,
            },
          }),
    },
    notice: exportError && (
      <Alert color="red" title={t("manifest.exportFailed")} role="alert">
        <Text size="sm">{exportError}</Text>
      </Alert>
    ),
    dialog: (
      <ConfirmModal
        opened={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={onDelete}
        title={tCommon("delete")}
        confirmLabel={tCommon("delete")}
        pending={pending}
      >
        <Text size="sm">{tCommon("confirmDelete", { name: name ?? "" })}</Text>
      </ConfirmModal>
    ),
  };
}
