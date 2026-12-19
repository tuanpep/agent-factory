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
import { useEffect, useRef, useState, type FormEvent } from "react";

import {
  FieldIssueSummary,
  fieldAnchorId,
  focusFirstInvalid,
} from "@/app/_components/field-issue-summary";
import { client } from "@/app/_lib/client";
import type { Issues } from "@/app/_lib/issues";
import {
  PASSWORD_CHANGED_PARAM,
  safeNext,
  validateLogin,
} from "@/app/_lib/auth";

export function LoginPage() {
  const t = useTranslations("Auth");
  const tApp = useTranslations("App");
  const tCommon = useTranslations("Common");
  const router = useRouter();
  const searchParams = useSearchParams();
  const passwordChanged = searchParams.get(PASSWORD_CHANGED_PARAM) === "1";
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [issues, setIssues] = useState<Issues>({});
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (failed) document.getElementById("login-failed")?.focus();
  }, [failed]);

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
    if ("issues" in found) {
      if (formRef.current) {
        focusFirstInvalid(found.issues, formRef.current);
      }
      return;
    }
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
      <form
        ref={formRef}
        onSubmit={submit}
        noValidate
        style={{ width: "100%", maxWidth: 360 }}
      >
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
          {passwordChanged && (
            <Alert color="green" role="status">
              {t("passwordChanged")}
            </Alert>
          )}
          {failed && (
            <Alert id="login-failed" color="red" role="alert" tabIndex={-1}>
              {t("invalid")}
            </Alert>
          )}
          <FieldIssueSummary issues={issues} id="login-issues" />
          <TextInput
            id={fieldAnchorId("email")}
            label={t("email")}
            type="email"
            autoComplete="username"
            value={email}
            onChange={(event) => setEmail(event.currentTarget.value)}
            error={issues.email}
            required
          />
          <PasswordInput
            id={fieldAnchorId("password")}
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
    </Center>
  );
}
