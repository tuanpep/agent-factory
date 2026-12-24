"use client";

import { Alert, Badge, Button, Group, Stack, Text } from "@mantine/core";
import type { Connection } from "@xone/contracts/connection";
import type { Toolbox } from "@xone/contracts/toolbox";
import { IconPlus } from "@tabler/icons-react";
import { PageHeader } from "@xone/ui/components/page-header";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import { useState } from "react";

import { AreaTabs } from "@/app/_components/area-tabs";
import { useAuth } from "@/app/_components/auth/auth-context";
import { ConfirmModal } from "@/app/_components/confirm-modal";
import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { EmptyState } from "@/app/_components/empty-state";
import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { errorMessage, mapError } from "@/app/_lib/errors";
import { isAdmin } from "@/app/_lib/roles";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import { connectionApi } from "../_lib/connection-api";
import { navigateToAuthorization } from "../_lib/navigation";

const loadConnections = () => connectionApi.list();
const loadToolboxes = () => client.toolbox.list();

function DeleteConnectionModal({
  connection,
  name,
  onDeleted,
  onClose,
}: {
  connection: Connection.Metadata;
  name: string;
  onDeleted: (connection: Connection.Metadata) => void;
  onClose: () => void;
}) {
  const t = useTranslations("Connections");
  const [error, setError] = useState<string>();
  const { pending, runDetailed } = useAction();

  async function confirm() {
    setError(undefined);
    const result = await runDetailed(() => connectionApi.remove(connection.id));
    if ("failure" in result) {
      setError(mapError(result.failure).message);
      return false;
    }
    onDeleted(connection);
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

/** Personal connections for everyone and shared org connections for administrators. */
export function ConnectionsPage() {
  const t = useTranslations("Connections");
  const tShell = useTranslations("Shell");
  const tCommon = useTranslations("Common");
  const format = useFormatter();
  const { user } = useAuth();
  const admin = isAdmin(user);
  const resource = useResource<Connection.Metadata[]>(
    "connection.list",
    loadConnections,
  );
  const toolboxes = useResource<Toolbox.Summary[]>(
    "toolbox.list",
    loadToolboxes,
  );
  const [notice, setNotice] = useState<string>();
  const [actionError, setActionError] = useState<string>();
  const [deleteTarget, setDeleteTarget] = useState<Connection.Metadata>();
  const [authorizing, setAuthorizing] = useState<string>();

  const toolboxNames = new Map(
    (toolboxes.data ?? []).map((toolbox) => [toolbox.id, toolbox.name]),
  );
  const nameOf = (connection: Connection.Metadata) =>
    `${toolboxNames.get(connection.toolboxID) ?? connection.toolboxID} · ${connection.authSchemeID}`;

  function handleDeleted(connection: Connection.Metadata) {
    setNotice(t("notices.deleted", { name: nameOf(connection) }));
    invalidate("connection");
  }

  async function authorize(connection: Connection.Metadata) {
    setNotice(undefined);
    setActionError(undefined);
    setAuthorizing(connection.id);
    try {
      const started = await connectionApi.oauthStart({
        toolboxID: connection.toolboxID,
        authSchemeID: connection.authSchemeID,
        scope: connection.scope,
        connectionID: connection.id,
      });
      navigateToAuthorization(started.authorizationUrl);
    } catch (cause) {
      setActionError(mapError(cause).message);
    } finally {
      setAuthorizing(undefined);
    }
  }

  const canManage = (connection: Connection.Metadata) =>
    admin || (connection.ownerID !== null && connection.ownerID === user.id);

  const canAuthorize = (connection: Connection.Metadata) =>
    canManage(connection) &&
    !connection.disabled &&
    connection.fingerprint.type === "oauth2" &&
    connection.fingerprint.flow === "authorizationCode";

  const columns: DataTableColumn<Connection.Metadata>[] = [
    {
      key: "toolbox",
      header: t("columns.toolbox"),
      render: (connection) => (
        <Text size="sm" fw={500} style={{ overflowWrap: "anywhere" }}>
          {toolboxNames.get(connection.toolboxID) ?? connection.toolboxID}
        </Text>
      ),
    },
    {
      key: "scheme",
      header: t("columns.scheme"),
      render: (connection) => <Text size="sm">{connection.authSchemeID}</Text>,
    },
    {
      key: "type",
      header: t("columns.type"),
      render: (connection) => (
        <Stack gap={2}>
          <Badge variant="light" color="teal" size="xs" w="fit-content">
            {connection.fingerprint.type}
          </Badge>
          {connection.fingerprint.flow && (
            <Text size="xs" c="dimmed">
              {connection.fingerprint.flow}
            </Text>
          )}
        </Stack>
      ),
    },
    {
      key: "owner",
      header: t("columns.owner"),
      render: (connection) =>
        connection.ownerID === null ? (
          <Text size="sm">{t("list.org")}</Text>
        ) : connection.ownerID === user.id ? (
          <Text size="sm">{t("list.you")}</Text>
        ) : (
          <Text size="sm">{connection.ownerName ?? connection.ownerID}</Text>
        ),
    },
    {
      key: "status",
      header: t("columns.status"),
      render: (connection) => (
        <Badge
          variant="light"
          size="sm"
          color={
            connection.disabled
              ? "gray"
              : connection.status === "authorized"
                ? "green"
                : "yellow"
          }
        >
          {connection.disabled
            ? t("status.disabled")
            : connection.status === "authorized"
              ? t("status.authorized")
              : t("status.needsAuthorization")}
        </Badge>
      ),
    },
    {
      key: "scopes",
      header: t("columns.scopes"),
      render: (connection) =>
        connection.scopes.length > 0 ? (
          <Text size="sm">{connection.scopes.join(", ")}</Text>
        ) : (
          <Text size="sm" c="dimmed">
            {t("list.noScopes")}
          </Text>
        ),
    },
    {
      key: "updatedAt",
      header: t("columns.updated"),
      render: (connection) => (
        <time dateTime={connection.updatedAt}>
          {format.dateTime(new Date(connection.updatedAt), {
            dateStyle: "medium",
            timeStyle: "short",
          })}
        </time>
      ),
    },
    {
      key: "actions",
      header: t("columns.actions"),
      align: "right",
      render: (connection) => {
        const manage = canManage(connection);
        const authorizeReady = canAuthorize(connection);
        if (!manage && !authorizeReady)
          return (
            <Text size="sm" c="dimmed">
              {t("list.viewOnly")}
            </Text>
          );
        return (
          <Group gap="xs" justify="flex-end" wrap="nowrap">
            {authorizeReady && (
              <Button
                type="button"
                size="xs"
                variant="light"
                loading={authorizing === connection.id}
                aria-label={t("list.authorize", { name: nameOf(connection) })}
                onClick={() => void authorize(connection)}
              >
                {t("list.authorizeLabel")}
              </Button>
            )}
            {manage && (
              <>
                <Button
                  component={Link}
                  href={`/connections/${connection.id}`}
                  size="xs"
                  variant="default"
                  aria-label={t("list.edit", { name: nameOf(connection) })}
                >
                  {t("list.editLabel")}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="subtle"
                  color="red"
                  aria-label={t("list.delete", { name: nameOf(connection) })}
                  onClick={() => {
                    setNotice(undefined);
                    setDeleteTarget(connection);
                  }}
                >
                  {tCommon("delete")}
                </Button>
              </>
            )}
          </Group>
        );
      },
    },
  ];

  const rows = resource.data ?? [];
  const personal = rows.filter((connection) => connection.scope === "personal");
  const shared = rows.filter((connection) => connection.scope === "shared");
  const loading = resource.data === undefined && resource.error === undefined;
  const loadError =
    resource.error === undefined ? undefined : errorMessage(resource.error);

  const table = (
    tableRows: Connection.Metadata[],
    label: string,
    emptyTitle: string,
    emptyDescription: string,
  ) => (
    <DataTable
      ariaLabel={label}
      columns={columns}
      rows={tableRows}
      getRowKey={(connection) => connection.id}
      loading={loading}
      error={loadError}
      onRetry={resource.reload}
      minWidth={960}
      empty={
        <EmptyState
          title={emptyTitle}
          description={emptyDescription}
          action={{ label: t("new"), href: "/connections/new" }}
        />
      }
    />
  );

  return (
    <PageContainer variant="full">
      <Stack gap="xl">
        <PageHeader
          title={tShell("accountSettings")}
          actions={
            <Button
              component={Link}
              href="/connections/new"
              leftSection={<IconPlus size={16} aria-hidden />}
            >
              {t("new")}
            </Button>
          }
        />
        <AreaTabs area="account" active="/connections" />
        {notice && (
          <Alert color="green" role="status">
            {notice}
          </Alert>
        )}
        {actionError && (
          <Alert color="red" role="alert">
            {actionError}
          </Alert>
        )}
        <Stack gap="lg">
          <Text component="h2" size="h4" fw={600}>
            {t("list.personalTitle")}
          </Text>
          {table(
            personal,
            t("list.personalLabel"),
            t("list.emptyPersonalTitle"),
            t("list.emptyPersonalDescription"),
          )}
        </Stack>
        {admin && (
          <Stack gap="lg">
            <Text component="h2" size="h4" fw={600}>
              {t("list.sharedTitle")}
            </Text>
            {table(
              shared,
              t("list.sharedLabel"),
              t("list.emptySharedTitle"),
              t("list.emptySharedDescription"),
            )}
          </Stack>
        )}
      </Stack>
      {deleteTarget && (
        <DeleteConnectionModal
          key={deleteTarget.id}
          connection={deleteTarget}
          name={nameOf(deleteTarget)}
          onDeleted={handleDeleted}
          onClose={() => setDeleteTarget(undefined)}
        />
      )}
    </PageContainer>
  );
}
