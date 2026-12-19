"use client";

import {
  Alert,
  Anchor,
  Button,
  Card,
  Center,
  Group,
  Loader,
  PasswordInput,
  Stack,
  Title,
} from "@mantine/core";
import { Auth } from "@xone/contracts/auth";
import { Client } from "@xone/contracts/client";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { client } from "./client";
import {
  captureLinkToken,
  validatePasswordSetup,
  type PasswordIssues,
} from "./lib";

type LinkKind = "invite" | "reset";
type Failure = "invalid" | "tooMany" | "failed" | null;

const titles: Record<LinkKind, string> = {
  invite: "acceptInviteTitle",
  reset: "resetTitle",
};

const submits: Record<LinkKind, string> = {
  invite: "acceptInviteSubmit",
  reset: "resetSubmit",
};

const successes: Record<LinkKind, string> = {
  invite: "acceptInviteSuccess",
  reset: "resetSuccess",
};

const invalids: Record<LinkKind, string> = {
  invite: "acceptInviteInvalid",
  reset: "resetInvalid",
};

export function PasswordLinkPage({
  kind,
  pathToken,
}: {
  kind: LinkKind;
  pathToken?: string | null;
}) {
  const t = useTranslations("Auth");
  const basePath =
    kind === "invite" ? Auth.ACCEPT_INVITE_PATH : Auth.RESET_PASSWORD_PATH;
  const captured = useRef<string | null | undefined>(undefined);
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [issues, setIssues] = useState<PasswordIssues>({});
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const found = captureLinkToken(
      captured,
      window.location,
      window.history,
      basePath,
      pathToken,
    );
    Promise.resolve().then(() => setToken(found));
  }, [basePath, pathToken]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = validatePasswordSetup({
      token: token ?? null,
      password,
      confirmPassword,
    });
    setIssues("issues" in found ? found.issues : {});
    if ("issues" in found) return;
    setPending(true);
    setFailure(null);
    try {
      if (kind === "invite") {
        await client.auth.acceptInvite(found.input);
      } else {
        await client.auth.acceptReset(found.input);
      }
      setDone(true);
    } catch (cause) {
      const status = cause instanceof Client.Error ? cause.status : 0;
      setFailure(
        status === 400 ? "invalid" : status === 429 ? "tooMany" : "failed",
      );
    } finally {
      setPending(false);
    }
  }

  function passwordError(code: PasswordIssues["password"]): string | undefined {
    if (code === "missing") return t("required");
    if (code === "tooShort") return t("passwordTooShort");
    if (code === "tooLong") return t("passwordTooLong");
    return undefined;
  }

  function confirmError(
    code: PasswordIssues["confirmPassword"],
  ): string | undefined {
    if (code === "missing") return t("required");
    if (code === "mismatch") return t("passwordMismatch");
    return undefined;
  }

  if (token === undefined) {
    return (
      <Center mih="100vh">
        <Loader aria-label={t("loading")} />
      </Center>
    );
  }

  if (done) {
    return (
      <Center mih="100vh" px="md">
        <Card withBorder padding="lg" w="100%" maw={380}>
          <Stack gap="md">
            <Title order={1} size="h3">
              {t(titles[kind])}
            </Title>
            <Alert color="green">{t(successes[kind])}</Alert>
            <Button component="a" href="/login">
              {t("backToLogin")}
            </Button>
          </Stack>
        </Card>
      </Center>
    );
  }

  const failureMessage =
    failure === "invalid"
      ? t(invalids[kind])
      : failure === "tooMany"
        ? t("tooManyAttempts")
        : failure === "failed"
          ? t("passwordFailed")
          : undefined;

  return (
    <Center mih="100vh" px="md">
      <Card withBorder padding="lg" w="100%" maw={380}>
        <form onSubmit={submit} noValidate>
          <Stack gap="md">
            <Title order={1} size="h3">
              {t(titles[kind])}
            </Title>
            {(failureMessage || issues.token) && (
              <Alert color="red">{failureMessage ?? t(invalids[kind])}</Alert>
            )}
            {!token ? (
              <Anchor href="/login" size="sm">
                {t("backToLogin")}
              </Anchor>
            ) : (
              <>
                <PasswordInput
                  label={t("newPassword")}
                  autoComplete="new-password"
                  value={password}
                  onChange={(event) => setPassword(event.currentTarget.value)}
                  error={passwordError(issues.password)}
                  required
                />
                <PasswordInput
                  label={t("confirmPassword")}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) =>
                    setConfirmPassword(event.currentTarget.value)
                  }
                  error={confirmError(issues.confirmPassword)}
                  required
                />
                <Button type="submit" loading={pending}>
                  {t(submits[kind])}
                </Button>
                <Group justify="center">
                  <Anchor href="/login" size="sm">
                    {t("backToLogin")}
                  </Anchor>
                </Group>
              </>
            )}
          </Stack>
        </form>
      </Card>
    </Center>
  );
}
