"use client";

import {
  Alert,
  Box,
  Button,
  Card,
  Group,
  PasswordInput,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import type { Secret } from "@xone/contracts/secret";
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
import { errorMessage, mapError } from "@/app/_lib/errors";
import type { Issues } from "@/app/_lib/issues";
import { invalidateEvent, Keys } from "@/app/_lib/keys";
import { useAction, useResource } from "@/app/_lib/use-request";
import { validateSecretPut } from "../_lib/secret-form";

const loadSecrets = () => client.secret.list();

function SecretForm({
  onStart,
  onSaved,
}: {
  onStart: () => void;
  onSaved: (name: string) => void;
}) {
  const t = useTranslations("Secrets");
  const tCommon = useTranslations("Common");
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [issues, setIssues] = useState<Issues>({});
  const [error, setError] = useState<string>();
  const formRef = useRef<HTMLFormElement>(null);
  const { pending, runDetailed } = useAction();

  function clearForm() {
    setName("");
    setValue("");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    onStart();
    setError(undefined);
    const found = validateSecretPut({ name, value });
    if ("issues" in found) {
      setIssues(found.issues);
      if (formRef.current) focusFirstInvalid(found.issues, formRef.current);
      return;
    }
    setIssues({});
    const result = await runDetailed(() =>
      client.secret.put(found.name, found.input),
    );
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
    onSaved(found.name);
  }

  function cancel() {
    clearForm();
    setIssues({});
    setError(undefined);
  }

  return (
    <form ref={formRef} onSubmit={submit} noValidate>
      <FormSection id="secret-form" title={t("form.title")}>
        <FieldIssueSummary issues={issues} id="secret-issues" />
        {error && (
          <Alert color="red" title={t("form.failed")} role="alert">
            {error}
          </Alert>
        )}
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
          <TextInput
            id={fieldAnchorId("name")}
            label={t("fields.name")}
            placeholder={t("namePlaceholder")}
            autoComplete="off"
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
            error={issues.name}
            disabled={pending}
            required
          />
          <PasswordInput
            id={fieldAnchorId("value")}
            label={t("fields.value")}
            description={t("valueHint")}
            autoComplete="new-password"
            value={value}
            onChange={(event) => setValue(event.currentTarget.value)}
            error={issues.value}
            disabled={pending}
            required
          />
        </SimpleGrid>
        <Group gap="sm">
          <Button type="submit" loading={pending}>
            {t("form.submit")}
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

function DeleteSecretModal({
  name,
  onDeleted,
  onClose,
}: {
  name: string;
  onDeleted: (name: string) => void;
  onClose: () => void;
}) {
  const t = useTranslations("Secrets");
  const [error, setError] = useState<string>();
  const { pending, runDetailed } = useAction();

  async function confirm() {
    setError(undefined);
    const result = await runDetailed(() => client.secret.remove(name));
    if ("failure" in result) {
      setError(mapError(result.failure).message);
      return false;
    }
    onDeleted(name);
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
        <Text size="sm">{t("delete.message", { name })}</Text>
        {error && (
          <Alert color="red" title={t("delete.failed")} role="alert">
            {error}
          </Alert>
        )}
      </Stack>
    </ConfirmModal>
  );
}

export function SecretsPage() {
  const t = useTranslations("Secrets");
  const tCommon = useTranslations("Common");
  const format = useFormatter();
  const resource = useResource<Secret.Metadata[]>(
    Keys.secret.list,
    loadSecrets,
  );
  const [notice, setNotice] = useState<string>();
  const [deleteTarget, setDeleteTarget] = useState<Secret.Metadata>();

  function handleSaved(name: string) {
    setNotice(t("notices.saved", { name }));
    invalidateEvent("secret.saved");
  }

  function handleDeleted(name: string) {
    setNotice(t("notices.deleted", { name }));
    invalidateEvent("secret.deleted");
  }

  function startDelete(secret: Secret.Metadata) {
    setNotice(undefined);
    setDeleteTarget(secret);
  }

  const columns: DataTableColumn<Secret.Metadata>[] = [
    {
      key: "name",
      header: t("list.name"),
      render: (secret) => (
        <Text size="sm" fw={500}>
          {secret.name}
        </Text>
      ),
    },
    {
      key: "updatedAt",
      header: t("list.updated"),
      render: (secret) => (
        <time dateTime={secret.updatedAt}>
          {format.dateTime(new Date(secret.updatedAt), {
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
      render: (secret) => (
        <Button
          type="button"
          size="xs"
          variant="subtle"
          color="red"
          aria-label={t("list.delete", { name: secret.name })}
          onClick={() => startDelete(secret)}
        >
          {tCommon("delete")}
        </Button>
      ),
    },
  ];

  const rows = resource.data ?? [];
  const loading = resource.data === undefined && resource.error === undefined;
  const loadError =
    resource.error === undefined ? undefined : errorMessage(resource.error);

  return (
    <PageContainer variant="full">
      <Stack gap="lg">
        <PageHeader title={t("title")} />
        {notice && (
          <Alert color="green" role="status">
            {notice}
          </Alert>
        )}
        <Card withBorder padding="md" radius="sm" w="100%">
          <Box maw={760} w="100%">
            <SecretForm
              onStart={() => setNotice(undefined)}
              onSaved={handleSaved}
            />
          </Box>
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
            getRowKey={(secret) => secret.name}
            loading={loading}
            error={loadError}
            onRetry={resource.reload}
            minWidth={480}
            empty={<EmptyState title={t("list.emptyTitle")} tone="global" />}
          />
        </Stack>
      </Stack>
      {deleteTarget && (
        <DeleteSecretModal
          key={deleteTarget.name}
          name={deleteTarget.name}
          onDeleted={handleDeleted}
          onClose={() => setDeleteTarget(undefined)}
        />
      )}
    </PageContainer>
  );
}
