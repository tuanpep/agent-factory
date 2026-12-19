"use client";

import {
  Alert,
  Button,
  Center,
  Loader,
  PasswordInput,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { useTranslations } from "next-intl";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";

import { client } from "@/app/_lib/client";
import type { Issues } from "@/app/_lib/issues";
import { safeNext, validateLogin } from "@/app/_lib/auth";
import { SsoProviders } from "./sso-providers";

export function LoginPage() {
  const t = useTranslations("Auth");
  const tApp = useTranslations("App");
  const tCommon = useTranslations("Common");
  const router = useRouter();
  const searchParams = useSearchParams();
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [issues, setIssues] = useState<Issues>({});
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

  async function submit(event: FormEvent) {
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
        <Loader aria-label={tCommon("loading")} />
      </Center>
    );
  }

  return (
    <Center mih="100vh" px="md">
      <Stack w="100%" maw={360} gap="md">
        <form onSubmit={submit} noValidate>
          <Stack gap="md">
            <Stack gap={4}>
              <Text size="sm" c="dimmed">
                {tApp("name")}
              </Text>
              <Title order={1} size="h3">
                {t("title")}
              </Title>
              <Text size="sm" c="dimmed">
                {t("subtitle")}
              </Text>
            </Stack>
            {failed && <Alert color="red">{t("invalid")}</Alert>}
            <TextInput
              label={t("email")}
              type="email"
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.currentTarget.value)}
              error={issues.email}
              required
            />
            <PasswordInput
              label={t("password")}
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.currentTarget.value)}
              error={issues.password}
              required
            />
            <Button type="submit" loading={pending}>
              {t("submit")}
            </Button>
          </Stack>
        </form>
        <SsoProviders />
      </Stack>
    </Center>
  );
}
