"use client";

import {
  ActionIcon,
  Alert,
  Group,
  Skeleton,
  Stack,
  Text,
  VisuallyHidden,
} from "@mantine/core";
import type { Agent } from "@xone/contracts/agent";
import type { Memory } from "@xone/contracts/memory";
import { IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { client } from "@/modules/auth/client";
import { errorMessage } from "../lib/format";

const ROWS = [0, 1, 2];

/** The signed-in user's saved memories, loaded when opened, with a way to forget each one. */
export function MemoryPanel({ agents = [] }: { agents?: Agent.Summary[] }) {
  const t = useTranslations("Agent");
  const [memories, setMemories] = useState<Memory.Info[]>([]);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void client.memory
      .list()
      .then(setMemories)
      .catch((cause: unknown) => setError(errorMessage(cause)))
      .finally(() => setLoading(false));
  }, []);

  async function forget(memoryID: string) {
    setPending(memoryID);
    setError(null);
    await client.memory
      .remove(memoryID)
      .then(() =>
        setMemories((current) =>
          current.filter((memory) => memory.id !== memoryID),
        ),
      )
      .catch((cause: unknown) => setError(errorMessage(cause)));
    setPending(null);
  }

  const label = (namespace: string) => {
    const marker = "/agent:";
    const index = namespace.indexOf(marker);
    if (index >= 0) {
      const agentID = namespace.slice(index + marker.length);
      const name = agents.find((agent) => agent.id === agentID)?.name ?? agentID;
      return t("memoryAgent", { agent: name });
    }
    return namespace.startsWith("user:") ? t("memoryAllAgents") : namespace;
  };

  return (
    <Stack gap="xs">
      {error && <Alert color="red">{error}</Alert>}
      {loading ? (
        <Stack gap="sm" role="status" aria-busy="true">
          <VisuallyHidden>{t("loadingChat")}</VisuallyHidden>
          {ROWS.map((row) => (
            <Group
              key={row}
              justify="space-between"
              gap="xs"
              wrap="nowrap"
              aria-hidden
            >
              <Skeleton height={14} width="68%" radius="sm" />
              <Skeleton circle height={24} width={24} />
            </Group>
          ))}
        </Stack>
      ) : memories.length === 0 ? (
        !error && (
          <Text size="sm" c="dimmed">
            {t("noMemories")}
          </Text>
        )
      ) : (
        <Stack
          gap="xs"
          component="ul"
          m={0}
          p={0}
          style={{ listStyle: "none" }}
        >
          {memories.map((memory) => (
            <Group
              key={memory.id}
              component="li"
              justify="space-between"
              gap="xs"
              wrap="nowrap"
            >
              <Stack gap={0} miw={0}>
                <Text size="sm" style={{ overflowWrap: "anywhere" }}>
                  {memory.text}
                </Text>
                <Text size="xs" c="dimmed">
                  {label(memory.namespace)}
                </Text>
              </Stack>
              <ActionIcon
                variant="subtle"
                color="red"
                aria-label={t("memoryForget")}
                loading={pending === memory.id}
                disabled={pending !== null}
                onClick={() => void forget(memory.id)}
              >
                <IconTrash size={16} aria-hidden />
              </ActionIcon>
            </Group>
          ))}
        </Stack>
      )}
    </Stack>
  );
}
