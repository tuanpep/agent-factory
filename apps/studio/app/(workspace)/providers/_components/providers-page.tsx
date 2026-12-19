"use client";

import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  PasswordInput,
  Stack,
  TagsInput,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import type { Provider } from "@xone/contracts/provider";
import { PageHeader } from "@xone/ui/components/page-header";
import { useFormatter, useTranslations } from "next-intl";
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
import { mapError, type MappedError } from "@/app/_lib/errors";
import { issueAt, type Issues } from "@/app/_lib/issues";
import { invalidateEvent, Keys } from "@/app/_lib/keys";
import { useAction, useResource } from "@/app/_lib/use-request";
import {
  createProviderInput,
  updateProviderInput,
} from "../_lib/provider-form";

const loadProviders = () => client.provider.list();

function ProviderForm({
  editing,
  onStart,
  onSaved,
  onCancelEdit,
  onReload,
}: {
  editing?: Provider.Info;
  onStart: () => void;
  onSaved: (provider: Provider.Info, created: boolean) => void;
  onCancelEdit: () => void;
  onReload: () => void;
}) {
  const t = useTranslations("Providers");
  const tCommon = useTranslations("Common");
  const [name, setName] = useState(editing?.name ?? "");
  const [models, setModels] = useState<string[]>(editing?.models ?? []);
  const [baseUrl, setBaseUrl] = useState(editing?.baseUrl ?? "");
  const [apiKey, setApiKey] = useState("");
  const [issues, setIssues] = useState<Issues>({});
  const [error, setError] = useState<MappedError>();
  const formRef = useRef<HTMLFormElement>(null);
  const { pending, runDetailed } = useAction();

  function clearForm() {
    setName("");
    setModels([]);
    setBaseUrl("");
    setApiKey("");
  }

  function reject(next: Issues) {
    setIssues(next);
    if (formRef.current) focusFirstInvalid(next, formRef.current);
  }

  function fail(cause: unknown) {
    const mapped = mapError(cause);
    setIssues(mapped.issues);
    setError(mapped);
    if (formRef.current && Object.keys(mapped.issues).length > 0) {
      focusFirstInvalid(mapped.issues, formRef.current);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    onStart();
    setError(undefined);
    const form = { name, models, baseUrl, apiKey };
    if (editing) {
      const found = updateProviderInput(form);
      if ("issues" in found) {
        reject(found.issues);
        return;
      }
      setIssues({});
      const result = await runDetailed(() =>
        client.provider.update(editing.id, found.input),
      );
      if ("failure" in result) {
        fail(result.failure);
        return;
      }
      setApiKey("");
      onSaved(result.value, false);
      return;
    }
    const found = createProviderInput(form);
    if ("issues" in found) {
      reject(found.issues);
      return;
    }
    setIssues({});
    const result = await runDetailed(() => client.provider.create(found.input));
    if ("failure" in result) {
      fail(result.failure);
      return;
    }
    clearForm();
    onSaved(result.value, true);
  }

  function cancel() {
    clearForm();
    setIssues({});
    setError(undefined);
    onCancelEdit();
  }

  return (
    <form ref={formRef} onSubmit={submit} noValidate>
      <FormSection
        id="provider-form"
        title={t(editing ? "editTitle" : "createTitle")}
      >
        <FieldIssueSummary issues={issues} id="provider-issues" />
        {error && (
          <Alert color="red" title={t("failed")} role="alert">
            <Stack gap="sm">
              <Text size="sm">{error.message}</Text>
              {error.status === 409 && (
                <Button
                  type="button"
                  variant="default"
                  size="xs"
                  w="fit-content"
                  onClick={onReload}
                >
                  {t("reload")}
                </Button>
              )}
            </Stack>
          </Alert>
        )}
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
        <TagsInput
          id={fieldAnchorId("models")}
          label={t("fields.models")}
          description={t("modelsHint")}
          placeholder={t("modelsPlaceholder")}
          value={models}
          onChange={setModels}
          error={issueAt(issues, "models")}
          maxTags={100}
          disabled={pending}
          required
        />
        <TextInput
          id={fieldAnchorId("baseUrl")}
          label={t("fields.baseUrl")}
          description={t("baseUrlHint")}
          placeholder={t("baseUrlPlaceholder")}
          autoComplete="off"
          value={baseUrl}
          onChange={(event) => setBaseUrl(event.currentTarget.value)}
          error={issues.baseUrl}
          disabled={pending}
        />
        <PasswordInput
          id={fieldAnchorId("apiKey")}
          label={t("fields.apiKey")}
          description={editing ? t("apiKeyHintEdit") : t("apiKeyHintCreate")}
          placeholder={editing ? t("apiKeyPlaceholderEdit") : undefined}
          autoComplete="new-password"
          value={apiKey}
          onChange={(event) => setApiKey(event.currentTarget.value)}
          error={issues.apiKey}
          disabled={pending}
          required={!editing}
        />
        <Group gap="sm">
          <Button type="submit" loading={pending}>
            {t("save")}
          </Button>
          <Button
            type="button"
            variant="default"
            onClick={cancel}
            disabled={pending}
          >
            {tCommon("cancel")}
          </Button>
        </Group>
      </FormSection>
    </form>
  );
}

function DeleteProviderModal({
  provider,
  onDeleted,
  onClose,
}: {
  provider: Provider.Info;
  onDeleted: (provider: Provider.Info) => void;
  onClose: () => void;
}) {
  const t = useTranslations("Providers");
  const [error, setError] = useState<string>();
  const { pending, runDetailed } = useAction();

  async function confirm() {
    setError(undefined);
    const result = await runDetailed(() => client.provider.remove(provider.id));
    if ("failure" in result) {
      setError(mapError(result.failure).message);
      return false;
    }
    onDeleted(provider);
    return undefined;
  }

  return (
    <ConfirmModal
      opened
      onClose={onClose}
      onConfirm={confirm}
      title={t("delete.title")}
      confirmLabel={t("delete.confirm")}
      pending={pending}
    >
      <Stack gap="sm">
        <Text size="sm">{t("delete.message", { name: provider.name })}</Text>
        {error && (
          <Alert color="red" title={t("delete.failed")} role="alert">
            {error}
          </Alert>
        )}
      </Stack>
    </ConfirmModal>
  );
}

/** Admin CRUD for multi-model providers with write-only API keys. */
export function ProvidersPage() {
  const t = useTranslations("Providers");
  const tCommon = useTranslations("Common");
  const format = useFormatter();
  const resource = useResource<Provider.Info[]>(
    Keys.provider.list,
    loadProviders,
  );
  const [notice, setNotice] = useState<string>();
  const [editing, setEditing] = useState<Provider.Info>();
  const [deleteTarget, setDeleteTarget] = useState<Provider.Info>();

  function startEdit(provider: Provider.Info) {
    setNotice(undefined);
    setEditing(provider);
  }

  function handleSaved(provider: Provider.Info, created: boolean) {
    setNotice(
      t(created ? "notices.created" : "notices.updated", {
        name: provider.name,
      }),
    );
    if (!created) setEditing(undefined);
    invalidateEvent("provider.saved");
  }

  function startDelete(provider: Provider.Info) {
    setNotice(undefined);
    setDeleteTarget(provider);
  }

  function handleDeleted(provider: Provider.Info) {
    setNotice(t("notices.deleted", { name: provider.name }));
    setEditing((current) =>
      current?.id === provider.id ? undefined : current,
    );
    invalidateEvent("provider.deleted");
  }

  const columns: DataTableColumn<Provider.Info>[] = [
    {
      key: "name",
      header: t("list.name"),
      render: (provider) => (
        <Text size="sm" fw={500}>
          {provider.name}
        </Text>
      ),
    },
    {
      key: "models",
      header: t("list.models"),
      render: (provider) => (
        <Stack gap={2}>
          <Group gap="xs" wrap="nowrap">
            <Text size="sm" fw={500}>
              {provider.models[0] ?? ""}
            </Text>
            {provider.models.length > 0 && (
              <Badge variant="light" color="gray" size="xs">
                {t("list.defaultBadge")}
              </Badge>
            )}
          </Group>
          {provider.models.length > 1 && (
            <Text size="xs" c="dimmed">
              {provider.models.slice(1).join(", ")}
            </Text>
          )}
        </Stack>
      ),
    },
    {
      key: "baseUrl",
      header: t("list.baseUrl"),
      render: (provider) =>
        provider.baseUrl ? (
          <Text size="sm" style={{ wordBreak: "break-all" }}>
            {provider.baseUrl}
          </Text>
        ) : (
          <Text size="sm" c="dimmed">
            {t("list.defaultBaseUrl")}
          </Text>
        ),
    },
    {
      key: "createdAt",
      header: t("list.created"),
      render: (provider) => (
        <time dateTime={provider.createdAt}>
          {format.dateTime(new Date(provider.createdAt), {
            dateStyle: "medium",
            timeStyle: "short",
          })}
        </time>
      ),
    },
    {
      key: "updatedAt",
      header: t("list.updated"),
      render: (provider) => (
        <time dateTime={provider.updatedAt}>
          {format.dateTime(new Date(provider.updatedAt), {
            dateStyle: "medium",
            timeStyle: "short",
          })}
        </time>
      ),
    },
    {
      key: "actions",
      header: t("list.actions"),
      align: "right",
      render: (provider) => (
        <Group gap="xs" justify="flex-end" wrap="nowrap">
          <Button
            type="button"
            size="xs"
            variant="default"
            aria-label={t("list.edit", { name: provider.name })}
            onClick={() => startEdit(provider)}
            disabled={editing?.id === provider.id}
          >
            {t("list.editLabel")}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="subtle"
            color="red"
            aria-label={t("list.delete", { name: provider.name })}
            onClick={() => startDelete(provider)}
            disabled={editing?.id === provider.id}
          >
            {tCommon("delete")}
          </Button>
        </Group>
      ),
    },
  ];

  const rows = resource.data ?? [];
  const loading = resource.data === undefined && resource.error === undefined;
  const loadError =
    resource.error === undefined ? undefined : mapError(resource.error).message;

  return (
    <PageContainer variant="full">
      <Stack gap="lg">
        <PageHeader title={t("title")} />
        {notice && (
          <Alert color="green" role="status">
            {notice}
          </Alert>
        )}
        <Card withBorder padding="md" radius="sm" w="100%" maw={760}>
          <ProviderForm
            key={editing?.id ?? "new"}
            editing={editing}
            onStart={() => setNotice(undefined)}
            onSaved={handleSaved}
            onCancelEdit={() => setEditing(undefined)}
            onReload={resource.reload}
          />
        </Card>
        <Stack gap="sm">
          <Stack gap={4}>
            <Title order={2} size="h4">
              {t("list.title")}
            </Title>
            <Text size="sm" c="dimmed">
              {t("list.description")}
            </Text>
          </Stack>
          <DataTable
            ariaLabel={t("list.label")}
            columns={columns}
            rows={rows}
            getRowKey={(provider) => provider.id}
            loading={loading}
            error={loadError}
            onRetry={resource.reload}
            minWidth={820}
            empty={
              <EmptyState
                title={t("list.emptyTitle")}
                description={t("list.emptyDescription")}
              />
            }
          />
        </Stack>
      </Stack>
      {deleteTarget && (
        <DeleteProviderModal
          key={deleteTarget.id}
          provider={deleteTarget}
          onDeleted={handleDeleted}
          onClose={() => setDeleteTarget(undefined)}
        />
      )}
    </PageContainer>
  );
}
