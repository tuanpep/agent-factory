"use client";

import {
  Alert,
  Button,
  Center,
  Group,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import type { Auth } from "@xone/contracts/auth";
import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";

import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { FormSection } from "@/app/_components/form-section";
import { recoveryCodesText, validateMfaCode } from "../_lib/security-form";
import { QrCode } from "./qr-code";

type Phase =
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

/** Authenticator enrollment: QR, confirmation, then one-time recovery codes with download. */
export function MfaSettings() {
  const t = useTranslations("Security");
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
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
      setError(errorMessage(cause) || t("mfa.failed"));
    } finally {
      setPending(null);
    }
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = validateMfaCode(code);
    setCodeIssue("issue" in found);
    if ("issue" in found) return;
    setPending("confirm");
    setError(undefined);
    try {
      const result = await client.auth.mfaConfirm(found.input);
      setPhase({ kind: "recovery", codes: result.recoveryCodes });
    } catch (cause) {
      setError(errorMessage(cause) || t("mfa.failed"));
    } finally {
      setPending(null);
    }
  }

  return (
    <FormSection id="mfa-settings" title={t("mfa.title")}>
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
          {t("mfa.start")}
        </Button>
      )}
      {phase.kind === "enrolling" && (
        <Stack gap="md">
          <Center>
            <QrCode
              value={phase.enrollment.otpauthUri}
              label={t("mfa.qrLabel")}
            />
          </Center>
          <Text size="sm">{t("mfa.scan")}</Text>
          <Stack gap={4}>
            <Text size="xs" c="dimmed">
              {t("mfa.secret")}
            </Text>
            <Text component="code" size="sm" style={{ wordBreak: "break-all" }}>
              {phase.enrollment.secret}
            </Text>
          </Stack>
          <form onSubmit={confirm} noValidate>
            <Stack gap="sm">
              <TextInput
                label={t("mfa.code")}
                autoComplete="one-time-code"
                value={code}
                onChange={(event) => setCode(event.currentTarget.value)}
                error={codeIssue ? t("mfa.invalid") : undefined}
                required
              />
              <Button
                type="submit"
                w="fit-content"
                loading={pending === "confirm"}
              >
                {t("mfa.confirm")}
              </Button>
            </Stack>
          </form>
        </Stack>
      )}
      {phase.kind === "recovery" && (
        <Stack gap="sm">
          <Title order={3} size="h5">
            {t("recovery.title")}
          </Title>
          <Text size="sm">{t("recovery.once")}</Text>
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
              {t("recovery.download")}
            </Button>
            <Button type="button" onClick={() => setPhase({ kind: "idle" })}>
              {t("recovery.done")}
            </Button>
          </Group>
        </Stack>
      )}
    </FormSection>
  );
}
