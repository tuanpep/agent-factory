"use client";

import { Alert, Badge, Button, Group, Stack, Text } from "@mantine/core";
import type { Auth } from "@xone/contracts/auth";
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
import { tokenRowKey } from "../_lib/tokens";

const loadTokens = () => client.token.list();

function RevokeTokenModal({
  token,
  onRevoked,
  onClose,
}: {
  token: Auth.Token;
  onRevoked: (token: Auth.Token) => void;
  onClose: () => void;
}) {
  const t = useTranslations("Tokens");
  const [error, setError] = useState<string>();
  const { pending, runDetailed } = useAction();

  async function confirm() {
    setError(undefined);
    const result = await runDetailed(() => client.token.revoke(token.id));
    if ("failure" in result) {
      setError(mapError(result.failure).message);
      return false;
    }
    onRevoked(token);
    return undefined;
  }

  return (
    <ConfirmModal
      opened
      onClose={onClose}
      onConfirm={confirm}
      title={t("revoke.title")}
      confirmLabel={t("revoke.confirm")}
      pending={pending}
    >
      <Stack gap="sm">
        <Text size="sm">{t("revoke.message", { name: token.name })}</Text>
        {error && (
          <Alert color="red" title={t("revoke.failed")} role="alert">
            {error}
          </Alert>
        )}
      </Stack>
    </ConfirmModal>
  );
}

/** Personal access token metadata list. Raw tokens appear only when created. */
export function TokensPage() {
  const t = useTranslations("Tokens");
  const tShell = useTranslations("Shell");
  const format = useFormatter();
  const resource = useResource<Auth.Token[]>("token.list", loadTokens);
  const [notice, setNotice] = useState<string>();
  const [revokeTarget, setRevokeTarget] = useState<Auth.Token>();

  function handleRevoked(token: Auth.Token) {
    setNotice(t("notices.revoked", { name: token.name }));
    invalidate("token.list");
  }

  const timestamp = (value: string) => (
    <time dateTime={value}>
      {format.dateTime(new Date(value), {
        dateStyle: "medium",
        timeStyle: "short",
      })}
    </time>
  );

  const columns: DataTableColumn<Auth.Token>[] = [
    {
      key: "name",
      header: t("list.name"),
      render: (token) => (
        <Text size="sm" fw={500}>
          {token.name}
        </Text>
      ),
    },
    {
      key: "scopes",
      header: t("list.scopes"),
      render: (token) => (
        <Group gap={4} wrap="wrap">
          {token.scopes.map((scope) => (
            <Badge key={scope} variant="light" size="xs">
              {t(`scopes.${scope}`)}
            </Badge>
          ))}
        </Group>
      ),
    },
    {
      key: "createdAt",
      header: t("list.created"),
      render: (token) => timestamp(token.createdAt),
    },
    {
      key: "expiresAt",
      header: t("list.expires"),
      render: (token) => timestamp(token.expiresAt),
    },
    {
      key: "lastUsedAt",
      header: t("list.lastUsed"),
      render: (token) =>
        token.lastUsedAt ? (
          timestamp(token.lastUsedAt)
        ) : (
          <Text size="sm" c="dimmed">
            {t("list.never")}
          </Text>
        ),
    },
    {
      key: "actions",
      header: t("list.actions"),
      align: "right",
      render: (token) => (
        <Button
          type="button"
          size="xs"
          variant="subtle"
          color="red"
          aria-label={t("list.revoke", { name: token.name })}
          onClick={() => {
            setNotice(undefined);
            setRevokeTarget(token);
          }}
        >
          {t("list.revokeLabel")}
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
        <PageHeader
          title={tShell("accountSettings")}
          actions={
            <Button
              component={Link}
              href="/tokens/new"
              leftSection={<IconPlus size={16} aria-hidden />}
            >
              {t("create.title")}
            </Button>
          }
        />
        <AreaTabs area="account" active="/tokens" />
        {notice && (
          <Alert color="green" role="status">
            {notice}
          </Alert>
        )}
        <DataTable
          ariaLabel={t("list.label")}
          columns={columns}
          rows={rows}
          getRowKey={tokenRowKey}
          loading={loading}
          error={loadError}
          onRetry={resource.reload}
          minWidth={820}
          empty={
            <EmptyState
              title={t("list.emptyTitle")}
              action={{ label: t("create.title"), href: "/tokens/new" }}
            />
          }
        />
      </Stack>
      {revokeTarget && (
        <RevokeTokenModal
          key={revokeTarget.id}
          token={revokeTarget}
          onRevoked={handleRevoked}
          onClose={() => setRevokeTarget(undefined)}
        />
      )}
    </PageContainer>
  );
}
