"use client";

import {
  Alert,
  Anchor,
  Button,
  Card,
  Center,
  Stack,
  TextInput,
  Title,
} from "@mantine/core";
import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";

import { client } from "./client";
import { validateForgotPassword, type ForgotIssues } from "./lib";

export function ForgotPasswordPage() {
  const t = useTranslations("Auth");
  const [email, setEmail] = useState("");
  const [issues, setIssues] = useState<ForgotIssues>({});
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [failed, setFailed] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = validateForgotPassword({ email });
    setIssues("issues" in found ? found.issues : {});
    if ("issues" in found) return;
    setPending(true);
    setFailed(false);
    try {
      await client.auth.forgotPassword(found.input);
      setSent(true);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <Center mih="100vh" px="md">
      <Card withBorder padding="lg" w="100%" maw={380}>
        <Stack gap="md">
          <Title order={1} size="h3">
            {t("forgotTitle")}
          </Title>
          {sent ? (
            <>
              <Alert color="green">{t("forgotSent")}</Alert>
              <Anchor href="/login" size="sm">
                {t("backToLogin")}
              </Anchor>
            </>
          ) : (
            <form onSubmit={submit} noValidate>
              <Stack gap="md">
                {failed && <Alert color="red">{t("forgotFailed")}</Alert>}
                <TextInput
                  label={t("email")}
                  type="email"
                  autoComplete="username"
                  value={email}
                  onChange={(event) => setEmail(event.currentTarget.value)}
                  error={issues.email ? t("required") : undefined}
                  required
                />
                <Button type="submit" loading={pending}>
                  {t("forgotSubmit")}
                </Button>
                <Anchor href="/login" size="sm" ta="center">
                  {t("backToLogin")}
                </Anchor>
              </Stack>
            </form>
          )}
        </Stack>
      </Card>
    </Center>
  );
}
