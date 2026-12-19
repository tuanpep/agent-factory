"use client";

import {
  Alert,
  Badge,
  Button,
  Group,
  Select,
  Stack,
  Switch,
  Text,
  TextInput,
} from "@mantine/core";
import type { Auth } from "@xone/contracts/auth";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { EmptyState } from "@/app/_components/empty-state";
import { client } from "@/app/_lib/client";
import { errorMessage, mapError } from "@/app/_lib/errors";
import type { Issues } from "@/app/_lib/issues";
import { Keys } from "@/app/_lib/keys";
import { useAction, useResource } from "@/app/_lib/use-request";
import {
  updateUserChanged,
  validateUpdateUser,
  type UpdateUserForm,
} from "../_lib/user-forms";

const loadUsers = () => client.user.list();

export function UsersTable({
  onStart,
  onUpdated,
  onResetRequest,
}: {
  onStart: () => void;
  onUpdated: (name: string) => void;
  onResetRequest: (user: Auth.User) => void;
}) {
  const t = useTranslations("Users");
  const tCommon = useTranslations("Common");
  const resource = useResource<Auth.User[]>(Keys.user.list, loadUsers);
  const [editingID, setEditingID] = useState<string>();
  const [draft, setDraft] = useState<UpdateUserForm>();
  const [issues, setIssues] = useState<Issues>({});
  const [editError, setEditError] = useState<string>();
  const { pending, runDetailed } = useAction();

  const roleOptions = [
    { value: "admin", label: t("roles.admin") },
    { value: "contributor", label: t("roles.contributor") },
  ];

  function beginEdit(user: Auth.User) {
    setEditingID(user.id);
    setDraft({ name: user.name, role: user.role, disabled: user.disabled });
    setIssues({});
    setEditError(undefined);
  }

  function cancelEdit() {
    setEditingID(undefined);
    setDraft(undefined);
    setIssues({});
    setEditError(undefined);
  }

  async function saveEdit(user: Auth.User) {
    if (!draft) return;
    onStart();
    setEditError(undefined);
    const found = validateUpdateUser(draft);
    if ("issues" in found) {
      setIssues(found.issues);
      return;
    }
    setIssues({});
    const result = await runDetailed(() =>
      client.user.update(user.id, found.input),
    );
    if ("failure" in result) {
      const mapped = mapError(result.failure);
      setIssues(mapped.issues);
      setEditError(mapped.message);
      return;
    }
    const updatedName = found.input.name ?? draft.name;
    setEditingID(undefined);
    setDraft(undefined);
    setIssues({});
    setEditError(undefined);
    onUpdated(updatedName);
  }

  const columns: DataTableColumn<Auth.User>[] = [
    {
      key: "name",
      header: t("table.name"),
      render: (user) => {
        if (editingID === user.id && draft) {
          return (
            <TextInput
              aria-label={t("edit.name", { name: user.name })}
              value={draft.name}
              onChange={(event) =>
                setDraft({ ...draft, name: event.currentTarget.value })
              }
              error={issues.name}
              disabled={pending}
            />
          );
        }
        return (
          <Text size="sm" fw={500}>
            {user.name}
          </Text>
        );
      },
    },
    {
      key: "email",
      header: t("table.email"),
      render: (user) => (
        <Text size="sm" c="dimmed">
          {user.email}
        </Text>
      ),
    },
    {
      key: "role",
      header: t("table.role"),
      render: (user) => {
        if (editingID === user.id && draft) {
          return (
            <Select
              aria-label={t("edit.role", { name: user.name })}
              data={roleOptions}
              value={draft.role}
              onChange={(value) => setDraft({ ...draft, role: value ?? "" })}
              allowDeselect={false}
              error={issues.role}
              disabled={pending}
            />
          );
        }
        return t(`roles.${user.role}`);
      },
    },
    {
      key: "status",
      header: t("table.status"),
      render: (user) => {
        if (editingID === user.id && draft) {
          return (
            <Switch
              aria-label={t("edit.disabled", { name: user.name })}
              label={t("fields.disabled")}
              description={t("edit.disableHint")}
              checked={draft.disabled}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  disabled: event.currentTarget.checked,
                })
              }
              error={issues.disabled}
              disabled={pending}
            />
          );
        }
        return (
          <Badge
            variant="light"
            color={user.disabled ? "gray" : "green"}
            size="sm"
          >
            {t(user.disabled ? "status.disabled" : "status.active")}
          </Badge>
        );
      },
    },
    {
      key: "actions",
      header: t("table.actions"),
      align: "right",
      render: (user) => {
        if (editingID === user.id && draft) {
          const changed = updateUserChanged(user, draft);
          return (
            <Group gap="xs" justify="flex-end" wrap="nowrap">
              <Button
                type="button"
                size="xs"
                loading={pending}
                disabled={!changed || pending}
                aria-label={t("actions.saveUser", { name: user.name })}
                onClick={() => void saveEdit(user)}
              >
                {tCommon("save")}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="default"
                aria-label={t("actions.cancelEdit", { name: user.name })}
                onClick={cancelEdit}
                disabled={pending}
              >
                {tCommon("cancel")}
              </Button>
            </Group>
          );
        }
        return (
          <Group gap="xs" justify="flex-end" wrap="nowrap">
            <Button
              type="button"
              size="xs"
              variant="default"
              aria-label={t("actions.editUser", { name: user.name })}
              onClick={() => beginEdit(user)}
              disabled={editingID !== undefined}
            >
              {t("actions.edit")}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="subtle"
              aria-label={t("actions.resetPasswordFor", { name: user.name })}
              onClick={() => onResetRequest(user)}
              disabled={pending}
            >
              {t("actions.resetPassword")}
            </Button>
          </Group>
        );
      },
    },
  ];

  const rows = resource.data ?? [];
  const loading = resource.data === undefined && resource.error === undefined;
  const loadError =
    resource.error === undefined ? undefined : errorMessage(resource.error);

  return (
    <Stack gap="md">
      {editError && (
        <Alert color="red" title={t("edit.failed")} role="alert">
          {editError}
        </Alert>
      )}
      <DataTable
        ariaLabel={t("table.label")}
        columns={columns}
        rows={rows}
        getRowKey={(user) => user.id}
        loading={loading}
        error={loadError}
        onRetry={resource.reload}
        minWidth={760}
        empty={
          <EmptyState
            title={t("empty.title")}
            description={t("empty.description")}
          />
        }
      />
    </Stack>
  );
}
