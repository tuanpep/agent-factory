"use client";

import { Alert, Badge, Button, Stack, Text } from "@mantine/core";
import type { Auth } from "@xone/contracts/auth";
import { IconLogout } from "@tabler/icons-react";
import { PageHeader } from "@xone/ui/components/page-header";
import { useFormatter, useTranslations } from "next-intl";
import { useMemo, useState } from "react";

import { AreaTabs } from "@/app/_components/area-tabs";
import { ConfirmModal } from "@/app/_components/confirm-modal";
import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { EmptyState } from "@/app/_components/empty-state";
import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { errorMessage, mapError } from "@/app/_lib/errors";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import {
  otherSessions,
  sessionDevice,
  sessionIp,
  sessionRowKey,
} from "../_lib/sessions";

const loadSessions = () => client.auth.sessions();

function RevokeSessionModal({
  session,
  onRevoked,
  onClose,
}: {
  session: Auth.Session;
  onRevoked: () => void;
  onClose: () => void;
}) {
  const t = useTranslations("Sessions");
  const [error, setError] = useState<string>();
  const { pending, runDetailed } = useAction();

  async function confirm() {
    setError(undefined);
    const result = await runDetailed(() =>
      client.auth.revokeSession(session.id),
    );
    if ("failure" in result) {
      setError(mapError(result.failure).message);
      return false;
    }
    onRevoked();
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
        <Text size="sm">{t("revoke.message")}</Text>
        {error && (
          <Alert color="red" title={t("revoke.failed")} role="alert">
            {error}
          </Alert>
        )}
      </Stack>
    </ConfirmModal>
  );
}

function RevokeOthersModal({
  count,
  onRevoked,
  onClose,
}: {
  count: number;
  onRevoked: () => void;
  onClose: () => void;
}) {
  const t = useTranslations("Sessions");
  const [error, setError] = useState<string>();
  const { pending, runDetailed } = useAction();

  async function confirm() {
    setError(undefined);
    const result = await runDetailed(() => client.auth.revokeOtherSessions());
    if ("failure" in result) {
      setError(mapError(result.failure).message);
      return false;
    }
    onRevoked();
    return undefined;
  }

  return (
    <ConfirmModal
      opened
      onClose={onClose}
      onConfirm={confirm}
      title={t("revokeOthers.title")}
      confirmLabel={t("revokeOthers.confirm")}
      pending={pending}
    >
      <Stack gap="sm">
        <Text size="sm">{t("revokeOthers.message", { count })}</Text>
        {error && (
          <Alert color="red" title={t("revokeOthers.failed")} role="alert">
            {error}
          </Alert>
        )}
      </Stack>
    </ConfirmModal>
  );
}

/** Active session list with per-session revoke and sign out everywhere else. */
export function SessionsPage() {
  const t = useTranslations("Sessions");
  const tShell = useTranslations("Shell");
  const format = useFormatter();
  const resource = useResource<Auth.Session[]>("auth.sessions", loadSessions);
  const [notice, setNotice] = useState<string>();
  const [revokeTarget, setRevokeTarget] = useState<Auth.Session>();
  const [revokingOthers, setRevokingOthers] = useState(false);

  const sessions = useMemo(() => resource.data ?? [], [resource.data]);
  const others = useMemo(() => otherSessions(sessions), [sessions]);

  function handleRevoked() {
    setNotice(t("notices.revoked"));
    invalidate("auth.sessions");
  }

  function handleRevokedOthers() {
    setNotice(t("notices.revokedOthers"));
    invalidate("auth.sessions");
  }

  const columns: DataTableColumn<Auth.Session>[] = [
    {
      key: "device",
      header: t("table.device"),
      render: (session) => (
        <Stack gap={2}>
          <Text size="sm" style={{ wordBreak: "break-word" }}>
            {sessionDevice(session, t("unknown"))}
          </Text>
          {session.current && (
            <Badge variant="light" color="blue" size="xs" w="fit-content">
              {t("current")}
            </Badge>
          )}
        </Stack>
      ),
    },
    {
      key: "ip",
      header: t("table.ip"),
      render: (session) => (
        <Text size="sm">{sessionIp(session, t("unknown"))}</Text>
      ),
    },
    {
      key: "createdAt",
      header: t("table.created"),
      render: (session) => (
        <time dateTime={session.createdAt}>
          {format.dateTime(new Date(session.createdAt), {
            dateStyle: "medium",
            timeStyle: "short",
          })}
        </time>
      ),
    },
    {
      key: "lastSeenAt",
      header: t("table.lastSeen"),
      render: (session) => (
        <time dateTime={session.lastSeenAt}>
          {format.dateTime(new Date(session.lastSeenAt), {
            dateStyle: "medium",
            timeStyle: "short",
          })}
        </time>
      ),
    },
    {
      key: "expiresAt",
      header: t("table.expires"),
      render: (session) => (
        <time dateTime={session.expiresAt}>
          {format.dateTime(new Date(session.expiresAt), {
            dateStyle: "medium",
            timeStyle: "short",
          })}
        </time>
      ),
    },
    {
      key: "actions",
      header: t("table.actions"),
      align: "right",
      render: (session) =>
        session.current ? null : (
          <Button
            type="button"
            size="xs"
            variant="subtle"
            color="red"
            aria-label={t("revoke.actionFor", {
              name: sessionDevice(session, t("unknown")),
            })}
            onClick={() => {
              setNotice(undefined);
              setRevokeTarget(session);
            }}
          >
            {t("revoke.action")}
          </Button>
        ),
    },
  ];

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
              type="button"
              variant="default"
              leftSection={<IconLogout size={16} aria-hidden />}
              disabled={loading || others.length === 0}
              onClick={() => {
                setNotice(undefined);
                setRevokingOthers(true);
              }}
            >
              {t("revokeOthers.trigger")}
            </Button>
          }
        />
        <AreaTabs area="account" active="/sessions" />
        {notice && (
          <Alert color="green" role="status">
            {notice}
          </Alert>
        )}
        <DataTable
          ariaLabel={t("table.label")}
          columns={columns}
          rows={sessions}
          getRowKey={sessionRowKey}
          loading={loading}
          error={loadError}
          onRetry={resource.reload}
          minWidth={860}
          empty={
            <EmptyState
              title={t("empty.title")}
              description={t("empty.description")}
            />
          }
        />
      </Stack>
      {revokeTarget && (
        <RevokeSessionModal
          key={revokeTarget.id}
          session={revokeTarget}
          onRevoked={handleRevoked}
          onClose={() => setRevokeTarget(undefined)}
        />
      )}
      {revokingOthers && (
        <RevokeOthersModal
          count={others.length}
          onRevoked={handleRevokedOthers}
          onClose={() => setRevokingOthers(false)}
        />
      )}
    </PageContainer>
  );
}
