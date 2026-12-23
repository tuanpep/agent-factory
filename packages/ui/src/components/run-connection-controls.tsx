"use client";

import {
  Anchor,
  Button,
  Group,
  PasswordInput,
  Stack,
  Text,
} from "@mantine/core";
import { useTranslations } from "next-intl";
import { useState } from "react";

/**
 * How a person connects the account a paused call needs. The site makes the calls. Put it inside `RunConnection`.
 */
export function RunConnectionControls({
  onConnect,
  onSave,
  isUnsupported,
}: {
  /** Starts sign-in. Resolves with a link to show when the site stays on this page. */
  onConnect: () => Promise<{ url: string } | void>;
  onSave: (credential: string) => Promise<unknown>;
  /** True for a failure that means this toolbox takes a key, not a sign-in. */
  isUnsupported: (cause: unknown) => boolean;
}) {
  const t = useTranslations("RunOutcome.connection");
  const [busy, setBusy] = useState<"oauth" | "credential" | null>(null);
  const [manual, setManual] = useState(false);
  const [value, setValue] = useState("");
  const [saved, setSaved] = useState(false);
  const [url, setURL] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const message = (cause: unknown) =>
    cause instanceof Error ? cause.message : String(cause);

  async function connect() {
    setBusy("oauth");
    setError(null);
    await onConnect().then(
      (result) => {
        // Without a link the site is leaving the page, so the button stays busy.
        if (!result) return;
        setURL(result.url);
        setBusy(null);
      },
      (cause: unknown) => {
        setBusy(null);
        if (isUnsupported(cause)) setManual(true);
        else setError(message(cause));
      },
    );
  }

  async function save() {
    if (value.trim().length < 8) {
      setError(t("minLength"));
      return;
    }
    setBusy("credential");
    setError(null);
    await onSave(value).then(
      () => {
        setValue("");
        setManual(false);
        setSaved(true);
      },
      (cause: unknown) => setError(message(cause)),
    );
    setBusy(null);
  }

  return (
    <Stack gap="xs">
      {!manual && !saved && (
        <Group gap="sm">
          <Button
            variant="filled"
            size="xs"
            loading={busy === "oauth"}
            disabled={busy !== null}
            onClick={() => void connect()}
          >
            {t("connect")}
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
            {t("useKey")}
          </Button>
        </Group>
      )}
      {url && !saved && (
        <Anchor size="sm" href={url} target="_blank" rel="noopener noreferrer">
          {t("openSignIn")}
        </Anchor>
      )}
      {manual && (
        <Stack gap="xs">
          <PasswordInput
            size="xs"
            label={t("credential")}
            value={value}
            onChange={(event) => setValue(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              void save();
            }}
            disabled={busy !== null}
          />
          <Group gap="sm">
            <Button
              size="xs"
              loading={busy === "credential"}
              disabled={busy !== null}
              onClick={() => void save()}
            >
              {t("save")}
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
              {t("cancel")}
            </Button>
          </Group>
        </Stack>
      )}
      {(saved || url) && (
        <Text size="sm" role="status">
          {saved ? t("saved") : t("afterSignIn")}
        </Text>
      )}
      {error && (
        <Text size="xs" c="red" role="alert">
          {error}
        </Text>
      )}
    </Stack>
  );
}
