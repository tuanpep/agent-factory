"use client";

import {
  Button,
  Group,
  Paper,
  PasswordInput,
  Stack,
  Text,
} from "@mantine/core";
import type { Connection } from "@xone/contracts/connection";
import { useLocale } from "next-intl";
import { useState } from "react";

import {
  isOAuthUnsupported,
  saveConnectionSecret,
  startOAuth,
} from "../lib/connections";
import { errorMessage } from "../lib/format";

const messages = {
  en: {
    title: "Connect {toolbox}",
    prompt: "This run needs your {toolbox} connection to continue.",
    connect: "Connect",
    useKey: "Use API key or token",
    credentialLabel: "Credential",
    save: "Save connection",
    cancel: "Cancel",
    saved: "Connection saved.",
    minLength: "Enter a credential of at least 8 characters.",
  },
  vi: {
    title: "Kết nối {toolbox}",
    prompt: "Lượt chạy này cần kết nối {toolbox} của bạn để tiếp tục.",
    connect: "Kết nối",
    useKey: "Dùng API key hoặc token",
    credentialLabel: "Thông tin xác thực",
    save: "Lưu kết nối",
    cancel: "Hủy",
    saved: "Đã lưu kết nối.",
    minLength: "Nhập thông tin xác thực dài ít nhất 8 ký tự.",
  },
} as const;

/** Asks the user to connect one toolbox auth scheme before the paused tool call can run. */
export function ConnectPrompt({ request }: { request: Connection.Request }) {
  const locale = useLocale();
  const text = locale === "vi" ? messages.vi : messages.en;
  const [busy, setBusy] = useState<"oauth" | "credential" | null>(null);
  const [manual, setManual] = useState(false);
  const [value, setValue] = useState("");
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function connect() {
    setBusy("oauth");
    setError(null);
    void startOAuth(request).then(
      (url) => window.location.assign(url),
      (cause: unknown) => {
        setBusy(null);
        if (isOAuthUnsupported(cause)) setManual(true);
        else setError(errorMessage(cause));
      },
    );
  }

  function save() {
    if (value.trim().length < 8) {
      setError(text.minLength);
      return;
    }
    setBusy("credential");
    setError(null);
    void saveConnectionSecret(request, value)
      .then(
        () => {
          setValue("");
          setManual(false);
          setSaved(true);
        },
        (cause: unknown) => setError(errorMessage(cause)),
      )
      .finally(() => setBusy(null));
  }

  const title = text.title.replace("{toolbox}", request.toolbox);

  return (
    <Paper
      p="md"
      bg="var(--mantine-color-blue-light)"
      withBorder={false}
      role="group"
      aria-label={title}
    >
      <Stack gap="sm">
        <Text size="sm" fw={600}>
          {title}
        </Text>
        <Text size="sm" style={{ overflowWrap: "anywhere" }}>
          {text.prompt.replace("{toolbox}", request.toolbox)}
        </Text>
        {!manual && !saved && (
          <Group gap="sm">
            <Button
              variant="filled"
              size="xs"
              loading={busy === "oauth"}
              disabled={busy !== null}
              onClick={connect}
            >
              {text.connect}
            </Button>
            <Button
              size="xs"
              variant="subtle"
              disabled={busy !== null}
              onClick={() => {
                setManual(true);
                setError(null);
              }}
            >
              {text.useKey}
            </Button>
          </Group>
        )}
        {manual && (
          <Stack gap="xs">
            <PasswordInput
              size="xs"
              aria-label={text.credentialLabel}
              label={text.credentialLabel}
              value={value}
              onChange={(event) => setValue(event.currentTarget.value)}
              disabled={busy !== null}
            />
            <Group gap="sm">
              <Button
                size="xs"
                loading={busy === "credential"}
                disabled={busy !== null}
                onClick={save}
              >
                {text.save}
              </Button>
              <Button
                size="xs"
                variant="subtle"
                disabled={busy !== null}
                onClick={() => {
                  setManual(false);
                  setError(null);
                }}
              >
                {text.cancel}
              </Button>
            </Group>
          </Stack>
        )}
        {saved && <Text size="sm">{text.saved}</Text>}
        {error && (
          <Text size="xs" c="red" role="alert">
            {error}
          </Text>
        )}
      </Stack>
    </Paper>
  );
}
