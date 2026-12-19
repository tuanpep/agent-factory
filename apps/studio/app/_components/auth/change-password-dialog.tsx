"use client";

import {
  Alert,
  Button,
  Group,
  Modal,
  PasswordInput,
  Stack,
  Text,
} from "@mantine/core";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";

import {
  FieldIssueSummary,
  fieldAnchorId,
  focusFirstInvalid,
} from "@/app/_components/field-issue-summary";
import { PASSWORD_CHANGED_PATH, validatePasswordChange } from "@/app/_lib/auth";
import { client } from "@/app/_lib/client";
import { mapError } from "@/app/_lib/errors";
import type { Issues } from "@/app/_lib/issues";
import { clearClientCache, useAction } from "@/app/_lib/use-request";

/** Changes the signed-in user's password, then signs out everywhere and returns to login. */
export function ChangePasswordDialog({
  opened,
  onClose,
}: {
  opened: boolean;
  onClose: () => void;
}) {
  const t = useTranslations("Auth");
  const tCommon = useTranslations("Common");
  const tComponents = useTranslations("Components");
  const router = useRouter();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [issues, setIssues] = useState<Issues>({});
  const [error, setError] = useState<string>();
  const formRef = useRef<HTMLFormElement>(null);
  const { pending, runDetailed } = useAction();

  function reset() {
    setCurrentPassword("");
    setNewPassword("");
    setIssues({});
    setError(undefined);
  }

  function close() {
    if (pending) return;
    reset();
    onClose();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(undefined);
    const found = validatePasswordChange({ currentPassword, newPassword });
    setIssues("issues" in found ? found.issues : {});
    if ("issues" in found) {
      if (formRef.current) {
        focusFirstInvalid(found.issues, formRef.current);
      }
      return;
    }
    const result = await runDetailed(() => client.auth.password(found.input));
    if ("failure" in result) {
      const mapped = mapError(result.failure);
      setIssues(mapped.issues);
      setError(mapped.message);
      if (formRef.current && Object.keys(mapped.issues).length > 0) {
        focusFirstInvalid(mapped.issues, formRef.current);
      }
      return;
    }
    reset();
    clearClientCache();
    onClose();
    router.replace(PASSWORD_CHANGED_PATH);
  }

  return (
    <Modal
      opened={opened}
      onClose={close}
      title={t("changePassword.title")}
      centered
      closeOnClickOutside={!pending}
      closeOnEscape={!pending}
      withCloseButton={!pending}
      closeButtonProps={{ "aria-label": tComponents("close") }}
    >
      <form ref={formRef} onSubmit={submit} noValidate>
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            {t("changePassword.hint")}
          </Text>
          {error && (
            <Alert color="red" title={t("changePassword.failed")} role="alert">
              {error}
            </Alert>
          )}
          <FieldIssueSummary issues={issues} id="change-password-issues" />
          <PasswordInput
            id={fieldAnchorId("currentPassword")}
            label={t("changePassword.currentPassword")}
            autoComplete="current-password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.currentTarget.value)}
            error={issues.currentPassword}
            disabled={pending}
            required
          />
          <PasswordInput
            id={fieldAnchorId("newPassword")}
            label={t("changePassword.newPassword")}
            description={t("changePassword.newPasswordHint")}
            autoComplete="new-password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.currentTarget.value)}
            error={issues.newPassword}
            disabled={pending}
            required
          />
          <Group justify="flex-end" gap="sm">
            <Button
              type="button"
              variant="default"
              onClick={close}
              disabled={pending}
            >
              {tCommon("cancel")}
            </Button>
            <Button type="submit" loading={pending}>
              {t("changePassword.submit")}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
