"use client";

import {
  Alert,
  Badge,
  Button,
  Group,
  Stack,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { FormSection } from "@/app/_components/form-section";
import { errorMessage, mapError } from "@/app/_lib/errors";
import { canMaintainItem, type Maintainer } from "@/app/_lib/maintainers";
import { isAdmin, type RoleUser } from "@/app/_lib/roles";
import { useAction, useResource } from "@/app/_lib/use-request";

export type ChangeView = {
  id: string;
  baseVersion: number;
  revision: number;
  state: "open" | "submitted" | "approved" | "rejected" | "superseded";
  title: string;
  description: string;
  spec: unknown;
  hash: string;
  authorID: string;
  authorName: string;
  review?: {
    id: string;
    state: "pending" | "approved" | "rejected" | "superseded";
    revision: number;
    note: string | null;
    decisionNote: string | null;
    reviewerName: string | null;
    submitterName: string;
  } | null;
  conflicts?: { path: (string | number)[]; message: string }[];
  createdAt: string;
  updatedAt: string;
};

export type ChangeRequestsApi = {
  list: () => Promise<ChangeView[]>;
  open: (input: { baseVersion: number; title?: string; description?: string }) => Promise<ChangeView>;
  update: (changeID: string, input: Record<string, unknown>) => Promise<ChangeView>;
  submit: (changeID: string, input: { expectedRevision: number; note?: string }) => Promise<ChangeView>;
  approve: (changeID: string, input: { expectedRevision: number; note?: string }) => Promise<ChangeView>;
  reject: (changeID: string, input: { expectedRevision: number; note?: string }) => Promise<ChangeView>;
  rebase: (changeID: string, input: { expectedRevision: number }) => Promise<ChangeView>;
};

export function ChangeRequestsPanel({
  cacheKey,
  api,
  user,
  maintainers,
  defaultBaseVersion,
}: {
  cacheKey: string;
  api: ChangeRequestsApi;
  user: RoleUser;
  maintainers: readonly Maintainer[];
  defaultBaseVersion?: number;
}) {
  const t = useTranslations("Toolboxes.changes");
  const load = useCallback(() => api.list(), [api]);
  const changes = useResource(cacheKey, load);
  const [selectedID, setSelectedID] = useState<string>();
  const [openForm, setOpenForm] = useState(false);
  const [baseVersion, setBaseVersion] = useState(String(defaultBaseVersion ?? 1));
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editSpec, setEditSpec] = useState("");
  const [failure, setFailure] = useState<string>();
  const action = useAction();
  const list = changes.data ?? [];
  const selected = list.find((entry) => entry.id === selectedID);
  const canDecide = (change: ChangeView) =>
    isAdmin(user) || (canMaintainItem(user, maintainers) && change.authorID !== user.id);
  const canEdit = (change: ChangeView) =>
    change.authorID === user.id && change.state !== "approved" && change.state !== "superseded";
  const canRebase = (change: ChangeView) =>
    change.authorID === user.id || canMaintainItem(user, maintainers) || isAdmin(user);

  async function run(task: () => Promise<unknown>) {
    setFailure(undefined);
    const result = await action.runDetailed(task);
    if ("failure" in result) {
      setFailure(mapError(result.failure).message);
      return false;
    }
    changes.reload();
    return true;
  }

  function startEdit(change: ChangeView) {
    setEditing(true);
    setEditTitle(change.title);
    setEditDescription(change.description);
    setEditSpec(JSON.stringify(change.spec, null, 2));
    setFailure(undefined);
  }

  async function saveEdit(change: ChangeView) {
    let spec: Record<string, unknown>;
    try {
      const parsed = JSON.parse(editSpec) as unknown;
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid");
      spec = parsed as Record<string, unknown>;
    } catch {
      setFailure(t("edit.invalidSpec"));
      return;
    }
    const cleanTitle = editTitle.trim();
    const cleanDescription = editDescription.trim();
    const ok = await run(() =>
      api.update(change.id, {
        ...spec,
        expectedRevision: change.revision,
        ...(cleanTitle ? { title: cleanTitle } : {}),
        ...(cleanDescription ? { description: cleanDescription } : {}),
      }),
    );
    if (ok) setEditing(false);
  }

  const columns: DataTableColumn<ChangeView>[] = [
    {
      key: "title",
      header: t("columns.change"),
      render: (change) => (
        <Button
          type="button"
          variant="subtle"
          size="sm"
          px={0}
          aria-label={t("selectLabel", { name: change.title || t("untitled") })}
          onClick={() => {
            setSelectedID(change.id);
            setEditing(false);
            setFailure(undefined);
          }}
        >
          {change.title || t("untitled")}
        </Button>
      ),
    },
    { key: "base", header: t("columns.base"), render: (change) => `v${change.baseVersion}` },
    {
      key: "state",
      header: t("columns.state"),
      render: (change) => <Badge variant="light">{t(`states.${change.state}`)}</Badge>,
    },
    {
      key: "updated",
      header: t("columns.updated"),
      render: (change) => change.updatedAt,
    },
  ];

  return (
    <Stack gap="lg">
      <FormSection id="changes" title={t("listTitle")}>
        <Stack gap="sm">
          <Group justify="space-between" gap="sm" wrap="wrap">
            <Text size="sm" c="dimmed">
              {t("description")}
            </Text>
            <Button type="button" size="xs" onClick={() => setOpenForm((open) => !open)}>
              {t("open")}
            </Button>
          </Group>
          {openForm && (
            <Stack gap="sm">
              <TextInput
                label={t("openForm.baseVersion")}
                type="number"
                min={1}
                value={baseVersion}
                onChange={(event) => setBaseVersion(event.currentTarget.value)}
                maw={200}
              />
              <TextInput
                label={t("openForm.title")}
                value={title}
                onChange={(event) => setTitle(event.currentTarget.value)}
              />
              <Textarea
                label={t("openForm.description")}
                value={description}
                onChange={(event) => setDescription(event.currentTarget.value)}
              />
              <Group gap="sm">
                <Button
                  type="button"
                  size="xs"
                  loading={action.pending}
                  onClick={() => {
                    const version = Number(baseVersion);
                    if (!Number.isInteger(version) || version < 1) {
                      setFailure(t("openForm.baseVersion"));
                      return;
                    }
                    const cleanTitle = title.trim();
                    const cleanDescription = description.trim();
                    void run(() =>
                      api.open({
                        baseVersion: version,
                        ...(cleanTitle ? { title: cleanTitle } : {}),
                        ...(cleanDescription ? { description: cleanDescription } : {}),
                      }),
                    ).then((ok) => {
                      if (ok) {
                        setOpenForm(false);
                        setTitle("");
                        setDescription("");
                      }
                    });
                  }}
                >
                  {t("openForm.submit")}
                </Button>
                <Button type="button" size="xs" variant="default" onClick={() => setOpenForm(false)}>
                  {t("openForm.cancel")}
                </Button>
              </Group>
            </Stack>
          )}
          {changes.error !== undefined ? (
            <Alert color="red" role="alert">
              {errorMessage(changes.error)}
            </Alert>
          ) : list.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t("emptyDescription")}
            </Text>
          ) : (
            <DataTable
              caption={t("caption")}
              columns={columns}
              rows={list}
              getRowKey={(change) => change.id}
            />
          )}
          {failure && (
            <Text size="sm" c="red" role="alert">
              {failure}
            </Text>
          )}
        </Stack>
      </FormSection>
      {selected && (
        <FormSection id="change-detail" title={t("detailTitle")}>
          <Stack gap="sm">
            <Group gap="xs" wrap="wrap">
              <Badge variant="light">{t(`states.${selected.state}`)}</Badge>
              <Text size="sm">
                {t("detailMeta", {
                  name: selected.authorName,
                  version: selected.baseVersion,
                  value: selected.revision,
                })}
              </Text>
            </Group>
            <Text size="sm">{selected.description || t("noDescription")}</Text>
            {selected.review?.revision !== undefined &&
              selected.review.revision !== selected.revision && (
                <Alert color="yellow">{t("changedSinceReview")}</Alert>
              )}
            {selected.review && (
              <Stack gap="xs">
                <Text size="sm">
                  {t(`reviewStates.${selected.review.state}`)} ·{" "}
                  {t("reviewRevision", { value: selected.review.revision })}
                </Text>
                {selected.review.note && <Text size="sm">{selected.review.note}</Text>}
                {selected.review.decisionNote && (
                  <Text size="sm">{selected.review.decisionNote}</Text>
                )}
              </Stack>
            )}
            {selected.conflicts && selected.conflicts.length > 0 && (
              <Alert color="yellow" title={t("conflictsTitle")}>
                <Stack gap={4}>
                  {selected.conflicts.map((conflict, index) => (
                    <Text key={index} size="xs">
                      {conflict.path.join(".")}: {conflict.message}
                    </Text>
                  ))}
                </Stack>
              </Alert>
            )}
            {editing ? (
              <Stack gap="sm">
                <TextInput
                  label={t("edit.titleField")}
                  value={editTitle}
                  onChange={(event) => setEditTitle(event.currentTarget.value)}
                />
                <Textarea
                  label={t("edit.description")}
                  value={editDescription}
                  onChange={(event) => setEditDescription(event.currentTarget.value)}
                />
                <Textarea
                  label={t("edit.spec")}
                  description={t("edit.specHint")}
                  value={editSpec}
                  onChange={(event) => setEditSpec(event.currentTarget.value)}
                  autosize
                  minRows={6}
                />
                <Group gap="sm">
                  <Button
                    type="button"
                    size="xs"
                    loading={action.pending}
                    onClick={() => void saveEdit(selected)}
                  >
                    {t("edit.submit")}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="default"
                    onClick={() => setEditing(false)}
                  >
                    {t("edit.cancel")}
                  </Button>
                </Group>
              </Stack>
            ) : (
              <Stack gap="sm">
                <Textarea
                  label={t("note")}
                  value={note}
                  onChange={(event) => setNote(event.currentTarget.value)}
                />
                <Group gap="sm" wrap="wrap">
                  {canEdit(selected) && (
                    <Button type="button" size="xs" variant="default" onClick={() => startEdit(selected)}>
                      {t("edit.action")}
                    </Button>
                  )}
                  {canEdit(selected) &&
                    (selected.state !== "submitted" ||
                      selected.review?.revision !== selected.revision) && (
                    <Button
                      type="button"
                      size="xs"
                      loading={action.pending}
                      onClick={() => {
                        const clean = note.trim();
                        void run(() =>
                          api.submit(selected.id, {
                            expectedRevision: selected.revision,
                            ...(clean ? { note: clean } : {}),
                          }),
                        );
                      }}
                    >
                      {t("submit")}
                    </Button>
                  )}
                  {canRebase(selected) && selected.state !== "approved" && selected.state !== "superseded" && (
                    <Button
                      type="button"
                      size="xs"
                      variant="default"
                      loading={action.pending}
                      onClick={() =>
                        void run(() => api.rebase(selected.id, { expectedRevision: selected.revision }))
                      }
                    >
                      {t("rebase")}
                    </Button>
                  )}
                  {canDecide(selected) && selected.state === "submitted" && (
                    <>
                      <Button
                        type="button"
                        size="xs"
                        color="green"
                        loading={action.pending}
                        onClick={() => {
                          const clean = note.trim();
                          void run(() =>
                            api.approve(selected.id, {
                              expectedRevision: selected.revision,
                              ...(clean ? { note: clean } : {}),
                            }),
                          );
                        }}
                      >
                        {t("approve")}
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        color="red"
                        loading={action.pending}
                        onClick={() => {
                          const clean = note.trim();
                          void run(() =>
                            api.reject(selected.id, {
                              expectedRevision: selected.revision,
                              ...(clean ? { note: clean } : {}),
                            }),
                          );
                        }}
                      >
                        {t("reject")}
                      </Button>
                    </>
                  )}
                </Group>
              </Stack>
            )}
          </Stack>
        </FormSection>
      )}
    </Stack>
  );
}
