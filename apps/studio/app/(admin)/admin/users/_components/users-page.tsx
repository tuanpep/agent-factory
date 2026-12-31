"use client";

import {
  Alert,
  Anchor,
  Avatar,
  Badge,
  Button,
  Group,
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

import { CopyButton } from "@/app/_components/copy-button";
import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { EmptyState } from "@/app/_components/empty-state";
import { ListToolbar } from "@/app/_components/list-toolbar";
import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { withQuery } from "@/app/_lib/list-search";
import { useResource } from "@/app/_lib/use-request";
import {
  filterUsers,
  parseUserListQuery,
  serializeUserListQuery,
  type UserListQuery,
} from "../_lib/list-query";

const loadUsers = () => client.user.list();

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
  const [issued, setIssued] = useState<{ name: string; link: string }>();
  const [resetting, setResetting] = useState<string>();
  const [resetError, setResetError] = useState<string>();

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

  async function resetLink(user: Auth.User) {
    setIssued(undefined);
    setResetError(undefined);
    setResetting(user.id);
    try {
      const result = await client.user.resetLink(user.id);
      setIssued({ name: user.name, link: result.link });
    } catch (cause) {
      setResetError(errorMessage(cause));
    } finally {
      setResetting(undefined);
    }
  }

  const columns: DataTableColumn<Auth.User>[] = [
    {
      key: "name",
      header: t("table.name"),
      render: (user) => (
        <Group gap="sm" wrap="nowrap">
          <Avatar name={user.name} color="initials" size={28} aria-hidden />
          <Stack gap={0}>
            <Anchor
              component={Link}
              href={`/admin/users/${user.id}`}
              size="sm"
              fw={600}
            >
              {user.name}
            </Anchor>
            <Text size="xs" c="dimmed">
              {user.email}
            </Text>
          </Stack>
        </Group>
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
            href={`/admin/users/${user.id}`}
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
            loading={resetting === user.id}
            aria-label={t("actions.resetPasswordFor", { name: user.name })}
            onClick={() => void resetLink(user)}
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
              href: "/admin/users/new",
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
              href="/admin/users/new"
              leftSection={<IconPlus size={16} aria-hidden />}
            >
              {t("create.title")}
            </Button>
          }
        />
        <Text c="dimmed">{t("intro")}</Text>
        {issued && (
          <Alert color="green" role="status">
            <Stack gap={4}>
              <Text size="sm">
                {t("notices.resetLink", { name: issued.name })}
              </Text>
              <Text
                size="sm"
                component="code"
                style={{ wordBreak: "break-all", userSelect: "all" }}
              >
                {issued.link}
              </Text>
              <CopyButton
                text={issued.link}
                label={t("actions.copyResetLink")}
              />
            </Stack>
          </Alert>
        )}
        {resetError && (
          <Alert color="red" role="alert">
            {resetError}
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
    </PageContainer>
  );
}
