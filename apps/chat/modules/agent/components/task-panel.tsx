"use client";

import {
  ActionIcon,
  Alert,
  Button,
  Group,
  Modal,
  Paper,
  ScrollArea,
  Select,
  Stack,
  Text,
  Textarea,
  TextInput,
  UnstyledButton,
} from "@mantine/core";
import { IconChevronDown, IconChevronRight, IconX } from "@tabler/icons-react";
import { Client } from "@xone/contracts/client";
import { TaskList } from "@xone/contracts/task-list";
import { TaskListView } from "@xone/ui/components/task-list";
import { useTaskList } from "@xone/ui/components/use-task-list";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { client } from "@/modules/auth/client";
import { errorMessage } from "../lib/format";

const load = async (sessionID: string) => client.session.tasks(sessionID);

const isEmpty = (list: TaskList.Info) =>
  !list.objective && list.items.length === 0;

/** The stored list a 409 answered with. */
function currentList(cause: unknown) {
  if (!(cause instanceof Client.Error) || cause.status !== 409) return;
  return TaskList.Info.safeParse(cause.current).data;
}

/** The conversation's task list above the composer. Nothing shows until there is one. */
export function TaskPanel({
  sessionID,
  live,
  refresh,
}: {
  sessionID: string;
  /** What the followed runs last reported. */
  live?: TaskList.Info;
  /** Changes when a run ends, to read the stored list again. */
  refresh: number;
}) {
  const t = useTranslations("Agent.tasks");
  const tasks = useTaskList({ sessionID, load, live, refresh });
  const [opened, setOpened] = useState(true);
  const [editing, setEditing] = useState<TaskList.Info>();
  const [clearing, setClearing] = useState<TaskList.Info>();
  const list = tasks.list && !isEmpty(tasks.list) ? tasks.list : undefined;
  const kept = list?.items.filter((item) => item.status !== "dropped") ?? [];

  const save = (input: TaskList.EditInput) =>
    client.session.saveTasks(sessionID, input).then(
      (saved) => {
        tasks.replace(saved);
        return { saved };
      },
      (cause: unknown) => {
        const current = currentList(cause);
        if (current) tasks.replace(current);
        return { current, error: errorMessage(cause) };
      },
    );

  return (
    <>
      {tasks.failed && !tasks.list && (
        <Group gap="xs" mb="xs" role="status">
          <Text size="sm">{t("loadFailed")}</Text>
          <Button variant="subtle" size="compact-sm" onClick={tasks.retry}>
            {t("retry")}
          </Button>
        </Group>
      )}
      {list && (
        <Paper
          component="section"
          aria-label={t("title")}
          withBorder
          p="xs"
          mb="xs"
          radius="md"
        >
          <Group gap="xs" justify="space-between">
            <UnstyledButton
              aria-expanded={opened}
              onClick={() => setOpened((value) => !value)}
            >
              <Group gap={4} wrap="nowrap">
                {opened ? (
                  <IconChevronDown size={16} aria-hidden />
                ) : (
                  <IconChevronRight size={16} aria-hidden />
                )}
                <Text size="sm" fw={600}>
                  {t("title")}
                </Text>
                {kept.length > 0 && (
                  <Text size="xs" c="dimmed">
                    {t("progress", {
                      done: kept.filter((item) => item.status === "done")
                        .length,
                      total: kept.length,
                    })}
                  </Text>
                )}
              </Group>
            </UnstyledButton>
            <Group gap={4}>
              <Button
                variant="subtle"
                size="compact-xs"
                onClick={() => setEditing(list)}
              >
                {t("edit")}
              </Button>
              <Button
                variant="subtle"
                color="gray"
                size="compact-xs"
                onClick={() => setClearing(list)}
              >
                {t("clear")}
              </Button>
            </Group>
          </Group>
          {opened && (
            <ScrollArea.Autosize mah="30vh" mt="xs">
              <TaskListView list={list} />
            </ScrollArea.Autosize>
          )}
        </Paper>
      )}
      {editing && (
        <TaskEditor
          initial={editing}
          save={save}
          onClose={() => setEditing(undefined)}
        />
      )}
      {clearing && (
        <ClearTasks
          initial={clearing}
          save={save}
          onClose={() => setClearing(undefined)}
        />
      )}
    </>
  );
}

type Save = (input: TaskList.EditInput) => Promise<{
  saved?: TaskList.Info;
  current?: TaskList.Info;
  error?: string;
}>;

function toDraft(list: TaskList.Info) {
  return {
    objective: list.objective,
    items: list.items.map((item, key) => ({ ...item, key })),
  };
}

/** Edits a copy of the list. Nothing that arrives while it is open changes what the person typed. */
function TaskEditor({
  initial,
  save,
  onClose,
}: {
  initial: TaskList.Info;
  save: Save;
  onClose: () => void;
}) {
  const t = useTranslations("Agent.tasks");
  const status = useTranslations("TaskList.status");
  const [draft, setDraft] = useState(() => toDraft(initial));
  const [revision, setRevision] = useState(initial.revision);
  const [conflict, setConflict] = useState<TaskList.Info>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const [dirty, setDirty] = useState(false);
  const nextKey = useRef(initial.items.length);

  function change(patch: Partial<typeof draft>) {
    setDirty(true);
    setDraft((value) => ({ ...value, ...patch }));
  }
  const changeItem = (
    key: number,
    patch: Partial<(typeof draft.items)[number]>,
  ) =>
    change({
      items: draft.items.map((item) =>
        item.key === key ? { ...item, ...patch } : item,
      ),
    });

  async function submit(base: number) {
    setPending(true);
    setError(undefined);
    const result = await save({
      objective: draft.objective.trim(),
      items: draft.items
        .filter((item) => item.text.trim())
        .map((item) => ({ text: item.text.trim(), status: item.status })),
      revision: base,
    });
    setPending(false);
    if (result.saved) return onClose();
    setConflict(result.current);
    if (!result.current) setError(result.error);
  }

  return (
    <Modal
      opened
      onClose={onClose}
      title={t("editTitle")}
      size="lg"
      centered
      // Typed text is only dropped when the person says so.
      closeOnClickOutside={!dirty}
      closeOnEscape={!dirty}
      closeButtonProps={{ "aria-label": t("cancel") }}
    >
      <Stack gap="sm">
        {conflict && (
          <Alert color="orange" title={t("changedTitle")} role="alert">
            <Stack gap="xs">
              <Text size="sm">{t("changedHint")}</Text>
              {isEmpty(conflict) ? (
                <Text size="sm" c="dimmed">
                  {t("cleared")}
                </Text>
              ) : (
                <ScrollArea.Autosize mah="25vh">
                  <TaskListView list={conflict} />
                </ScrollArea.Autosize>
              )}
              <Group gap="xs">
                <Button
                  size="xs"
                  loading={pending}
                  onClick={() => void submit(conflict.revision)}
                >
                  {t("saveMine")}
                </Button>
                <Button
                  size="xs"
                  variant="default"
                  disabled={pending}
                  onClick={() => {
                    setDraft(toDraft(conflict));
                    nextKey.current = conflict.items.length;
                    setRevision(conflict.revision);
                    setConflict(undefined);
                    setDirty(false);
                  }}
                >
                  {t("useCurrent")}
                </Button>
              </Group>
            </Stack>
          </Alert>
        )}
        <Textarea
          label={t("objective")}
          value={draft.objective}
          maxLength={TaskList.OBJECTIVE_CHARS}
          autosize
          minRows={2}
          maxRows={6}
          onChange={(event) => change({ objective: event.currentTarget.value })}
        />
        {draft.items.map((item, index) => (
          <Group key={item.key} gap="xs" wrap="nowrap">
            <TextInput
              aria-label={t("item", { number: index + 1 })}
              value={item.text}
              maxLength={TaskList.ITEM_CHARS}
              flex={1}
              onChange={(event) =>
                changeItem(item.key, { text: event.currentTarget.value })
              }
            />
            <Select
              aria-label={t("itemStatus", { number: index + 1 })}
              data={TaskList.Status.options.map((value) => ({
                value,
                label: status(value),
              }))}
              value={item.status}
              allowDeselect={false}
              w={130}
              onChange={(value) => {
                if (value)
                  changeItem(item.key, {
                    status: TaskList.Status.parse(value),
                  });
              }}
            />
            <ActionIcon
              variant="subtle"
              color="gray"
              aria-label={t("removeItem", { number: index + 1 })}
              onClick={() =>
                change({
                  items: draft.items.filter((other) => other.key !== item.key),
                })
              }
            >
              <IconX size={16} aria-hidden />
            </ActionIcon>
          </Group>
        ))}
        <Button
          variant="default"
          size="xs"
          w="fit-content"
          disabled={draft.items.length >= TaskList.MAX_ITEMS}
          onClick={() =>
            change({
              items: [
                ...draft.items,
                { key: nextKey.current++, text: "", status: "open" },
              ],
            })
          }
        >
          {t("addItem")}
        </Button>
        {error && (
          <Alert color="red" title={t("saveFailed")} role="alert">
            {error}
          </Alert>
        )}
        <Group justify="flex-end" gap="xs">
          <Button variant="default" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button
            loading={pending}
            disabled={!!conflict}
            onClick={() => void submit(revision)}
          >
            {t("save")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** Confirms against the list shown, so one that changed meanwhile is read before it is cleared. */
function ClearTasks({
  initial,
  save,
  onClose,
}: {
  initial: TaskList.Info;
  save: Save;
  onClose: () => void;
}) {
  const t = useTranslations("Agent.tasks");
  const [list, setList] = useState(initial);
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function confirm() {
    setPending(true);
    setError(undefined);
    const result = await save({
      objective: "",
      items: [],
      revision: list.revision,
    });
    setPending(false);
    if (result.saved || (result.current && isEmpty(result.current)))
      return onClose();
    if (!result.current) return setError(result.error);
    setList(result.current);
    setChanged(true);
  }

  return (
    <Modal
      opened
      onClose={onClose}
      title={t("clearTitle")}
      centered
      closeButtonProps={{ "aria-label": t("cancel") }}
    >
      <Stack gap="sm">
        {changed && (
          <Alert color="orange" title={t("changedTitle")} role="alert">
            {t("clearChanged")}
          </Alert>
        )}
        <ScrollArea.Autosize mah="30vh">
          <TaskListView list={list} />
        </ScrollArea.Autosize>
        {error && (
          <Alert color="red" title={t("saveFailed")} role="alert">
            {error}
          </Alert>
        )}
        <Group justify="flex-end" gap="xs">
          <Button variant="default" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button color="red" loading={pending} onClick={() => void confirm()}>
            {t("clearConfirm")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
