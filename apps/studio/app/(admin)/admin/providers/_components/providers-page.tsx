"use client";

import {
  Alert,
  Anchor,
  Badge,
  Button,
  Group,
  Stack,
  Text,
} from "@mantine/core";
import type { Provider } from "@xone/contracts/provider";
import { IconPlus } from "@tabler/icons-react";
import { PageHeader } from "@xone/ui/components/page-header";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import { useState } from "react";

import { AreaTabs } from "@/app/_components/area-tabs";
import { ConfirmModal } from "@/app/_components/confirm-modal";
import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { EmptyState } from "@/app/_components/empty-state";
import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { mapError } from "@/app/_lib/errors";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";

const loadProviders = () => client.provider.list();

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

/** P1 provider catalog. Create and edit live on their own routes. */
export function ProvidersPage() {
  const t = useTranslations("Providers");
  const tShell = useTranslations("Shell");
  const tCommon = useTranslations("Common");
  const format = useFormatter();
  const resource = useResource<Provider.Info[]>("provider.list", loadProviders);
  const [notice, setNotice] = useState<string>();
  const [deleteTarget, setDeleteTarget] = useState<Provider.Info>();

  function handleDeleted(provider: Provider.Info) {
    setNotice(t("notices.deleted", { name: provider.name }));
    invalidate("provider.list");
  }

  const columns: DataTableColumn<Provider.Info>[] = [
    {
      key: "name",
      header: t("list.name"),
      render: (provider) => (
        <Anchor
          component={Link}
          href={`/admin/providers/${provider.id}`}
          size="sm"
          fw={600}
        >
          {provider.name}
        </Anchor>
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
            component={Link}
            href={`/admin/providers/${provider.id}`}
            size="xs"
            variant="default"
            aria-label={t("list.edit", { name: provider.name })}
          >
            {t("list.editLabel")}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="subtle"
            color="red"
            aria-label={t("list.delete", { name: provider.name })}
            onClick={() => {
              setNotice(undefined);
              setDeleteTarget(provider);
            }}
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
        <PageHeader
          title={tShell("areas.models")}
          actions={
            <Button
              component={Link}
              href="/admin/providers/new"
              leftSection={<IconPlus size={16} aria-hidden />}
            >
              {t("createTitle")}
            </Button>
          }
        />
        <AreaTabs area="models" active="/admin/providers" />
        <Text c="dimmed">{t("intro")}</Text>
        {notice && (
          <Alert color="green" role="status">
            {notice}
          </Alert>
        )}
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
              action={{ label: t("createTitle"), href: "/admin/providers/new" }}
            />
          }
        />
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
