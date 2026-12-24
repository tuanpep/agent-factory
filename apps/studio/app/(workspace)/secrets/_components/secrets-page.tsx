"use client";

import { Alert, Button, Group, Stack, Text } from "@mantine/core";
import type { Secret } from "@xone/contracts/secret";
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
import { errorMessage, mapError } from "@/app/_lib/errors";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";

const loadSecrets = () => client.secret.list();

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

/** P1 secret metadata list. Values are write-only on `/secrets/new`. */
export function SecretsPage() {
  const t = useTranslations("Secrets");
  const tShell = useTranslations("Shell");
  const tCommon = useTranslations("Common");
  const format = useFormatter();
  const resource = useResource<Secret.Metadata[]>("secret.list", loadSecrets);
  const [notice, setNotice] = useState<string>();
  const [deleteTarget, setDeleteTarget] = useState<Secret.Metadata>();

  function handleDeleted(name: string) {
    setNotice(t("notices.deleted", { name }));
    invalidate("secret.list");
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
        <Group gap="xs" justify="flex-end" wrap="nowrap">
          <Button
            component={Link}
            href={`/secrets/new?name=${encodeURIComponent(secret.name)}`}
            size="xs"
            variant="default"
            aria-label={t("list.replace", { name: secret.name })}
          >
            {t("list.replaceLabel")}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="subtle"
            color="red"
            aria-label={t("list.delete", { name: secret.name })}
            onClick={() => {
              setNotice(undefined);
              setDeleteTarget(secret);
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
    resource.error === undefined ? undefined : errorMessage(resource.error);

  return (
    <PageContainer variant="full">
      <Stack gap="lg">
        <PageHeader
          title={tShell("accountSettings")}
          actions={
            <Button
              component={Link}
              href="/secrets/new"
              leftSection={<IconPlus size={16} aria-hidden />}
            >
              {t("form.title")}
            </Button>
          }
        />
        <AreaTabs area="account" active="/secrets" />
        {notice && (
          <Alert color="green" role="status">
            {notice}
          </Alert>
        )}
        <DataTable
          ariaLabel={t("list.label")}
          columns={columns}
          rows={rows}
          getRowKey={(secret) => secret.name}
          loading={loading}
          error={loadError}
          onRetry={resource.reload}
          minWidth={480}
          empty={
            <EmptyState
              title={t("list.emptyTitle")}
              action={{ label: t("form.title"), href: "/secrets/new" }}
            />
          }
        />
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
