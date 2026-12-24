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
import { Auth } from "@xone/contracts/auth";
import { SsoProviders } from "@xone/ui/components/sso-providers";
import { useTranslations } from "next-intl";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";

import { client } from "./client";
import { ssoSource } from "./sso-source";
import {
  errorMessage,
  mfaChallengeOf,
  safeNext,
  validateLogin,
  validateMfaVerify,
  type LoginIssues,
} from "./lib";
import * as WebAuthn from "./webauthn";

type Pending = "credentials" | "mfa" | "passkey" | null;

export function LoginPage() {
  const t = useTranslations("Auth");
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = safeNext(searchParams.get("next"));
  const challengeParam = mfaChallengeOf(searchParams.get("mfaChallenge"));
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [issues, setIssues] = useState<LoginIssues>({});
  const [pending, setPending] = useState<Pending>(null);
  const ssoError = Auth.SsoError.safeParse(searchParams.get("ssoError"));
  const [failure, setFailure] = useState<string | undefined>(() =>
    ssoError.success ? t(`sso.errors.${ssoError.data}`) : undefined,
  );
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
    router.replace(
      next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`,
    );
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
              <Button type="submit" loading={pending === "credentials"}>
                {t("submit")}
              </Button>
              <Button
                type="button"
                variant="default"
                loading={pending === "passkey"}
                onClick={() => void passkeySignIn()}
              >
                {t("passkey.signIn")}
              </Button>
              <SsoProviders source={ssoSource} next={next} />
            </Stack>
          </form>
        )}
      </Card>
    </Center>
  );
}
