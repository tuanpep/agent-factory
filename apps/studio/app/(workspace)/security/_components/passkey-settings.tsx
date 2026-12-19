"use client";

import {
  Alert,
  Button,
  Center,
  Group,
  Loader,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import type { Auth } from "@xone/contracts/auth";
import { useFormatter, useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";

import { FormSection } from "@/app/_components/form-section";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { invalidate, useResource } from "@/app/_lib/use-request";
import * as WebAuthn from "@/app/_lib/webauthn";
import { validatePasskeyName } from "../_lib/security-form";

const loadPasskeys = () => client.auth.passkeys();

/** Registered passkeys with add and remove. */
export function PasskeySettings() {
  const t = useTranslations("Security");
  const tAuth = useTranslations("Auth");
  const format = useFormatter();
  const resource = useResource<Auth.Passkey[]>("auth.passkeys", loadPasskeys);
  const [name, setName] = useState("");
  const [nameIssue, setNameIssue] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [pending, setPending] = useState<string | null>(null);

  const passkeyFailure = (cause: unknown) =>
    cause instanceof WebAuthn.Unsupported
      ? tAuth("passkey.unsupported")
      : WebAuthn.isCancelled(cause)
        ? tAuth("passkey.cancelled")
        : errorMessage(cause) || tAuth("passkey.failed");

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = validatePasskeyName(name);
    setNameIssue("issue" in found);
    if ("issue" in found) return;
    setPending("add");
    setError(undefined);
    setNotice(undefined);
    try {
      const options = await client.auth.passkeyRegisterOptions();
      const response = await WebAuthn.createPasskey(options);
      await client.auth.passkeyRegister({ name: found.input, response });
      setName("");
      setNotice(t("passkeys.added"));
      invalidate("auth.passkeys");
    } catch (cause) {
      setError(passkeyFailure(cause));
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
      invalidate("auth.passkeys");
    } catch (cause) {
      setError(passkeyFailure(cause));
    } finally {
      setPending(null);
    }
  }

  const passkeys = resource.data;

  return (
    <FormSection id="passkey-settings" title={t("passkeys.title")}>
      {error && (
        <Alert color="red" role="alert">
          {error}
        </Alert>
      )}
      {notice && <Alert color="green">{notice}</Alert>}
      {resource.error !== undefined && passkeys === undefined ? (
        <Alert color="red" role="alert">
          <Stack gap="xs" align="flex-start">
            <Text size="sm">{errorMessage(resource.error)}</Text>
            <Button variant="default" size="xs" onClick={resource.reload}>
              {t("retry")}
            </Button>
          </Stack>
        </Alert>
      ) : passkeys === undefined ? (
        <Center mih={80}>
          <Loader aria-label={t("loading")} />
        </Center>
      ) : (
        <>
          {passkeys.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t("passkeys.empty")}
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
                      {t("passkeys.created", {
                        date: format.dateTime(new Date(passkey.createdAt), {
                          dateStyle: "medium",
                        }),
                      })}
                      {passkey.lastUsedAt
                        ? ` · ${t("passkeys.lastUsed", {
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
                    aria-label={t("passkeys.removeLabel", {
                      name: passkey.name,
                    })}
                    onClick={() => void remove(passkey)}
                  >
                    {t("passkeys.remove")}
                  </Button>
                </Group>
              ))}
            </Stack>
          )}
          <form onSubmit={add} noValidate>
            <Group align="flex-end" gap="sm">
              <TextInput
                label={t("passkeys.name")}
                value={name}
                onChange={(event) => setName(event.currentTarget.value)}
                error={nameIssue ? t("passkeys.nameInvalid") : undefined}
                style={{ flex: 1 }}
              />
              <Button
                type="submit"
                variant="default"
                loading={pending === "add"}
                disabled={pending !== null}
              >
                {t("passkeys.add")}
              </Button>
            </Group>
          </form>
        </>
      )}
    </FormSection>
  );
}
