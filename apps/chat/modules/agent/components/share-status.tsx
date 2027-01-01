"use client";

import {
  Alert,
  Anchor,
  Button,
  Group,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import type { PersonalAgent } from "@xone/contracts/personal-agent";
import type { Promotion } from "@xone/contracts/promotion";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";

import { client } from "@/modules/auth/client";
import { errorMessage } from "../lib/format";

/** The newest request of the signed-in person to share this agent. The list comes newest first. */
export async function myRequest(agentID: string) {
  const [me, requests] = await Promise.all([
    client.auth.me(),
    client.promotion.list(),
  ]);
  return requests.find(
    (entry) => entry.agentID === agentID && entry.creatorID === me.id,
  );
}

/** Where sharing this agent stands, and the next thing its creator can do about it. */
export function ShareStatus({
  agentID,
  onShared,
}: {
  agentID: string;
  onShared: () => void;
}) {
  const t = useTranslations("Share");
  const [rights, setRights] = useState<PersonalAgent.Rights>();
  const [request, setRequest] = useState<Promotion.Info | null>();
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      Promise.all([client.agent.personalRights(), myRequest(agentID)]).then(
        ([found, latest]) => {
          setRights(found);
          setRequest(latest ?? null);
          if (latest?.state === "approved") onShared();
        },
        (cause: unknown) => setError(errorMessage(cause)),
      ),
    [agentID, onShared],
  );

  useEffect(() => {
    void load();
  }, [load]);

  if (error) return <Alert color="red">{error}</Alert>;
  if (!rights || request === undefined) return null;
  const state = request?.state;
  const open = state === "pending" || state === "changes";
  const href = `/agents/${encodeURIComponent(agentID)}/share`;
  return (
    <Stack gap="xs">
      <Title order={2}>{t("section")}</Title>
      {request ? (
        <Alert
          color={
            state === "approved"
              ? "teal"
              : state === "changes"
                ? "yellow"
                : "gray"
          }
          title={t(`states.${request.state}`)}
          role="status"
        >
          {request.note ? (
            <Text size="sm">{t("reviewerSaid", { note: request.note })}</Text>
          ) : null}
        </Alert>
      ) : null}
      <Group>
        {state !== "approved" && state !== "pending" && rights.submit ? (
          <Button component="a" href={href} variant="default">
            {state === "changes" ? t("answer") : t("action")}
          </Button>
        ) : null}
        {request && open ? (
          <Button
            variant="subtle"
            onClick={() =>
              void client.promotion
                .withdraw(request.id)
                .then(load, (cause: unknown) => setError(errorMessage(cause)))
            }
          >
            {t("withdraw")}
          </Button>
        ) : null}
        {state === "approved" ? (
          <Anchor href={`/?agent=${encodeURIComponent(agentID)}`}>
            {t("chat")}
          </Anchor>
        ) : null}
      </Group>
      {state !== "approved" && !rights.submit ? (
        <Text size="sm">{t("notAllowed")}</Text>
      ) : null}
    </Stack>
  );
}
