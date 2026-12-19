"use client";

import {
  Alert,
  Anchor,
  Badge,
  Button,
  Group,
  PasswordInput,
  Stack,
  Text,
} from "@mantine/core";
import type { Auth } from "@xone/contracts/auth";
import { IconPlus } from "@tabler/icons-react";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo, useState } from "react";

import { ConfirmModal } from "@/app/_components/confirm-modal";
import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { EmptyState } from "@/app/_components/empty-state";
import {
  FieldIssueSummary,
  fieldAnchorId,
  focusFirstInvalid,
} from "@/app/_components/field-issue-summary";
import { ListToolbar } from "@/app/_components/list-toolbar";
import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { errorMessage, mapError } from "@/app/_lib/errors";
import type { Issues } from "@/app/_lib/issues";
import { withQuery } from "@/app/_lib/list-search";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import { validateResetPassword } from "../_lib/user-forms";
import {
  filterUsers,
  parseUserListQuery,
  serializeUserListQuery,
  type UserListQuery,
} from "../_lib/list-query";

const loadUsers = () => client.user.list();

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

/** P1 users catalog. Create and edit live on their own routes. */
export function UsersPage() {
  const t = useTranslations("Users");
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const params = useMemo(
    () => new URLSearchParams(searchParams.toString()),
    [searchParams],
  );
  const query = useMemo(() => parseUserListQuery(params), [params]);
  const resource = useResource<Auth.User[]>("user.list", loadUsers);
  const [notice, setNotice] = useState<string>();
  const [resetTarget, setResetTarget] = useState<Auth.User>();

  const replaceQuery = useCallback(
    (patch: Partial<UserListQuery>) => {
      router.replace(
        withQuery(pathname, serializeUserListQuery({ ...query, ...patch })),
        { scroll: false },
      );
    },
    [pathname, query, router],
  );

  const users = useMemo(() => resource.data ?? [], [resource.data]);
  const visible = useMemo(() => filterUsers(users, query), [users, query]);
  const filtersActive = Boolean(query.q?.trim());

  function handleReset(name: string) {
    setNotice(t("notices.passwordReset", { name }));
    invalidate("user.list");
  }

  const columns: DataTableColumn<Auth.User>[] = [
    {
      key: "name",
      header: t("table.name"),
      render: (user) => (
        <Anchor component={Link} href={`/users/${user.id}`} size="sm" fw={600}>
          {user.name}
        </Anchor>
      ),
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
      render: (user) => t(`roles.${user.role}`),
    },
    {
      key: "status",
      header: t("table.status"),
      render: (user) => (
        <Badge
          variant="light"
          color={user.disabled ? "gray" : "green"}
          size="sm"
        >
          {t(user.disabled ? "status.disabled" : "status.active")}
        </Badge>
      ),
    },
    {
      key: "actions",
      header: t("table.actions"),
      align: "right",
      render: (user) => (
        <Group gap="xs" justify="flex-end" wrap="nowrap">
          <Button
            component={Link}
            href={`/users/${user.id}`}
            size="xs"
            variant="default"
            aria-label={t("actions.editUser", { name: user.name })}
          >
            {t("actions.edit")}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="subtle"
            aria-label={t("actions.resetPasswordFor", { name: user.name })}
            onClick={() => {
              setNotice(undefined);
              setResetTarget(user);
            }}
          >
            {t("actions.resetPassword")}
          </Button>
        </Group>
      ),
    },
  ];

  const loading = resource.data === undefined && resource.error === undefined;
  const loadError =
    resource.error === undefined ? undefined : errorMessage(resource.error);
  const empty =
    visible.length === 0 && !loading && loadError === undefined
      ? filtersActive
        ? {
            title: t("empty.filteredTitle"),
            tone: "filtered" as const,
            onClearFilters: () => replaceQuery({ q: undefined }),
          }
        : {
            title: t("empty.title"),
            action: {
              label: t("create.title"),
              href: "/users/new",
              icon: <IconPlus size={16} aria-hidden />,
            },
          }
      : undefined;

  return (
    <PageContainer variant="full">
      <Stack gap="lg">
        <PageHeader
          title={t("title")}
          actions={
            <Button
              component={Link}
              href="/users/new"
              leftSection={<IconPlus size={16} aria-hidden />}
            >
              {t("create.title")}
            </Button>
          }
        />
        {notice && (
          <Alert color="green" role="status">
            {notice}
          </Alert>
        )}
        <ListToolbar
          searchLabel={t("searchLabel")}
          searchPlaceholder={t("searchPlaceholder")}
          searchValue={query.q ?? ""}
          onSearchChange={(value) =>
            replaceQuery({ q: value.trim() === "" ? undefined : value })
          }
          activeCount={filtersActive ? 1 : 0}
          onClear={() => replaceQuery({ q: undefined })}
        />
        <DataTable
          ariaLabel={t("table.label")}
          columns={columns}
          rows={visible}
          getRowKey={(user) => user.id}
          loading={loading}
          error={loadError}
          onRetry={resource.reload}
          minWidth={760}
          empty={
            empty ? (
              <EmptyState
                title={empty.title}
                tone={empty.tone}
                action={"action" in empty ? empty.action : undefined}
                onClearFilters={
                  "onClearFilters" in empty ? empty.onClearFilters : undefined
                }
              />
            ) : undefined
          }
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
