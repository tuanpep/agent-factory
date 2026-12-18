"use client";

import { Alert, Stack, Text } from "@mantine/core";
import type { Provider } from "@xone/contracts/provider";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { ConfirmModal } from "@/app/_components/confirm-modal";
import { client } from "@/app/_lib/client";
import { mapError } from "@/app/_lib/errors";
import { useAction } from "@/app/_lib/use-request";

export function DeleteProviderModal({
  provider,
  onDeleted,
  onClose,
}: {
  provider: Provider.Info;
  onDeleted: (provider: Provider.Info) => void;
  onClose: () => void;
}) {
  const t = useTranslations("Providers");
  const [error, setError] = useState<string>();
  const { pending, runDetailed } = useAction();

  async function confirm() {
    setError(undefined);
    const result = await runDetailed(() => client.provider.remove(provider.id));
    if ("failure" in result) {
      setError(mapError(result.failure).message);
      return false;
    }
    onDeleted(provider);
    return undefined;
  }

  return (
    <ConfirmModal
      opened
      onClose={onClose}
      onConfirm={confirm}
      title={t("delete.title")}
      confirmLabel={t("delete.confirm")}
      pending={pending}
    >
      <Stack gap="sm">
        <Text size="sm">{t("delete.message", { name: provider.name })}</Text>
        {error && (
          <Alert color="red" title={t("delete.failed")} role="alert">
            {error}
          </Alert>
        )}
      </Stack>
    </ConfirmModal>
  );
}
