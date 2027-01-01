"use client";

import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  List,
  Modal,
  Select,
  Stack,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import { useLocale, useTranslations } from "next-intl";
import { useState, type FormEvent, type ReactNode } from "react";

import {
  ApprovalBlockNote,
  useApprovalBlock,
} from "@/app/_components/approval-block";
import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { EmptyState } from "@/app/_components/empty-state";
import { FormSection } from "@/app/_components/form-section";
import { errorMessage, mapError } from "@/app/_lib/errors";
import { fieldLabel } from "@/app/_lib/issues";
import { useAction, useResource } from "@/app/_lib/use-request";

export type ChangeView = {
  id: string;
  baseVersion: number;
  revision: number;
  state: "open" | "submitted" | "approved" | "rejected" | "superseded";
  title: string;
  description: string;
  spec: unknown;
  authorID: string;
  authorName: string;
  review?: {
    id?: string;
    state: "pending" | "approved" | "rejected" | "superseded";
    revision?: number;
    note: string | null;
    decisionNote: string | null;
    reviewerName: string | null;
    submitterName: string;
  } | null;
  conflicts?: { path: (string | number)[]; message: string }[];
  updatedAt: string;
};

export type ChangeEdit = {
  spec: Record<string, unknown>;
  expectedRevision: number;
  title?: string;
  description?: string;
};

/** What one resource type brings: its calls, who may do what, and anything only it shows. */
export type ChangeAdapter<T extends ChangeView> = {
  cacheKey: string;
  list: () => Promise<T[]>;
  open: (input: {
    baseVersion: number;
    title?: string;
    description?: string;
  }) => Promise<T>;
  update: (change: T, input: ChangeEdit) => Promise<unknown>;
  submit: (change: T, note: string) => Promise<unknown>;
  approve: (change: T, note: string) => Promise<unknown>;
  reject: (change: T, note: string) => Promise<unknown>;
  rebase: (change: T) => Promise<unknown>;
  can: {
    edit: (change: T) => boolean;
    submit: (change: T) => boolean;
    rebase: (change: T) => boolean;
    decide: (change: T) => boolean;
  };
  /** True when the reader may look but change nothing. */
  readOnly?: boolean;
  /** The published versions a change may start from. Without options the number is typed. */
  base: { initial: number; options?: number[]; unavailable?: string };
  /** False when the description is part of the definition rather than a field of its own. */
  editsDescription?: boolean;
  /** Said above the actions, such as that the base is behind. */
  notice?: (change: T) => ReactNode;
  /** Shown with the chosen change, such as its diff and checks. */
  extra?: (change: T) => ReactNode;
};

const STATE_COLORS = {
  open: "gray",
  submitted: "blue",
  approved: "green",
  rejected: "red",
  superseded: "yellow",
} as const;

function formatDate(value: string, locale: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(date);
}

/** Open change requests and the one being looked at: the same list and review for every resource type. */
export function ChangeRequests<T extends ChangeView>({
  adapter,
  selectedID,
  onSelect,
}: {
  adapter: ChangeAdapter<T>;
  /** Controlled selection, for a type that keeps it in the URL. */
  selectedID?: string;
  onSelect?: (id: string) => void;
}) {
  const tComponents = useTranslations("Components");
  const t = useTranslations("Release.changes");
  const locale = useLocale();
  const changes = useResource(adapter.cacheKey, adapter.list);
  const [picked, setPicked] = useState<string>();
  const [opening, setOpening] = useState(false);
  const [editing, setEditing] = useState<T>();
  const [submitNote, setSubmitNote] = useState("");
  const [decisionNote, setDecisionNote] = useState("");
  const [failure, setFailure] = useState<string>();
  const action = useAction();
  const list = changes.data ?? [];
  const selected = list.find((entry) => entry.id === (picked ?? selectedID));
  const blocked = useApprovalBlock(
    selected?.state === "submitted" ? selected.review?.id : undefined,
  );
  const stale =
    selected?.review?.revision !== undefined &&
    selected.review.revision !== selected.revision;

  function select(id: string) {
    setPicked(id);
    setSubmitNote("");
    setDecisionNote("");
    setFailure(undefined);
    onSelect?.(id);
  }

  /** A refused write may mean the change moved on, so the list is read again either way. */
  async function run(task: () => Promise<unknown>) {
    setFailure(undefined);
    const done = await action.runDetailed(task);
    changes.reload();
    if ("failure" in done) {
      setFailure(mapError(done.failure).message);
      return false;
    }
    return true;
  }

  const columns: DataTableColumn<T>[] = [
    {
      key: "change",
      header: t("columns.change"),
      render: (row) => (
        <Stack gap={2}>
          <Button
            type="button"
            variant="subtle"
            size="sm"
            px={0}
            h="auto"
            w="fit-content"
            aria-label={t("selectLabel", { name: row.title || t("untitled") })}
            onClick={() => select(row.id)}
          >
            {row.title || t("untitled")}
          </Button>
          <Text size="xs" c="dimmed">
            {t("detailMeta", {
              name: row.authorName,
              version: row.baseVersion,
              value: row.revision,
            })}
          </Text>
        </Stack>
      ),
    },
    {
      key: "state",
      header: t("columns.state"),
      render: (row) => (
        <Badge variant="light" color={STATE_COLORS[row.state]}>
          {t(`states.${row.state}`)}
        </Badge>
      ),
    },
    {
      key: "updated",
      header: t("columns.updated"),
      render: (row) => (
        <Text size="sm" component="time" dateTime={row.updatedAt}>
          {formatDate(row.updatedAt, locale)}
        </Text>
      ),
    },
  ];

  return (
    <Stack gap="lg">
      <FormSection
        id="changes"
        title={t("listTitle")}
        description={t("description")}
      >
        {!adapter.readOnly && (
          <Group gap="sm">
            <Button
              type="button"
              variant="default"
              disabled={adapter.base.unavailable !== undefined}
              onClick={() => setOpening(true)}
            >
              {t("open")}
            </Button>
            {adapter.base.unavailable !== undefined && (
              <Text size="sm" c="dimmed">
                {adapter.base.unavailable}
              </Text>
            )}
          </Group>
        )}
        <DataTable
          caption={t("caption")}
          columns={columns}
          rows={list}
          getRowKey={(row) => row.id}
          loading={changes.data === undefined && changes.error === undefined}
          error={
            changes.error === undefined
              ? undefined
              : errorMessage(changes.error)
          }
          onRetry={changes.reload}
          minWidth={420}
          empty={
            <EmptyState
              title={t("emptyTitle")}
              description={t("emptyDescription")}
              tone="global"
            />
          }
        />
        {failure && !selected && (
          <Alert color="red" role="alert">
            {failure}
          </Alert>
        )}
      </FormSection>

      {selected && (
        <FormSection id="change-detail" title={t("detailTitle")}>
          <Stack gap="md">
            <Group gap="xs">
              <Text size="sm" fw={600}>
                {selected.title || t("untitled")}
              </Text>
              <Badge variant="light" color={STATE_COLORS[selected.state]}>
                {t(`states.${selected.state}`)}
              </Badge>
            </Group>
            <Text size="sm">{selected.description || t("noDescription")}</Text>
            {selected.review && (
              <Stack gap={2}>
                <Text size="sm">
                  {t(`reviewStates.${selected.review.state}`)}
                  {selected.review.revision !== undefined &&
                    ` · ${t("reviewRevision", { value: selected.review.revision })}`}
                </Text>
                {selected.review.submitterName && (
                  <Text size="xs" c="dimmed">
                    {t("submittedBy", { name: selected.review.submitterName })}
                  </Text>
                )}
                {selected.review.note && (
                  <Text size="sm">
                    {t("reviewNote", { value: selected.review.note })}
                  </Text>
                )}
                {selected.review.reviewerName && (
                  <Text size="xs" c="dimmed">
                    {t("reviewedBy", { name: selected.review.reviewerName })}
                  </Text>
                )}
                {selected.review.decisionNote && (
                  <Text size="sm">
                    {t("decisionNote", {
                      value: selected.review.decisionNote,
                    })}
                  </Text>
                )}
              </Stack>
            )}
            {stale && (
              <Alert color="yellow" role="status">
                {t("changedSinceReview")}
              </Alert>
            )}
            {adapter.notice?.(selected)}
            {selected.conflicts && selected.conflicts.length > 0 && (
              <Alert color="red" title={t("conflictsTitle")} role="alert">
                <List size="sm">
                  {selected.conflicts.map((conflict, index) => (
                    <List.Item key={index}>
                      {fieldLabel(conflict.path.map(String).join("."))}:{" "}
                      {conflict.message}
                    </List.Item>
                  ))}
                </List>
              </Alert>
            )}
            <Group gap="sm">
              {adapter.can.edit(selected) && (
                <Button
                  type="button"
                  variant="default"
                  size="xs"
                  onClick={() => {
                    setFailure(undefined);
                    setEditing(selected);
                  }}
                >
                  {t("edit.action")}
                </Button>
              )}
              {adapter.can.rebase(selected) && (
                <Button
                  type="button"
                  variant="default"
                  size="xs"
                  loading={action.pending}
                  onClick={() => void run(() => adapter.rebase(selected))}
                >
                  {t("rebase")}
                </Button>
              )}
            </Group>
            {adapter.extra?.(selected)}
            {failure && (
              <Alert color="red" role="alert">
                {failure}
              </Alert>
            )}
            {adapter.can.submit(selected) && (
              <Card withBorder padding="sm" radius="sm">
                <Stack gap="sm">
                  <Text size="sm" fw={600}>
                    {t("submitTitle")}
                  </Text>
                  <Textarea
                    label={t("note")}
                    value={submitNote}
                    onChange={(event) =>
                      setSubmitNote(event.currentTarget.value)
                    }
                    maxLength={500}
                    disabled={action.pending}
                  />
                  <Button
                    type="button"
                    w="fit-content"
                    loading={action.pending}
                    onClick={() =>
                      void run(() =>
                        adapter.submit(selected, submitNote.trim()),
                      ).then((ok) => ok && setSubmitNote(""))
                    }
                  >
                    {t("submit")}
                  </Button>
                </Stack>
              </Card>
            )}
            {selected.state === "submitted" && adapter.can.decide(selected) && (
              <Card withBorder padding="sm" radius="sm">
                <Stack gap="sm">
                  <Text size="sm" fw={600}>
                    {t("decisionTitle")}
                  </Text>
                  <Textarea
                    label={t("note")}
                    value={decisionNote}
                    onChange={(event) =>
                      setDecisionNote(event.currentTarget.value)
                    }
                    maxLength={500}
                    disabled={action.pending}
                  />
                  <Group gap="sm">
                    <Button
                      type="button"
                      color="green"
                      disabled={blocked !== undefined}
                      loading={action.pending}
                      onClick={() =>
                        void run(() =>
                          adapter.approve(selected, decisionNote.trim()),
                        ).then((ok) => ok && setDecisionNote(""))
                      }
                    >
                      {t("approve")}
                    </Button>
                    <Button
                      type="button"
                      color="red"
                      variant="default"
                      loading={action.pending}
                      onClick={() =>
                        void run(() =>
                          adapter.reject(selected, decisionNote.trim()),
                        ).then((ok) => ok && setDecisionNote(""))
                      }
                    >
                      {t("reject")}
                    </Button>
                  </Group>
                  <ApprovalBlockNote reason={blocked} />
                </Stack>
              </Card>
            )}
          </Stack>
        </FormSection>
      )}

      <Modal
        closeButtonProps={{ "aria-label": tComponents("close") }}
        opened={opening}
        onClose={() => setOpening(false)}
        title={t("openForm.heading")}
        centered
      >
        {opening && (
          <OpenForm
            base={adapter.base}
            open={adapter.open}
            onCancel={() => setOpening(false)}
            onOpened={(change) => {
              setOpening(false);
              select(change.id);
              changes.reload();
            }}
          />
        )}
      </Modal>
      <Modal
        closeButtonProps={{ "aria-label": tComponents("close") }}
        opened={editing !== undefined}
        onClose={() => setEditing(undefined)}
        title={t("edit.action")}
        centered
        size="lg"
      >
        {editing && (
          <EditForm
            change={editing}
            editsDescription={adapter.editsDescription ?? true}
            update={(input) => adapter.update(editing, input)}
            onCancel={() => setEditing(undefined)}
            onSaved={() => {
              setEditing(undefined);
              changes.reload();
            }}
            onFailed={changes.reload}
          />
        )}
      </Modal>
    </Stack>
  );
}

function OpenForm<T extends ChangeView>({
  base,
  open,
  onOpened,
  onCancel,
}: {
  base: ChangeAdapter<T>["base"];
  open: ChangeAdapter<T>["open"];
  onOpened: (change: T) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("Release.changes.openForm");
  const [version, setVersion] = useState(String(base.initial));
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [failure, setFailure] = useState<string>();
  const action = useAction();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    const baseVersion = Number(version);
    if (!Number.isInteger(baseVersion) || baseVersion < 1) {
      setFailure(t("invalidBase"));
      return;
    }
    setFailure(undefined);
    const done = await action.runDetailed(() =>
      open({
        baseVersion,
        ...(title.trim() ? { title: title.trim() } : {}),
        ...(description.trim() ? { description: description.trim() } : {}),
      }),
    );
    if ("failure" in done) {
      setFailure(mapError(done.failure).message);
      return;
    }
    onOpened(done.value);
  }

  return (
    <form onSubmit={submit} noValidate>
      <Stack gap="md">
        {base.options ? (
          <Select
            label={t("baseVersion")}
            data={base.options.map((entry) => ({
              value: String(entry),
              label: `v${entry}`,
            }))}
            value={version}
            onChange={(value) => value !== null && setVersion(value)}
            allowDeselect={false}
          />
        ) : (
          <TextInput
            label={t("baseVersion")}
            type="number"
            min={1}
            value={version}
            onChange={(event) => setVersion(event.currentTarget.value)}
          />
        )}
        <TextInput
          label={t("title")}
          value={title}
          onChange={(event) => setTitle(event.currentTarget.value)}
          autoComplete="off"
        />
        <Textarea
          label={t("description")}
          value={description}
          onChange={(event) => setDescription(event.currentTarget.value)}
        />
        {failure && (
          <Alert color="red" role="alert">
            {failure}
          </Alert>
        )}
        <Group justify="flex-end" gap="sm">
          <Button type="button" variant="default" onClick={onCancel}>
            {t("cancel")}
          </Button>
          <Button type="submit" loading={action.pending}>
            {t("submit")}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

function EditForm({
  change,
  editsDescription,
  update,
  onSaved,
  onCancel,
  onFailed,
}: {
  change: ChangeView;
  editsDescription: boolean;
  update: (input: ChangeEdit) => Promise<unknown>;
  onSaved: () => void;
  onCancel: () => void;
  onFailed: () => void;
}) {
  const t = useTranslations("Release.changes.edit");
  const [title, setTitle] = useState(change.title);
  const [description, setDescription] = useState(change.description);
  const [text, setText] = useState(JSON.stringify(change.spec, null, 2));
  const [failure, setFailure] = useState<string>();
  const action = useAction();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    const spec = parseObject(text);
    if (!spec) {
      setFailure(t("invalidSpec"));
      return;
    }
    setFailure(undefined);
    const done = await action.runDetailed(() =>
      update({
        spec,
        expectedRevision: change.revision,
        ...(title.trim() ? { title: title.trim() } : {}),
        ...(editsDescription && description.trim()
          ? { description: description.trim() }
          : {}),
      }),
    );
    if ("failure" in done) {
      setFailure(mapError(done.failure).message);
      onFailed();
      return;
    }
    onSaved();
  }

  return (
    <form onSubmit={submit} noValidate>
      <Stack gap="md">
        <TextInput
          label={t("titleField")}
          value={title}
          onChange={(event) => setTitle(event.currentTarget.value)}
          autoComplete="off"
        />
        {editsDescription && (
          <Textarea
            label={t("description")}
            value={description}
            onChange={(event) => setDescription(event.currentTarget.value)}
          />
        )}
        <Textarea
          label={t("spec")}
          description={t("specHint")}
          value={text}
          onChange={(event) => setText(event.currentTarget.value)}
          minRows={10}
          autosize
          maxRows={24}
          spellCheck={false}
          styles={{
            input: {
              fontFamily: "var(--mantine-font-family-monospace)",
              fontSize: "var(--mantine-font-size-xs)",
            },
          }}
        />
        {failure && (
          <Alert color="red" role="alert">
            {failure}
          </Alert>
        )}
        <Group justify="flex-end" gap="sm">
          <Button type="button" variant="default" onClick={onCancel}>
            {t("cancel")}
          </Button>
          <Button type="submit" loading={action.pending}>
            {t("submit")}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

function parseObject(text: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed !== null &&
      typeof parsed === "object" &&
      !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}
