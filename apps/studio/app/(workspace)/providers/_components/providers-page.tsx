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

import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { EmptyState } from "@/app/_components/empty-state";
import { PageContainer } from "@/app/_components/page-container";
import { mapError } from "@/app/_lib/errors";
import { useProviders } from "../_lib/queries";
import { DeleteProviderModal } from "./delete-provider-modal";

/** P1 provider catalog. Create and edit live on their own routes. */
export function ProvidersPage() {
  const t = useTranslations("Providers");
  const tCommon = useTranslations("Common");
  const format = useFormatter();
  const resource = useProviders();
  const [notice, setNotice] = useState<string>();
  const [deleteTarget, setDeleteTarget] = useState<Provider.Info>();

  function handleDeleted(provider: Provider.Info) {
    setNotice(t("notices.deleted", { name: provider.name }));
  }

  const columns: DataTableColumn<Provider.Info>[] = [
    {
      key: "name",
      header: t("list.name"),
      render: (provider) => (
        <Anchor
          component={Link}
          href={`/providers/${provider.id}`}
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
            href={`/providers/${provider.id}`}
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
          title={t("title")}
          actions={
            <Button
              component={Link}
              href="/providers/new"
              leftSection={<IconPlus size={16} aria-hidden />}
            >
              {t("createTitle")}
            </Button>
          }
        />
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
              action={{ label: t("createTitle"), href: "/providers/new" }}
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
