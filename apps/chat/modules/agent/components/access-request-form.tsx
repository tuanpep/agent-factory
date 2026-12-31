"use client";

import { Alert, Button, Stack, Textarea } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { client } from "@/modules/auth/client";
import { errorMessage } from "../lib/format";

export function AccessRequestForm({
  agentID,
  openRequestID,
  onSent,
}: {
  agentID: string;
  openRequestID?: string | null;
  onSent?: () => void;
}) {
  const t = useTranslations("Directory");
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(!!openRequestID);

  if (sent) return <Alert color="teal">{t("requestSent")}</Alert>;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const text = reason.trim();
        if (!text || pending) return;
        setPending(true);
        setError(null);
        void client.agent
          .requestAccess(agentID, { reason: text })
          .then(() => {
            setSent(true);
            onSent?.();
          })
          .catch((cause: unknown) =>
            setError(errorMessage(cause) || t("requestFailed")),
          )
          .finally(() => setPending(false));
      }}
    >
      <Stack gap="xs">
        <Textarea
          label={t("requestReason")}
          value={reason}
          onChange={(event) => setReason(event.currentTarget.value)}
          maxLength={500}
          minRows={2}
          autosize
          required
        />
        {error ? (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        ) : null}
        <Button type="submit" loading={pending} disabled={!reason.trim()}>
          {t("requestAccess")}
        </Button>
      </Stack>
    </form>
  );
}
