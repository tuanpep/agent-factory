"use client";

import { Alert, PasswordInput, Stack, Text } from "@mantine/core";
import type { Auth } from "@xone/contracts/auth";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { ConfirmModal } from "@/app/_components/confirm-modal";
import { mapError } from "@/app/_lib/errors";
import type { Issues } from "@/app/_lib/issues";
import { useAction } from "@/app/_lib/use-request";
import { resetUserPassword } from "../_lib/queries";
import { validateResetPassword } from "../_lib/user-forms";

export function ResetPasswordModal({
  user,
  onStart,
  onReset,
  onClose,
}: {
  user: Auth.User;
  onStart: () => void;
  onReset: (name: string) => void;
  onClose: () => void;
}) {
  const t = useTranslations("Users");
  const [password, setPassword] = useState("");
  const [issues, setIssues] = useState<Issues>({});
  const [error, setError] = useState<string>();
  const { pending, runDetailed } = useAction();

  function close() {
    setPassword("");
    setIssues({});
    setError(undefined);
    onClose();
  }

  async function confirm() {
    onStart();
    setError(undefined);
    const found = validateResetPassword({ password });
    if ("issues" in found) {
      setIssues(found.issues);
      return false;
    }
    setIssues({});
    const result = await runDetailed(() =>
      resetUserPassword(user.id, found.input),
    );
    if ("failure" in result) {
      const mapped = mapError(result.failure);
      setIssues(mapped.issues);
      setError(mapped.message);
      return false;
    }
    setPassword("");
    onReset(user.name);
    return undefined;
  }

  return (
    <ConfirmModal
      opened
      onClose={close}
      onConfirm={confirm}
      title={t("reset.title", { name: user.name })}
      confirmLabel={t("reset.confirm")}
      pending={pending}
    >
      <Stack gap="sm">
        <Text size="sm">{t("reset.message", { name: user.name })}</Text>
        <PasswordInput
          label={t("fields.password")}
          description={t("passwordHint")}
          autoComplete="new-password"
          value={password}
          onChange={(event) => setPassword(event.currentTarget.value)}
          error={issues.password}
          disabled={pending}
          required
        />
        {error && (
          <Alert color="red" title={t("reset.failed")} role="alert">
            {error}
          </Alert>
        )}
      </Stack>
    </ConfirmModal>
  );
}
