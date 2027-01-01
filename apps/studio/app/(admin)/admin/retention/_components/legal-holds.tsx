"use client";

import {
  Alert,
  Button,
  Code,
  Group,
  Select,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import type { Retention } from "@xone/contracts/retention";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { useResource } from "@/app/_lib/use-request";

const KINDS = ["user", "agent", "session", "all"] as const;
type Kind = (typeof KINDS)[number];

export function LegalHolds({
  agents,
}: {
  agents: readonly { id: string; name: string }[];
}) {
  const t = useTranslations("Retention.holds");
  const load = useCallback(
    async () => ({
      holds: await client.retention.holds(),
      users: await client.user.list(),
    }),
    [],
  );
  const resource = useResource("retention.holds", load);
  const [kind, setKind] = useState<Kind>("user");
  const [id, setID] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [opened, setOpened] = useState<{
    holdID: string;
    items: Retention.HeldItem[];
  }>();

  const attempt = async (work: () => Promise<unknown>) => {
    setError(undefined);
    try {
      await work();
      resource.reload();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  };

  const options = {
    user: (resource.data?.users ?? []).map((user) => ({
      value: user.id,
      label: `${user.name} (${user.email})`,
    })),
    agent: agents.map((agent) => ({ value: agent.id, label: agent.name })),
  };
  const names = new Map(
    [...options.user, ...options.agent].map((item) => [item.value, item.label]),
  );
  const describe = (target: Retention.Target) =>
    target.kind === "all"
      ? t("kinds.all")
      : `${t(`kinds.${target.kind}`)}: ${names.get(target.id) ?? target.id}`;

  const place = () =>
    attempt(async () => {
      await client.retention.placeHold({
        target: kind === "all" ? { kind } : { kind, id },
        reason,
      });
      setID("");
      setReason("");
    });

  return (
    <Stack gap="md">
      <Title order={3}>{t("title")}</Title>
      <Text size="sm">{t("description")}</Text>
      {error && <Alert color="red">{error}</Alert>}
      <Group align="flex-end">
        <Select
          label={t("scope")}
          data={KINDS.map((value) => ({ value, label: t(`kinds.${value}`) }))}
          value={kind}
          onChange={(value) => {
            const next = KINDS.find((item) => item === value);
            if (next) setKind(next);
            setID("");
          }}
          allowDeselect={false}
        />
        {(kind === "user" || kind === "agent") && (
          <Select
            label={t("target")}
            data={options[kind]}
            value={id || null}
            onChange={(value) => setID(value ?? "")}
            searchable
            w={320}
          />
        )}
        {kind === "session" && (
          <TextInput
            label={t("sessionID")}
            value={id}
            onChange={(event) => setID(event.currentTarget.value)}
            w={320}
          />
        )}
        <TextInput
          label={t("reason")}
          maxLength={500}
          value={reason}
          onChange={(event) => setReason(event.currentTarget.value)}
          w={320}
        />
        <Button
          onClick={() => void place()}
          disabled={!reason.trim() || (kind !== "all" && !id.trim())}
        >
          {t("place")}
        </Button>
      </Group>
      {resource.data?.holds.length === 0 && <Text size="sm">{t("empty")}</Text>}
      {resource.data?.holds.map((hold) => (
        <Stack key={hold.id} gap={4}>
          <Group>
            <Text fw={600}>{describe(hold.target)}</Text>
            <Text size="sm">{hold.reason}</Text>
            <Text size="sm" c="dimmed">
              {names.get(hold.ownerID) ?? hold.ownerID}
              {hold.releasedAt ? ` · ${t("released")}` : ""}
            </Text>
            {!hold.releasedAt && (
              <>
                <Button
                  size="xs"
                  variant="default"
                  onClick={() =>
                    void attempt(async () =>
                      setOpened({
                        holdID: hold.id,
                        items: await client.retention.held(hold.id),
                      }),
                    )
                  }
                >
                  {t("view")}
                </Button>
                <Button
                  size="xs"
                  variant="default"
                  onClick={() =>
                    void attempt(() => client.retention.releaseHold(hold.id))
                  }
                >
                  {t("release")}
                </Button>
              </>
            )}
          </Group>
          {opened?.holdID === hold.id &&
            (opened.items.length === 0 ? (
              <Text size="sm">{t("nothingKept")}</Text>
            ) : (
              <Code block mah={400} style={{ overflow: "auto" }}>
                {JSON.stringify(opened.items, null, 2)}
              </Code>
            ))}
        </Stack>
      ))}
    </Stack>
  );
}
