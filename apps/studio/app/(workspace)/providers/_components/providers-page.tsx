"use client";

import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import type { Provider } from "@xone/contracts/provider";
import { PageHeader } from "@xone/ui/components/page-header";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";

import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { EmptyState } from "@/app/_components/empty-state";
import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { mapError } from "@/app/_lib/errors";
import { invalidateEvent, Keys } from "@/app/_lib/keys";
import { useResource } from "@/app/_lib/use-request";
import { DeleteProviderModal } from "./delete-provider-modal";
import { ProviderForm } from "./provider-form";

const loadProviders = () => client.provider.list();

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
