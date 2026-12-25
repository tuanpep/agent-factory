"use client";

import {
  Alert,
  Anchor,
  Button,
  Group,
  Loader,
  PasswordInput,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { IconKey } from "@tabler/icons-react";
import { AuthPage } from "@xone/ui/components/auth-page";
import { useTranslations } from "next-intl";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";

import { SsoProviders } from "@/app/login/_components/sso-providers";

import { client } from "./client";
import {
  errorMessage,
  mfaChallengeOf,
  safeNext,
  validateLogin,
  validateLoginEmail,
  validateMfaVerify,
  type LoginIssues,
} from "./lib";
import * as WebAuthn from "./webauthn";

type Pending = "credentials" | "mfa" | "passkey" | null;
type Step = "email" | "password";

export function LoginPage() {
  const t = useTranslations("Auth");
  const app = useTranslations("App");
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = safeNext(searchParams.get("next"));
  const challengeParam = mfaChallengeOf(searchParams.get("mfaChallenge"));
  const [checking, setChecking] = useState(true);
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [issues, setIssues] = useState<LoginIssues>({});
  const [pending, setPending] = useState<Pending>(null);
  const [failure, setFailure] = useState<string>();
  const [challenge, setChallenge] = useState<string | null>(
    () => challengeParam ?? null,
  );
  const [code, setCode] = useState("");
  const [codeIssue, setCodeIssue] = useState(false);

  useEffect(() => {
    let live = true;
    client.auth.me().then(
      () => {
        if (live) router.replace(next);
      },
      () => {
        if (live) setChecking(false);
      },
    );
    return () => {
      live = false;
    };
  }, [next, router]);

  const passkeyFailure = (cause: unknown) =>
    cause instanceof WebAuthn.Unsupported
      ? t("passkey.unsupported")
      : WebAuthn.isCancelled(cause)
        ? t("passkey.cancelled")
        : errorMessage(cause) || t("passkey.failed");

  function finish() {
    router.replace(next);
  }

  function continueWithEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = validateLoginEmail(email);
    setIssues("issues" in found ? found.issues : {});
    if ("issues" in found) return;
    setEmail(found.email);
    setPassword("");
    setFailure(undefined);
    setStep("password");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = validateLogin({ email, password });
    setIssues("issues" in found ? found.issues : {});
    if ("issues" in found) return;
    setPending("credentials");
    setFailure(undefined);
    try {
      const result = await client.auth.login(found.input);
      if ("mfaRequired" in result) {
        setChallenge(result.challenge);
        setCode("");
        setCodeIssue(false);
        return;
      }
      finish();
    } catch {
      setFailure(t("invalid"));
    } finally {
      setPending(null);
    }
  }

  async function verifyMfa(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!challenge) return;
    const found = validateMfaVerify(challenge, code);
    setCodeIssue("issues" in found);
    if ("issues" in found) return;
    setPending("mfa");
    setFailure(undefined);
    try {
      await client.auth.mfaVerify(found.input);
      finish();
    } catch {
      setFailure(t("mfa.invalid"));
    } finally {
      setPending(null);
    }
  }

  async function passkeyMfa() {
    if (!challenge) return;
    setPending("passkey");
    setFailure(undefined);
    try {
      const options = await client.auth.passkeyMfaOptions({ challenge });
      const response = await WebAuthn.getPasskey(options);
      await client.auth.passkeyMfaVerify({ challenge, response });
      finish();
    } catch (cause) {
      setFailure(passkeyFailure(cause));
    } finally {
      setPending(null);
    }
  }

  async function passkeySignIn() {
    setPending("passkey");
    setFailure(undefined);
    try {
      const options = await client.auth.passkeySignInOptions({
        method: "cookie",
      });
      const response = await WebAuthn.getPasskey(options);
      await client.auth.passkeySignIn({ response });
      finish();
    } catch (cause) {
      setFailure(passkeyFailure(cause));
    } finally {
      setPending(null);
    }
  }

  function backToCredentials() {
    setChallenge(null);
    setCode("");
    setCodeIssue(false);
    setFailure(undefined);
    setStep("email");
    setPassword("");
    router.replace(
      next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`,
    );
  }

  function changeEmail() {
    setStep("email");
    setPassword("");
    setIssues({});
    setFailure(undefined);
  }

  if (checking) {
    return (
      <AuthPage name={app("name")}>
        <Loader aria-label={t("loading")} />
      </AuthPage>
    );
  }

  return (
    <AuthPage name={app("name")}>
      {challenge ? (
        <form onSubmit={verifyMfa} noValidate>
          <Stack gap="md">
            <Title order={1} size="h3">
              {t("mfa.title")}
            </Title>
            {failure && (
              <Alert color="red" role="alert">
                {failure}
              </Alert>
            )}
            <TextInput
              label={t("mfa.code")}
              autoComplete="one-time-code"
              value={code}
              onChange={(event) => {
                setCode(event.currentTarget.value);
                setCodeIssue(false);
              }}
              error={codeIssue ? t("required") : undefined}
              required
            />
            <Button type="submit" loading={pending === "mfa"}>
              {t("mfa.verify")}
            </Button>
            <Button
              type="button"
              variant="default"
              loading={pending === "passkey"}
              onClick={() => void passkeyMfa()}
            >
              {t("passkey.use")}
            </Button>
            <Group justify="center">
              <Button
                type="button"
                variant="subtle"
                size="xs"
                disabled={pending !== null}
                onClick={backToCredentials}
              >
                {t("mfa.back")}
              </Button>
            </Group>
          </Stack>
        </form>
      ) : step === "email" ? (
        <Stack gap="md">
          <Title order={1} size="h3">
            {t("title")}
          </Title>
          {failure && (
            <Alert color="red" role="alert">
              {failure}
            </Alert>
          )}
          <form onSubmit={continueWithEmail} noValidate>
            <Stack gap="md">
              <TextInput
                label={t("email")}
                type="email"
                autoComplete="username"
                autoFocus
                value={email}
                onChange={(event) => setEmail(event.currentTarget.value)}
                error={issues.email ? t("required") : undefined}
                required
              />
              <Button type="submit" variant="filled">
                {t("continue")}
              </Button>
            </Stack>
          </form>
          <SsoProviders />
          <Button
            type="button"
            variant="default"
            leftSection={<IconKey size={16} aria-hidden />}
            loading={pending === "passkey"}
            onClick={() => void passkeySignIn()}
          >
            {t("passkey.signIn")}
          </Button>
        </Stack>
      ) : (
        <form onSubmit={submit} noValidate>
          <Stack gap="md">
            <Title order={1} size="h3">
              {t("title")}
            </Title>
            {failure && (
              <Alert color="red" role="alert">
                {failure}
              </Alert>
            )}
            <Group justify="space-between" align="center" gap="sm">
              <Text size="sm">{email}</Text>
              <Anchor
                component="button"
                type="button"
                size="xs"
                onClick={changeEmail}
              >
                {t("changeEmail")}
              </Anchor>
            </Group>
            <input
              type="text"
              name="username"
              autoComplete="username"
              value={email}
              readOnly
              hidden
            />
            <PasswordInput
              label={t("password")}
              autoComplete="current-password"
              autoFocus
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
            <Button
              type="submit"
              variant="filled"
              loading={pending === "credentials"}
            >
              {t("submit")}
            </Button>
          </Stack>
        </form>
      )}
    </AuthPage>
  );
}
