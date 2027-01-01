"use client";

import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  Group,
  Modal,
  Select,
  Skeleton,
  Stack,
  Switch,
  Text,
  Textarea,
  VisuallyHidden,
} from "@mantine/core";
import type { Agent } from "@xone/contracts/agent";
import type { Retention } from "@xone/contracts/retention";
import { Client } from "@xone/contracts/client";
import { Memory } from "@xone/contracts/memory";
import {
  IconDownload,
  IconHistory,
  IconPencil,
  IconPin,
  IconPinFilled,
  IconTrash,
} from "@tabler/icons-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { client } from "@/modules/auth/client";
import { errorMessage } from "../lib/format";
import { MemoryRuleNotice } from "./memory-rule-notice";

const ROWS = [0, 1, 2];

/** A change to an entry that moved on since this screen read it. */
const isStale = (cause: unknown) =>
  cause instanceof Client.Error &&
  cause.status === 409 &&
  cause.current !== undefined;

/** The signed-in user's saved and pending memories, loaded when opened, with edit, pin, history and export actions. */
export function MemoryPanel({ agents = [] }: { agents?: Agent.Summary[] }) {
  const t = useTranslations("Agent");
  const locale = useLocale();
  const [memories, setMemories] = useState<Memory.Info[]>([]);
  const [optedOut, setOptedOut] = useState(false);
  const [rule, setRule] = useState<Retention.MemoryRule>();
  const [runSessions, setRunSessions] = useState<Record<string, string | null>>(
    {},
  );
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<string | null>(null);
  const [savingPreferences, setSavingPreferences] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Memory.Info | null>(null);
  const [editText, setEditText] = useState("");
  const [editKind, setEditKind] = useState<Memory.Kind>("fact");
  const [editPinned, setEditPinned] = useState(false);
  const [editShareable, setEditShareable] = useState(false);
  const [confirmingPurge, setConfirmingPurge] = useState(false);
  const [purgingAll, setPurgingAll] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [history, setHistory] = useState<Memory.Info | null>(null);
  const [versions, setVersions] = useState<Memory.Info[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  useEffect(() => {
    // Without the rule the memories are still listed.
    void client.retention
      .memoryRule()
      .then(setRule)
      .catch(() => undefined);
    void Promise.all([client.memory.list(), client.memory.preferences()])
      .then(([loaded, preferences]) => {
        setMemories(loaded);
        setOptedOut(preferences.optedOut);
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

  const replace = (updated: Memory.Info) =>
    setMemories((current) =>
      current.map((memory) => (memory.id === updated.id ? updated : memory)),
    );

  /** Shows what is stored now, and returns it. */
  async function reload() {
    const loaded = await client.memory.list();
    setMemories(loaded);
    return loaded;
  }

  async function runAction(memoryID: string, work: () => Promise<void>) {
    setPending(memoryID);
    setError(null);
    await work().catch(async (cause: unknown) => {
      if (!isStale(cause)) return setError(errorMessage(cause));
      await reload().then(
        () => setError(t("memoryConflict")),
        (failure: unknown) => setError(errorMessage(failure)),
      );
    });
    setPending(null);
  }

  async function approve(memory: Memory.Info) {
    await runAction(memory.id, async () => {
      replace(
        await client.memory.approve(memory.id, {
          expectedRevision: memory.revision,
        }),
      );
    });
  }

  async function discard(memoryID: string) {
    await runAction(memoryID, async () => {
      await client.memory.discard(memoryID);
      setMemories((current) =>
        current.filter((memory) => memory.id !== memoryID),
      );
    });
  }

  async function forget(memoryID: string) {
    await runAction(memoryID, async () => {
      await client.memory.remove(memoryID);
      setMemories((current) =>
        current.filter((memory) => memory.id !== memoryID),
      );
    });
  }

  async function purge(memoryID: string) {
    await runAction(memoryID, async () => {
      await client.memory.remove(memoryID, { purge: true });
      setMemories((current) =>
        current.filter((memory) => memory.id !== memoryID),
      );
      setHistory(null);
    });
  }

  async function togglePin(memory: Memory.Info) {
    await runAction(memory.id, async () => {
      replace(
        await client.memory.update(memory.id, {
          pinned: !memory.pinned,
          expectedRevision: memory.revision,
        }),
      );
    });
  }

  async function purgeAll() {
    setPurgingAll(true);
    setError(null);
    await client.memory
      .purge()
      .then(() => setMemories([]))
      .catch((cause: unknown) => setError(errorMessage(cause)));
    setPurgingAll(false);
    setConfirmingPurge(false);
  }

  function openEdit(memory: Memory.Info) {
    setEditing(memory);
    setEditText(memory.text);
    setEditKind(memory.kind);
    setEditPinned(memory.pinned);
    setEditShareable(memory.shareable);
    setEditError(null);
  }

  async function saveEdit() {
    if (!editing || !editText.trim()) return;
    setSavingEdit(true);
    setEditError(null);
    const text = editText.trim();
    const changes = {
      ...(text === editing.text ? {} : { text }),
      ...(editKind === editing.kind ? {} : { kind: editKind }),
      ...(editPinned === editing.pinned ? {} : { pinned: editPinned }),
      ...(editShareable === editing.shareable
        ? {}
        : { shareable: editShareable }),
    };
    if (Object.keys(changes).length === 0) setEditing(null);
    else
      await client.memory
        .update(editing.id, {
          ...changes,
          expectedRevision: editing.revision,
        })
        .then((updated) => {
          replace(updated);
          setEditing(null);
        })
        .catch(async (cause: unknown) => {
          if (!isStale(cause)) return setEditError(errorMessage(cause));
          // Show the newer entry rather than overwrite it.
          await reload().then(
            (loaded) => {
              const latest = loaded.find((entry) => entry.id === editing.id);
              if (!latest) {
                setEditing(null);
                return setError(t("memoryConflict"));
              }
              openEdit(latest);
              setEditError(t("memoryConflict"));
            },
            (failure: unknown) => setEditError(errorMessage(failure)),
          );
        });
    setSavingEdit(false);
  }

  async function openHistory(memory: Memory.Info) {
    setHistory(memory);
    setVersions([]);
    setHistoryError(null);
    setHistoryLoading(true);
    await client.memory
      .versions(memory.id)
      .then(setVersions)
      .catch((cause: unknown) => setHistoryError(errorMessage(cause)));
    setHistoryLoading(false);
  }

  async function toggleOptOut(checked: boolean) {
    setSavingPreferences(true);
    setError(null);
    await client.memory
      .updatePreferences({ optedOut: checked })
      .then((preferences) => setOptedOut(preferences.optedOut))
      .catch((cause: unknown) => setError(errorMessage(cause)));
    setSavingPreferences(false);
  }

  async function exportMemories() {
    setExporting(true);
    setError(null);
    await client.memory
      .export()
      .then((data) => {
        const blob = new Blob([JSON.stringify(data, null, 2)], {
          type: "application/json",
        });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = `xone-memory-${data.exportedAt.slice(0, 10)}.json`;
        anchor.click();
        URL.revokeObjectURL(url);
      })
      .catch((cause: unknown) => setError(errorMessage(cause)));
    setExporting(false);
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

  const date = (value: string) => {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime())
      ? value
      : new Intl.DateTimeFormat(locale, {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(parsed);
  };

  const source = (memory: Memory.Info) => {
    const by = t(`memorySources.${memory.source.by}`);
    const parts = [by];
    if (memory.source.runID) parts.push(`run ${memory.source.runID}`);
    if (memory.source.callID)
      parts.push(t("memoryCall", { call: memory.source.callID }));
    return parts.join(" · ");
  };

  const actions = (memory: Memory.Info) => (
    <Group gap={2} wrap="nowrap">
      <ActionIcon
        variant="subtle"
        aria-label={t(memory.pinned ? "memoryUnpin" : "memoryPin")}
        loading={pending === memory.id}
        disabled={pending !== null}
        onClick={() => void togglePin(memory)}
      >
        {memory.pinned ? (
          <IconPinFilled size={16} aria-hidden />
        ) : (
          <IconPin size={16} aria-hidden />
        )}
      </ActionIcon>
      <ActionIcon
        variant="subtle"
        aria-label={t("memoryEdit")}
        disabled={pending !== null}
        onClick={() => openEdit(memory)}
      >
        <IconPencil size={16} aria-hidden />
      </ActionIcon>
      <ActionIcon
        variant="subtle"
        aria-label={t("memoryHistory")}
        disabled={pending !== null}
        onClick={() => void openHistory(memory)}
      >
        <IconHistory size={16} aria-hidden />
      </ActionIcon>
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
  );

  const pendingEntries = memories.filter(
    (memory) => memory.status === "pending",
  );
  const activeEntries = memories.filter(
    (memory) => memory.status !== "pending",
  );

  return (
    <Stack gap="sm">
      {rule && <MemoryRuleNotice rule={rule} agents={agents} />}
      <Group justify="space-between" align="flex-start" gap="sm" wrap="nowrap">
        <Switch
          size="sm"
          label={t("memoryOptOut")}
          description={t("memoryOptOutHint")}
          checked={optedOut}
          disabled={savingPreferences || loading}
          onChange={(event) => void toggleOptOut(event.currentTarget.checked)}
        />
        <Group gap={4} wrap="nowrap">
          <Button
            size="compact-xs"
            variant="default"
            leftSection={<IconDownload size={14} aria-hidden />}
            loading={exporting}
            disabled={loading}
            onClick={() => void exportMemories()}
          >
            {t("memoryExport")}
          </Button>
          <Button
            size="compact-xs"
            variant="light"
            color="red"
            disabled={loading || pending !== null}
            onClick={() => setConfirmingPurge(true)}
          >
            {t("memoryPurgeAll")}
          </Button>
        </Group>
      </Group>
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
                      <Group gap="xs" wrap="wrap" miw={0}>
                        <Badge size="xs" variant="light">
                          {t(`memoryKinds.${memory.kind}`)}
                        </Badge>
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
                      <Group gap={4} wrap="wrap">
                        <Button
                          size="compact-xs"
                          variant="light"
                          loading={pending === memory.id}
                          disabled={pending !== null}
                          onClick={() => void approve(memory)}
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
                        {actions(memory)}
                      </Group>
                    </Group>
                  </Stack>
                ))}
              </Stack>
            </Stack>
          )}
          {activeEntries.length > 0 && (
            <Stack
              gap="sm"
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
                  align="flex-start"
                >
                  <Stack gap={2} miw={0}>
                    <Text size="sm" style={{ overflowWrap: "anywhere" }}>
                      {memory.text}
                    </Text>
                    <Group gap={6} wrap="wrap">
                      <Badge size="xs" variant="light">
                        {t(`memoryKinds.${memory.kind}`)}
                      </Badge>
                      {memory.pinned && (
                        <Badge size="xs" variant="light" color="blue">
                          {t("memoryPinned")}
                        </Badge>
                      )}
                      {memory.topic && (
                        <Badge size="xs" variant="outline">
                          {memory.topic}
                        </Badge>
                      )}
                      {memory.expiresAt && (
                        <Text size="xs" c="dimmed">
                          {t("memoryExpires", { date: date(memory.expiresAt) })}
                        </Text>
                      )}
                      <Text size="xs" c="dimmed">
                        {label(memory.namespace)}
                      </Text>
                    </Group>
                    <Text size="xs" c="dimmed">
                      {source(memory)} ·{" "}
                      {t("memoryRevision", { revision: memory.revision })}
                    </Text>
                  </Stack>
                  {actions(memory)}
                </Group>
              ))}
            </Stack>
          )}
        </Stack>
      )}
      <Modal
        opened={editing !== null}
        onClose={() => setEditing(null)}
        title={t("memoryEdit")}
        centered
      >
        {editing && (
          <Stack>
            {editError && <Alert color="red">{editError}</Alert>}
            <Textarea
              label={t("memoryText")}
              value={editText}
              onChange={(event) => setEditText(event.currentTarget.value)}
              maxLength={500}
              minRows={3}
              autosize
            />
            <Select
              label={t("memoryKind")}
              value={editKind}
              onChange={(value) => {
                if (value) setEditKind(Memory.Kind.parse(value));
              }}
              data={Memory.Kind.options.map((value) => ({
                value,
                label: t(`memoryKinds.${value}`),
              }))}
              allowDeselect={false}
            />
            <Switch
              label={t("memoryPin")}
              checked={editPinned}
              onChange={(event) => setEditPinned(event.currentTarget.checked)}
            />
            <Switch
              label={t("memoryShareable")}
              description={t("memoryShareableHint")}
              checked={editShareable}
              onChange={(event) =>
                setEditShareable(event.currentTarget.checked)
              }
            />
            <Group justify="flex-end" gap="xs">
              <Button
                variant="default"
                size="xs"
                onClick={() => setEditing(null)}
              >
                {t("memoryCancel")}
              </Button>
              <Button
                size="xs"
                loading={savingEdit}
                disabled={!editText.trim()}
                onClick={() => void saveEdit()}
              >
                {t("memorySave")}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
      <Modal
        opened={confirmingPurge}
        onClose={() => setConfirmingPurge(false)}
        title={t("memoryPurgeAll")}
        centered
      >
        <Stack>
          <Text size="sm">{t("memoryPurgeAllBody")}</Text>
          <Group justify="flex-end" gap="xs">
            <Button
              variant="default"
              size="xs"
              onClick={() => setConfirmingPurge(false)}
            >
              {t("memoryCancel")}
            </Button>
            <Button
              color="red"
              size="xs"
              loading={purgingAll}
              onClick={() => void purgeAll()}
            >
              {t("memoryPurge")}
            </Button>
          </Group>
        </Stack>
      </Modal>
      <Modal
        opened={history !== null}
        onClose={() => setHistory(null)}
        title={t("memoryHistory")}
        centered
        size="lg"
      >
        {history && (
          <Stack>
            {historyError && <Alert color="red">{historyError}</Alert>}
            {historyLoading ? (
              <Skeleton height={48} radius="sm" />
            ) : versions.length === 0 ? (
              <Text size="sm" c="dimmed">
                {t("memoryVersionsEmpty")}
              </Text>
            ) : (
              <Stack
                gap="sm"
                component="ul"
                m={0}
                p={0}
                style={{ listStyle: "none" }}
              >
                {[...versions].reverse().map((version) => (
                  <Stack key={version.revision} component="li" gap={2}>
                    <Group gap={6} wrap="wrap">
                      <Badge size="xs" variant="light">
                        {t("memoryRevision", { revision: version.revision })}
                      </Badge>
                      <Badge size="xs" variant="outline">
                        {t(`memoryKinds.${version.kind}`)}
                      </Badge>
                      {version.pinned && (
                        <Badge size="xs" variant="light" color="blue">
                          {t("memoryPinned")}
                        </Badge>
                      )}
                      <Text size="xs" c="dimmed">
                        {date(version.updatedAt)}
                      </Text>
                    </Group>
                    <Text size="sm" style={{ overflowWrap: "anywhere" }}>
                      {version.text}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {source(version)}
                    </Text>
                  </Stack>
                ))}
              </Stack>
            )}
            <Group justify="space-between" gap="xs">
              <Button
                variant="light"
                color="red"
                size="xs"
                loading={pending === history.id}
                disabled={pending !== null}
                onClick={() => void purge(history.id)}
              >
                {t("memoryPurge")}
              </Button>
              <Button
                variant="default"
                size="xs"
                onClick={() => setHistory(null)}
              >
                {t("memoryCancel")}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}
