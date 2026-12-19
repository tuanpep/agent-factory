"use client";

import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  PasswordInput,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
} from "@mantine/core";
import type { Auth } from "@xone/contracts/auth";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import { useRef, useState, type FormEvent } from "react";

import { ConfirmModal } from "@/app/_components/confirm-modal";
import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { EmptyState } from "@/app/_components/empty-state";
import {
  FieldIssueSummary,
  fieldAnchorId,
  focusFirstInvalid,
} from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { errorMessage, mapError } from "@/app/_lib/errors";
import type { Issues } from "@/app/_lib/issues";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import {
  updateUserChanged,
  validateCreateUser,
  validateResetPassword,
  validateUpdateUser,
  type UpdateUserForm,
} from "../_lib/user-forms";

const loadUsers = () => client.user.list();

function CreateUserCard({
  onStart,
  onCreated,
}: {
  onStart: () => void;
  onCreated: (name: string) => void;
}) {
  const t = useTranslations("Users");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState("contributor");
  const [password, setPassword] = useState("");
  const [issues, setIssues] = useState<Issues>({});
  const [error, setError] = useState<string>();
  const formRef = useRef<HTMLFormElement>(null);
  const { pending, runDetailed } = useAction();

  const roleOptions = [
    { value: "admin", label: t("roles.admin") },
    { value: "contributor", label: t("roles.contributor") },
  ];

  function clearForm() {
    setEmail("");
    setName("");
    setRole("contributor");
    setPassword("");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    onStart();
    setError(undefined);
    const found = validateCreateUser({ email, name, role, password });
    if ("issues" in found) {
      setIssues(found.issues);
      if (formRef.current) focusFirstInvalid(found.issues, formRef.current);
      return;
    }
    setIssues({});
    const result = await runDetailed(() => client.user.create(found.input));
    if ("failure" in result) {
      const mapped = mapError(result.failure);
      setIssues(mapped.issues);
      setError(mapped.message);
      if (formRef.current && Object.keys(mapped.issues).length > 0) {
        focusFirstInvalid(mapped.issues, formRef.current);
      }
      return;
    }
    clearForm();
    onCreated(found.input.name);
  }

  return (
    <Card withBorder padding="md" radius="sm" w="100%" maw={760}>
      <form ref={formRef} onSubmit={submit} noValidate>
        <FormSection id="create-user" title={t("create.title")}>
          <FieldIssueSummary issues={issues} id="create-user-issues" />
          {error && (
            <Alert color="red" title={t("create.failed")} role="alert">
              {error}
            </Alert>
          )}
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
            <TextInput
              id={fieldAnchorId("email")}
              label={t("fields.email")}
              type="email"
              autoComplete="off"
              value={email}
              onChange={(event) => setEmail(event.currentTarget.value)}
              error={issues.email}
              disabled={pending}
              required
            />
            <TextInput
              id={fieldAnchorId("name")}
              label={t("fields.name")}
              autoComplete="off"
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
              error={issues.name}
              disabled={pending}
              required
            />
            <Select
              id={fieldAnchorId("role")}
              label={t("fields.role")}
              data={roleOptions}
              value={role}
              onChange={(value) => setRole(value ?? "")}
              error={issues.role}
              allowDeselect={false}
              disabled={pending}
              required
            />
            <PasswordInput
              id={fieldAnchorId("password")}
              label={t("fields.password")}
              description={t("passwordHint")}
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.currentTarget.value)}
              error={issues.password}
              disabled={pending}
              required
            />
          </SimpleGrid>
          <Group gap="sm">
            <Button type="submit" loading={pending}>
              {t("create.submit")}
            </Button>
          </Group>
        </FormSection>
      </form>
    </Card>
  );
}

function ResetPasswordModal({
  user,
  onStart,
  onReset,
  onClose,
}: {
  user: Auth.User;
  onStart: () => void;
  onReset: (name: string) => void;
  onClose: () => void;
}) {
  const t = useTranslations("Users");
  const [password, setPassword] = useState("");
  const [issues, setIssues] = useState<Issues>({});
  const [error, setError] = useState<string>();
  const { pending, runDetailed } = useAction();

  function close() {
    setPassword("");
    setIssues({});
    setError(undefined);
    onClose();
  }

  async function confirm() {
    onStart();
    setError(undefined);
    const found = validateResetPassword({ password });
    if ("issues" in found) {
      setIssues(found.issues);
      focusFirstInvalid(found.issues, document, "reset-");
      return false;
    }
    setIssues({});
    const result = await runDetailed(() =>
      client.user.resetPassword(user.id, found.input),
    );
    if ("failure" in result) {
      const mapped = mapError(result.failure);
      setIssues(mapped.issues);
      setError(mapped.message);
      if (Object.keys(mapped.issues).length > 0) {
        focusFirstInvalid(mapped.issues, document, "reset-");
      }
      return false;
    }
    setPassword("");
    onReset(user.name);
    return undefined;
  }

  return (
    <ConfirmModal
      opened
      onClose={close}
      onConfirm={confirm}
      title={t("reset.title", { name: user.name })}
      confirmLabel={t("reset.confirm")}
      pending={pending}
    >
      <Stack gap="sm">
        <Text size="sm">{t("reset.message", { name: user.name })}</Text>
        <FieldIssueSummary
          issues={issues}
          id="reset-password-issues"
          anchorPrefix="reset-"
        />
        <PasswordInput
          id={fieldAnchorId("password", "reset-")}
          label={t("fields.password")}
          description={t("passwordHint")}
          autoComplete="new-password"
          value={password}
          onChange={(event) => setPassword(event.currentTarget.value)}
          error={issues.password}
          disabled={pending}
          required
        />
        {error && (
          <Alert color="red" title={t("reset.failed")} role="alert">
            {error}
          </Alert>
        )}
      </Stack>
    </ConfirmModal>
  );
}

function UsersTable({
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
  const resource = useResource<Auth.User[]>("user.list", loadUsers);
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
      focusFirstInvalid(found.issues, document, "edit-");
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
      if (Object.keys(mapped.issues).length > 0) {
        focusFirstInvalid(mapped.issues, document, "edit-");
      }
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
              id={fieldAnchorId("name", "edit-")}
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
              id={fieldAnchorId("role", "edit-")}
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
              id={fieldAnchorId("disabled", "edit-")}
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
      <FieldIssueSummary
        issues={issues}
        id="edit-user-issues"
        anchorPrefix="edit-"
      />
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

export function UsersPage() {
  const t = useTranslations("Users");
  const [notice, setNotice] = useState<string>();
  const [resetTarget, setResetTarget] = useState<Auth.User>();

  function handleCreated(name: string) {
    setNotice(t("notices.created", { name }));
    invalidate("user.list");
  }

  function handleUpdated(name: string) {
    setNotice(t("notices.updated", { name }));
    invalidate("user.list");
  }

  function handleReset(name: string) {
    setNotice(t("notices.passwordReset", { name }));
    invalidate("user.list");
  }

  function startReset(user: Auth.User) {
    setNotice(undefined);
    setResetTarget(user);
  }

  return (
    <PageContainer variant="full">
      <Stack gap="lg">
        <PageHeader title={t("title")} />
        {notice && (
          <Alert color="green" role="status">
            {notice}
          </Alert>
        )}
        <CreateUserCard
          onStart={() => setNotice(undefined)}
          onCreated={handleCreated}
        />
        <UsersTable
          onStart={() => setNotice(undefined)}
          onUpdated={handleUpdated}
          onResetRequest={startReset}
        />
      </Stack>
      {resetTarget && (
        <ResetPasswordModal
          key={resetTarget.id}
          user={resetTarget}
          onStart={() => setNotice(undefined)}
          onReset={handleReset}
          onClose={() => setResetTarget(undefined)}
        />
      )}
    </PageContainer>
  );
}
