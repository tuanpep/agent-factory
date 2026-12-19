"use client";

import {
  Alert,
  Button,
  Center,
  Group,
  Loader,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { Auth } from "@xone/contracts/auth";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useState, type FormEvent } from "react";

import { client } from "./client";
import { errorMessage, recoveryCodesText, validateMfaCode } from "./lib";
import { QrCode } from "./qr-code";
import * as WebAuthn from "./webauthn";

type MfaPhase =
  | { kind: "idle" }
  | { kind: "enrolling"; enrollment: Auth.MfaEnrollResult }
  | { kind: "recovery"; codes: string[] };

function downloadRecoveryCodes(codes: string[]) {
  const url = URL.createObjectURL(
    new Blob([recoveryCodesText(codes)], { type: "text/plain" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "xone-recovery-codes.txt";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function passkeyFailure(cause: unknown, t: (key: string) => string) {
  if (cause instanceof WebAuthn.Unsupported) return t("passkey.unsupported");
  if (WebAuthn.isCancelled(cause)) return t("passkey.cancelled");
  return errorMessage(cause) || t("passkey.failed");
}

function MfaSection() {
  const tSecurity = useTranslations("Auth.security");
  const [phase, setPhase] = useState<MfaPhase>({ kind: "idle" });
  const [code, setCode] = useState("");
  const [codeIssue, setCodeIssue] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState<"enroll" | "confirm" | null>(null);

  async function start() {
    setError(undefined);
    setPending("enroll");
    try {
      const enrollment = await client.auth.mfaEnroll();
      setCode("");
      setCodeIssue(false);
      setPhase({ kind: "enrolling", enrollment });
    } catch (cause) {
      setError(errorMessage(cause) || tSecurity("mfa.failed"));
    } finally {
      setPending(null);
    }
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = validateMfaCode(code);
    setCodeIssue("issues" in found);
    if ("issues" in found) return;
    setPending("confirm");
    setError(undefined);
    try {
      const result = await client.auth.mfaConfirm(found.input);
      setPhase({ kind: "recovery", codes: result.recoveryCodes });
    } catch (cause) {
      setError(errorMessage(cause) || tSecurity("mfa.failed"));
    } finally {
      setPending(null);
    }
  }

  return (
    <Stack gap="sm">
      <Title order={3} size="h5">
        {tSecurity("mfa.title")}
      </Title>
      {error && (
        <Alert color="red" role="alert">
          {error}
        </Alert>
      )}
      {phase.kind === "idle" && (
        <Button
          type="button"
          w="fit-content"
          loading={pending === "enroll"}
          onClick={() => void start()}
        >
          {tSecurity("mfa.start")}
        </Button>
      )}
      {phase.kind === "enrolling" && (
        <Stack gap="md">
          <Center>
            <QrCode
              value={phase.enrollment.otpauthUri}
              label={tSecurity("mfa.qrLabel")}
            />
          </Center>
          <Text size="sm">{tSecurity("mfa.scan")}</Text>
          <Stack gap={4}>
            <Text size="xs" c="dimmed">
              {tSecurity("mfa.secret")}
            </Text>
            <Text component="code" size="sm" style={{ wordBreak: "break-all" }}>
              {phase.enrollment.secret}
            </Text>
          </Stack>
          <form onSubmit={confirm} noValidate>
            <Stack gap="sm">
              <TextInput
                label={tSecurity("mfa.code")}
                autoComplete="one-time-code"
                value={code}
                onChange={(event) => setCode(event.currentTarget.value)}
                error={codeIssue ? tSecurity("mfa.invalid") : undefined}
                required
              />
              <Button
                type="submit"
                w="fit-content"
                loading={pending === "confirm"}
              >
                {tSecurity("mfa.confirm")}
              </Button>
            </Stack>
          </form>
        </Stack>
      )}
      {phase.kind === "recovery" && (
        <Stack gap="sm">
          <Title order={4} size="h6">
            {tSecurity("recovery.title")}
          </Title>
          <Text size="sm">{tSecurity("recovery.once")}</Text>
          <SimpleGrid cols={2} spacing="xs">
            {phase.codes.map((item) => (
              <Text key={item} component="code" size="sm">
                {item}
              </Text>
            ))}
          </SimpleGrid>
          <Group gap="sm">
            <Button
              type="button"
              variant="default"
              onClick={() => downloadRecoveryCodes(phase.codes)}
            >
              {tSecurity("recovery.download")}
            </Button>
            <Button type="button" onClick={() => setPhase({ kind: "idle" })}>
              {tSecurity("recovery.done")}
            </Button>
          </Group>
        </Stack>
      )}
    </Stack>
  );
}

function PasskeySection() {
  const t = useTranslations("Auth");
  const tSecurity = useTranslations("Auth.security");
  const format = useFormatter();
  const [passkeys, setPasskeys] = useState<Auth.Passkey[]>();
  const [loadError, setLoadError] = useState<string>();
  const [name, setName] = useState("");
  const [nameIssue, setNameIssue] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [pending, setPending] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    client.auth.passkeys().then(
      (list) => {
        if (live) setPasskeys(list);
      },
      (cause: unknown) => {
        if (live) setLoadError(errorMessage(cause));
      },
    );
    return () => {
      live = false;
    };
  }, [attempt]);

  function retry() {
    setPasskeys(undefined);
    setLoadError(undefined);
    setAttempt((value) => value + 1);
  }

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = Auth.PasskeyRegistrationInput.shape.name.safeParse(
      name.trim(),
    );
    setNameIssue(!parsed.success);
    if (!parsed.success) return;
    setPending("add");
    setError(undefined);
    setNotice(undefined);
    try {
      const options = await client.auth.passkeyRegisterOptions();
      const response = await WebAuthn.createPasskey(options);
      const created = await client.auth.passkeyRegister({
        name: parsed.data,
        response,
      });
      setPasskeys((list) => [...(list ?? []), created]);
      setName("");
      setNotice(tSecurity("passkeys.added"));
    } catch (cause) {
      setError(passkeyFailure(cause, t));
    } finally {
      setPending(null);
    }
  }

  async function remove(passkey: Auth.Passkey) {
    setPending(passkey.credentialID);
    setError(undefined);
    setNotice(undefined);
    try {
      await client.auth.passkeyRemove(passkey.credentialID);
      setPasskeys((list) =>
        list?.filter((item) => item.credentialID !== passkey.credentialID),
      );
    } catch (cause) {
      setError(passkeyFailure(cause, t));
    } finally {
      setPending(null);
    }
  }

  return (
    <Stack gap="sm">
      <Title order={3} size="h5">
        {tSecurity("passkeys.title")}
      </Title>
      {error && (
        <Alert color="red" role="alert">
          {error}
        </Alert>
      )}
      {notice && <Alert color="green">{notice}</Alert>}
      {loadError ? (
        <Alert color="red" role="alert">
          <Stack gap="xs" align="flex-start">
            <Text size="sm">{loadError}</Text>
            <Button variant="default" size="xs" onClick={retry}>
              {tSecurity("retry")}
            </Button>
          </Stack>
        </Alert>
      ) : passkeys === undefined ? (
        <Center mih={80}>
          <Loader aria-label={tSecurity("loading")} />
        </Center>
      ) : (
        <>
          {passkeys.length === 0 ? (
            <Text size="sm" c="dimmed">
              {tSecurity("passkeys.empty")}
            </Text>
          ) : (
            <Stack gap="xs">
              {passkeys.map((passkey) => (
                <Group
                  key={passkey.credentialID}
                  justify="space-between"
                  gap="md"
                >
                  <Stack gap={0}>
                    <Text size="sm" fw={500}>
                      {passkey.name}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {tSecurity("passkeys.created", {
                        date: format.dateTime(new Date(passkey.createdAt), {
                          dateStyle: "medium",
                        }),
                      })}
                      {passkey.lastUsedAt
                        ? ` · ${tSecurity("passkeys.lastUsed", {
                            date: format.dateTime(
                              new Date(passkey.lastUsedAt),
                              { dateStyle: "medium" },
                            ),
                          })}`
                        : ""}
                    </Text>
                  </Stack>
                  <Button
                    type="button"
                    variant="default"
                    size="xs"
                    loading={pending === passkey.credentialID}
                    disabled={pending !== null}
                    aria-label={tSecurity("passkeys.removeLabel", {
                      name: passkey.name,
                    })}
                    onClick={() => void remove(passkey)}
                  >
                    {tSecurity("passkeys.remove")}
                  </Button>
                </Group>
              ))}
            </Stack>
          )}
          <form onSubmit={add} noValidate>
            <Group align="flex-end" gap="sm">
              <TextInput
                label={tSecurity("passkeys.name")}
                value={name}
                onChange={(event) => setName(event.currentTarget.value)}
                error={
                  nameIssue ? tSecurity("passkeys.nameInvalid") : undefined
                }
                style={{ flex: 1 }}
              />
              <Button
                type="submit"
                variant="default"
                loading={pending === "add"}
                disabled={pending !== null}
              >
                {tSecurity("passkeys.add")}
              </Button>
            </Group>
          </form>
        </>
      )}
    </Stack>
  );
}

/** Account security: authenticator enrollment, one-time recovery codes and passkeys. */
export function SecurityPanel() {
  return (
    <Stack gap="xl">
      <MfaSection />
      <PasskeySection />
    </Stack>
  );
}
