"use client";

import {
  Alert,
  Button,
  Group,
  Modal,
  PasswordInput,
  Stack,
  TextInput,
} from "@mantine/core";
import { useTranslations } from "next-intl";
import { useEffect, useState, type FormEvent } from "react";

import { client, onReauthRequired } from "@/app/_lib/client";
import { validateReauth } from "@/app/_lib/auth";
import { errorMessage } from "@/app/_lib/errors";
import type { Issues } from "@/app/_lib/issues";

/** Step-up confirmation opened when an API call answers `reauth_required`. */
export function ReauthDialog() {
  const t = useTranslations("Auth.reauth");
  const [opened, setOpened] = useState(false);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [issues, setIssues] = useState<Issues>({});
  const [failed, setFailed] = useState<string>();
  const [pending, setPending] = useState(false);

  useEffect(
    () =>
      onReauthRequired(() => {
        setOpened(true);
        setPassword("");
        setCode("");
        setIssues({});
        setFailed(undefined);
      }),
    [],
  );

  function close() {
    setOpened(false);
    setPassword("");
    setCode("");
    setIssues({});
    setFailed(undefined);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = validateReauth({ password, code });
    setIssues("issues" in found ? found.issues : {});
    if ("issues" in found) return;
    setPending(true);
    setFailed(undefined);
    try {
      await client.auth.reauth(found.input);
      close();
    } catch (cause) {
      setFailed(errorMessage(cause) || t("invalid"));
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      opened={opened}
      onClose={close}
      title={t("title")}
      // The control that hit the refusal is usually disabled by then, which leaves the keyboard nowhere to return to.
      onExitTransitionEnd={() =>
        setTimeout(() => {
          if (document.activeElement === document.body) {
            document
              .getElementById("main-content")
              ?.focus({ preventScroll: true });
          }
        })
      }
      centered
      closeButtonProps={{ "aria-label": t("close") }}
    >
      <form onSubmit={submit} noValidate>
        <Stack gap="md">
          {failed && (
            <Alert color="red" role="alert">
              {failed}
            </Alert>
          )}
          <PasswordInput
            label={t("password")}
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.currentTarget.value)}
            error={issues.password ? t("required") : undefined}
            required
          />
          <TextInput
            label={t("code")}
            description={t("codeHint")}
            autoComplete="one-time-code"
            value={code}
            onChange={(event) => setCode(event.currentTarget.value)}
            error={issues.code ? t("required") : undefined}
          />
          <Group justify="flex-end" gap="sm">
            <Button variant="default" onClick={close} disabled={pending}>
              {t("cancel")}
            </Button>
            <Button type="submit" loading={pending}>
              {t("submit")}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
