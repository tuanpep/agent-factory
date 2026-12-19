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
  TextInput,
  Title,
} from "@mantine/core";
import { useTranslations } from "next-intl";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";

import { client } from "./client";
import { safeNext, validateLogin, type LoginIssues } from "./lib";

export function LoginPage() {
  const t = useTranslations("Auth");
  const router = useRouter();
  const searchParams = useSearchParams();
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [issues, setIssues] = useState<LoginIssues>({});
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    client.auth.me().then(
      () => {
        if (live) router.replace(safeNext(searchParams.get("next")));
      },
      () => {
        if (live) setChecking(false);
      },
    );
    return () => {
      live = false;
    };
  }, [router, searchParams]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = validateLogin({ email, password });
    setIssues("issues" in found ? found.issues : {});
    if ("issues" in found) return;
    setPending(true);
    setFailed(false);
    try {
      await client.auth.login(found.input);
      router.replace(safeNext(searchParams.get("next")));
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  if (checking) {
    return (
      <Center mih="100vh">
        <Loader aria-label={t("loading")} />
      </Center>
    );
  }

  return (
    <Center mih="100vh" px="md">
      <Card withBorder padding="lg" w="100%" maw={380}>
        <form onSubmit={submit} noValidate>
          <Stack gap="md">
            <Title order={1} size="h3">
              {t("title")}
            </Title>
            {failed && <Alert color="red">{t("invalid")}</Alert>}
            <TextInput
              label={t("email")}
              type="email"
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.currentTarget.value)}
              error={issues.email ? t("required") : undefined}
              required
            />
            <PasswordInput
              label={t("password")}
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.currentTarget.value)}
              error={issues.password ? t("required") : undefined}
              required
            />
            <Group justify="flex-end">
              <Anchor href="/forgot-password" size="xs">
                {t("forgotLink")}
              </Anchor>
            </Group>
            <Button type="submit" loading={pending}>
              {t("submit")}
            </Button>
          </Stack>
        </form>
      </Card>
    </Center>
  );
}
