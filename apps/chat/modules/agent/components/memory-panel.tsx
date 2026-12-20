"use client";

import {
  ActionIcon,
  Alert,
  Anchor,
  Button,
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

/** The signed-in user's saved and pending memories, loaded when opened, with review and forget actions. */
export function MemoryPanel({ agents = [] }: { agents?: Agent.Summary[] }) {
  const t = useTranslations("Agent");
  const [memories, setMemories] = useState<Memory.Info[]>([]);
  const [runSessions, setRunSessions] = useState<Record<string, string | null>>(
    {},
  );
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void client.memory
      .list()
      .then((loaded) => {
        setMemories(loaded);
        const runIDs = [
          ...new Set(
            loaded.flatMap((memory) =>
              memory.status === "pending" && memory.source.runID
                ? [memory.source.runID]
                : [],
            ),
          ),
        ];
        void Promise.all(
          runIDs.map((runID) =>
            client.run
              .get(runID)
              .then((info) => [runID, info.sessionID] as const)
              .catch(() => [runID, null] as const),
          ),
        ).then((entries) => {
          if (entries.length) setRunSessions(Object.fromEntries(entries));
        });
      })
      .catch((cause: unknown) => setError(errorMessage(cause)))
      .finally(() => setLoading(false));
  }, []);

  async function approve(memoryID: string) {
    setPending(memoryID);
    setError(null);
    await client.memory
      .approve(memoryID)
      .then((approved) =>
        setMemories((current) =>
          current.map((memory) =>
            memory.id === approved.id ? approved : memory,
          ),
        ),
      )
      .catch((cause: unknown) => setError(errorMessage(cause)));
    setPending(null);
  }

  async function discard(memoryID: string) {
    setPending(memoryID);
    setError(null);
    await client.memory
      .discard(memoryID)
      .then(() =>
        setMemories((current) =>
          current.filter((memory) => memory.id !== memoryID),
        ),
      )
      .catch((cause: unknown) => setError(errorMessage(cause)));
    setPending(null);
  }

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
      const name =
        agents.find((agent) => agent.id === agentID)?.name ?? agentID;
      return t("memoryAgent", { agent: name });
    }
    return namespace.startsWith("user:") ? t("memoryAllAgents") : namespace;
  };

  const runHref = (runID: string) => {
    const sessionID = runSessions[runID];
    return sessionID
      ? `?chat=${encodeURIComponent(sessionID)}#run-${encodeURIComponent(runID)}`
      : `?view=runs#run-${encodeURIComponent(runID)}`;
  };

  const pendingEntries = memories.filter(
    (memory) => memory.status === "pending",
  );
  const activeEntries = memories.filter(
    (memory) => memory.status !== "pending",
  );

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
        <Stack gap="md">
          {pendingEntries.length > 0 && (
            <Stack gap="xs">
              <Text size="xs" fw={600} c="dimmed">
                {t("memoryPending")}
              </Text>
              <Stack
                gap="sm"
                component="ul"
                m={0}
                p={0}
                style={{ listStyle: "none" }}
              >
                {pendingEntries.map((memory) => (
                  <Stack key={memory.id} component="li" gap={4}>
                    <Text size="sm" style={{ overflowWrap: "anywhere" }}>
                      {memory.text}
                    </Text>
                    <Group justify="space-between" gap="xs" wrap="wrap">
                      <Group gap="xs" wrap="nowrap" miw={0}>
                        <Text size="xs" c="dimmed">
                          {label(memory.namespace)}
                        </Text>
                        {memory.source.runID && (
                          <Anchor href={runHref(memory.source.runID)} size="xs">
                            {t("memoryRun")}
                          </Anchor>
                        )}
                        {memory.source.callID && (
                          <Text size="xs" c="dimmed">
                            {t("memoryCall", { call: memory.source.callID })}
                          </Text>
                        )}
                      </Group>
                      <Group gap={4} wrap="nowrap">
                        <Button
                          size="compact-xs"
                          variant="light"
                          loading={pending === memory.id}
                          disabled={pending !== null}
                          onClick={() => void approve(memory.id)}
                        >
                          {t("memoryApprove")}
                        </Button>
                        <Button
                          size="compact-xs"
                          variant="light"
                          color="red"
                          loading={pending === memory.id}
                          disabled={pending !== null}
                          onClick={() => void discard(memory.id)}
                        >
                          {t("memoryDiscard")}
                        </Button>
                      </Group>
                    </Group>
                  </Stack>
                ))}
              </Stack>
            </Stack>
          )}
          {activeEntries.length > 0 && (
            <Stack
              gap="xs"
              component="ul"
              m={0}
              p={0}
              style={{ listStyle: "none" }}
            >
              {activeEntries.map((memory) => (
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
      )}
    </Stack>
  );
}
