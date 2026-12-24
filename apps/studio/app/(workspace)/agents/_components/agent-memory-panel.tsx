"use client";

import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Group,
  Modal,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
  Textarea,
} from "@mantine/core";
import { Memory } from "@xone/contracts/memory";
import {
  IconPencil,
  IconPin,
  IconPinFilled,
  IconTrash,
} from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { FormSection } from "@/app/_components/form-section";
import { LoadState } from "@/app/_components/load-state";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { useResource } from "@/app/_lib/use-request";

const ZERO_COUNTS: Memory.Counts = {
  entries: 0,
  active: 0,
  pending: 0,
  invalid: 0,
  revisions: 0,
  characters: 0,
};

const ZERO_STATS: Memory.Stats = {
  shared: ZERO_COUNTS,
  personal: ZERO_COUNTS,
};

/** Shared agent memory browser and aggregate admin counts; private memory text is never fetched. */
export function AgentMemoryPanel({
  agentID,
  readOnly = false,
}: {
  agentID: string;
  readOnly?: boolean;
}) {
  const tComponents = useTranslations("Components");
  const t = useTranslations("Agents.memory");
  const loadShared = useCallback(
    () => (readOnly ? Promise.resolve([]) : client.agentMemory.list(agentID)),
    [agentID, readOnly],
  );
  const loadStats = useCallback(
    () =>
      readOnly
        ? Promise.resolve(ZERO_STATS)
        : client.agentMemory.stats(agentID),
    [agentID, readOnly],
  );
  const shared = useResource(`agent.memory:${agentID}`, loadShared);
  const stats = useResource(`agent.memory.stats:${agentID}`, loadStats);

  const [newText, setNewText] = useState("");
  const [newKind, setNewKind] = useState<Memory.Kind>("fact");
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const [editing, setEditing] = useState<Memory.Info | null>(null);
  const [editText, setEditText] = useState("");
  const [editKind, setEditKind] = useState<Memory.Kind>("fact");
  const [editPinned, setEditPinned] = useState(false);
  const [editError, setEditError] = useState<string>();

  const reload = () => {
    shared.reload();
    stats.reload();
  };

  async function mutate(memoryID: string, work: () => Promise<void>) {
    setPending(memoryID);
    setError(undefined);
    try {
      await work();
      reload();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(null);
    }
  }

  async function seed() {
    const text = newText.trim();
    if (!text) return;
    setPending("new");
    setError(undefined);
    try {
      await client.agentMemory.create(agentID, { text, kind: newKind });
      setNewText("");
      reload();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(null);
    }
  }

  function openEdit(memory: Memory.Info) {
    setEditing(memory);
    setEditText(memory.text);
    setEditKind(memory.kind);
    setEditPinned(memory.pinned);
    setEditError(undefined);
  }

  async function saveEdit() {
    if (!editing || !editText.trim()) return;
    setPending(editing.id);
    setEditError(undefined);
    try {
      await client.agentMemory.update(agentID, editing.id, {
        text: editText.trim(),
        kind: editKind,
        pinned: editPinned,
      });
      setEditing(null);
      reload();
    } catch (cause) {
      setEditError(errorMessage(cause));
    } finally {
      setPending(null);
    }
  }

  if (shared.data === undefined || stats.data === undefined) {
    return (
      <LoadState
        error={
          shared.error !== undefined
            ? errorMessage(shared.error)
            : stats.error !== undefined
              ? errorMessage(stats.error)
              : undefined
        }
        onRetry={reload}
      />
    );
  }

  if (readOnly) {
    return (
      <FormSection
        id="shared-memory"
        title={t("shared.title")}
        description={t("shared.description")}
      >
        <Text size="sm" c="dimmed">
          {t("shared.adminOnly")}
        </Text>
      </FormSection>
    );
  }

  const memoryStats = stats.data;
  const countRows = (counts: Memory.Counts) => (
    <SimpleGrid cols={{ base: 2, sm: 3 }} spacing="xs">
      <Text size="sm">
        {t("stats.entries")}: {counts.entries}
      </Text>
      <Text size="sm">
        {t("stats.active")}: {counts.active}
      </Text>
      <Text size="sm">
        {t("stats.pending")}: {counts.pending}
      </Text>
      <Text size="sm">
        {t("stats.revisions")}: {counts.revisions}
      </Text>
      <Text size="sm">
        {t("stats.characters")}: {counts.characters}
      </Text>
    </SimpleGrid>
  );

  return (
    <FormSection
      id="shared-memory"
      title={t("shared.title")}
      description={t("shared.description")}
    >
      {error && <Alert color="red">{error}</Alert>}
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <Paper withBorder p="sm">
          <Stack gap="xs">
            <Text size="sm" fw={600}>
              {t("stats.shared")}
            </Text>
            {countRows(memoryStats.shared)}
          </Stack>
        </Paper>
        <Paper withBorder p="sm">
          <Stack gap="xs">
            <Text size="sm" fw={600}>
              {t("stats.personal")}
            </Text>
            {countRows(memoryStats.personal)}
            <Text size="xs" c="dimmed">
              {t("stats.private")}
            </Text>
          </Stack>
        </Paper>
      </SimpleGrid>
      <Group align="flex-end" gap="xs" wrap="wrap">
        <TextInput
          label={t("shared.newText")}
          value={newText}
          onChange={(event) => setNewText(event.currentTarget.value)}
          maxLength={500}
          style={{ flex: "1 1 16rem" }}
        />
        <Select
          label={t("shared.kind")}
          data={Memory.Kind.options.map((value) => ({
            value,
            label: t(`kinds.${value}`),
          }))}
          value={newKind}
          onChange={(value) => {
            if (value) setNewKind(Memory.Kind.parse(value));
          }}
          allowDeselect={false}
          w={150}
        />
        <Button
          size="sm"
          loading={pending === "new"}
          disabled={!newText.trim() || pending !== null}
          onClick={() => void seed()}
        >
          {t("shared.add")}
        </Button>
      </Group>
      {shared.data.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t("shared.empty")}
        </Text>
      ) : (
        <Stack
          gap="sm"
          component="ul"
          m={0}
          p={0}
          style={{ listStyle: "none" }}
        >
          {shared.data.map((memory) => (
            <Paper key={memory.id} withBorder p="sm" component="li">
              <Stack gap="xs">
                <Text size="sm" style={{ overflowWrap: "anywhere" }}>
                  {memory.text}
                </Text>
                <Group justify="space-between" gap="xs" wrap="wrap">
                  <Group gap={6} wrap="wrap">
                    <Badge size="xs" variant="light">
                      {t(`kinds.${memory.kind}`)}
                    </Badge>
                    <Badge
                      size="xs"
                      variant="light"
                      color={memory.status === "pending" ? "orange" : "green"}
                    >
                      {t(`statuses.${memory.status}`)}
                    </Badge>
                    {memory.pinned && (
                      <Badge size="xs" variant="light" color="blue">
                        {t("pinned")}
                      </Badge>
                    )}
                    <Text size="xs" c="dimmed">
                      {t("revision", { count: memory.revision })}
                    </Text>
                  </Group>
                  <Group gap={2} wrap="nowrap">
                    {memory.status === "pending" && (
                      <Button
                        size="compact-xs"
                        variant="light"
                        loading={pending === memory.id}
                        disabled={pending !== null}
                        onClick={() =>
                          void mutate(memory.id, async () => {
                            await client.agentMemory.update(
                              agentID,
                              memory.id,
                              { status: "active" },
                            );
                          })
                        }
                      >
                        {t("shared.approve")}
                      </Button>
                    )}
                    <ActionIcon
                      variant="subtle"
                      aria-label={t(memory.pinned ? "unpin" : "pin")}
                      loading={pending === memory.id}
                      disabled={pending !== null}
                      onClick={() =>
                        void mutate(memory.id, async () => {
                          await client.agentMemory.update(agentID, memory.id, {
                            pinned: !memory.pinned,
                          });
                        })
                      }
                    >
                      {memory.pinned ? (
                        <IconPinFilled size={16} aria-hidden />
                      ) : (
                        <IconPin size={16} aria-hidden />
                      )}
                    </ActionIcon>
                    <ActionIcon
                      variant="subtle"
                      aria-label={t("shared.edit")}
                      disabled={pending !== null}
                      onClick={() => openEdit(memory)}
                    >
                      <IconPencil size={16} aria-hidden />
                    </ActionIcon>
                    <ActionIcon
                      variant="subtle"
                      color="red"
                      aria-label={t("shared.delete")}
                      loading={pending === memory.id}
                      disabled={pending !== null}
                      onClick={() =>
                        void mutate(memory.id, async () => {
                          await client.agentMemory.remove(agentID, memory.id);
                        })
                      }
                    >
                      <IconTrash size={16} aria-hidden />
                    </ActionIcon>
                  </Group>
                </Group>
              </Stack>
            </Paper>
          ))}
        </Stack>
      )}
      <Modal
        closeButtonProps={{ "aria-label": tComponents("close") }}
        opened={editing !== null}
        onClose={() => setEditing(null)}
        title={t("shared.edit")}
        centered
      >
        {editing && (
          <Stack>
            {editError && <Alert color="red">{editError}</Alert>}
            <Textarea
              label={t("shared.text")}
              value={editText}
              onChange={(event) => setEditText(event.currentTarget.value)}
              maxLength={500}
              minRows={3}
              autosize
            />
            <Select
              label={t("shared.kind")}
              data={Memory.Kind.options.map((value) => ({
                value,
                label: t(`kinds.${value}`),
              }))}
              value={editKind}
              onChange={(value) => {
                if (value) setEditKind(Memory.Kind.parse(value));
              }}
              allowDeselect={false}
            />
            <Switch
              label={t("shared.pin")}
              checked={editPinned}
              onChange={(event) => setEditPinned(event.currentTarget.checked)}
            />
            <Group justify="flex-end" gap="xs">
              <Button
                variant="default"
                size="xs"
                onClick={() => setEditing(null)}
              >
                {t("shared.cancel")}
              </Button>
              <Button
                size="xs"
                loading={pending === editing.id}
                disabled={!editText.trim()}
                onClick={() => void saveEdit()}
              >
                {t("shared.save")}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </FormSection>
  );
}
