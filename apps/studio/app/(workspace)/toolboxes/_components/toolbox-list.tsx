"use client";

import {
  Alert,
  Anchor,
  Badge,
  Button,
  Group,
  Select,
  Stack,
  Text,
} from "@mantine/core";
import { IconPlus } from "@tabler/icons-react";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";

import { useAuth } from "@/app/_components/auth/auth-context";
import { ConfirmModal } from "@/app/_components/confirm-modal";
import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { ListPage } from "@/app/_components/list-page";
import { ListToolbar } from "@/app/_components/list-toolbar";
import { StatusBadge } from "@/app/_components/status-badge";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { withQuery } from "@/app/_lib/list-search";
import { canManageToolbox } from "@/app/_lib/roles";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import {
  activeFilterCount,
  EMPTY_TOOLBOX_LIST_QUERY,
  filterToolboxes,
  NONE_OWNER,
  parseToolboxListQuery,
  toToolboxListSearch,
  type ToolboxListQuery,
} from "../_lib/list-query";

const loadToolboxes = () => client.toolbox.list();

function formatDate(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export function ToolboxList() {
  const t = useTranslations("Toolboxes");
  const tActions = useTranslations("Toolboxes.actions");
  const locale = useLocale();
  const { user } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchString = searchParams.toString();
  const query = useMemo(
    () => parseToolboxListQuery(new URLSearchParams(searchString)),
    [searchString],
  );
  const resource = useResource("toolbox.list", loadToolboxes);
  const data = resource.data;
  const [deleteTarget, setDeleteTarget] = useState<Toolbox.Summary>();
  const [deleteError, setDeleteError] = useState<string>();
  const deleteAction = useAction();

  function update(patch: Partial<ToolboxListQuery>) {
    const next = { ...query, ...patch };
    router.replace(withQuery(pathname, toToolboxListSearch(next)), {
      scroll: false,
    });
  }

  function clearAll() {
    router.replace(
      withQuery(pathname, toToolboxListSearch(EMPTY_TOOLBOX_LIST_QUERY)),
      {
        scroll: false,
      },
    );
  }

  const ownerOptions = useMemo(() => {
    const options = new Map<string, string>();
    for (const item of data ?? []) {
      const value = item.ownerID ?? NONE_OWNER;
      options.set(
        value,
        item.ownerID === null
          ? t("list.ownerNone")
          : (item.ownerName ?? item.ownerID),
      );
    }
    if (query.owner !== undefined && !options.has(query.owner)) {
      options.set(
        query.owner,
        query.owner === NONE_OWNER ? t("list.ownerNone") : query.owner,
      );
    }
    return Array.from(options, ([value, label]) => ({ value, label }));
  }, [data, query.owner, t]);

  const filtered = useMemo(
    () => filterToolboxes(data ?? [], query),
    [data, query],
  );
  const loaded = data !== undefined;
  const active = activeFilterCount(query);

  async function handleDelete() {
    if (!deleteTarget) return false;
    setDeleteError(undefined);
    const done = await deleteAction.runDetailed(() =>
      client.toolbox.remove(deleteTarget.id),
    );
    if ("failure" in done) {
      setDeleteError(errorMessage(done.failure));
      return false;
    }
    invalidate("toolbox.list");
    invalidate(`toolbox:${deleteTarget.id}`);
    setDeleteTarget(undefined);
    return true;
  }

  const columns: DataTableColumn<Toolbox.Summary>[] = [
    {
      key: "name",
      header: t("list.columns.name"),
      render: (row) => (
        <Anchor
          component={Link}
          href={`/toolboxes/${row.id}`}
          size="sm"
          fw={500}
        >
          {row.name}
        </Anchor>
      ),
    },
    {
      key: "prefix",
      header: t("list.columns.prefix"),
      render: (row) => (
        <Text size="sm" ff="monospace">
          {row.prefix}
        </Text>
      ),
    },
    {
      key: "description",
      header: t("list.columns.description"),
      render: (row) =>
        row.description ? (
          <Text size="sm" lineClamp={2}>
            {row.description}
          </Text>
        ) : (
          <Text size="sm" c="dimmed">
            —
          </Text>
        ),
    },
    {
      key: "category",
      header: t("list.columns.category"),
      render: (row) => <Text size="sm">{row.category}</Text>,
    },
    {
      key: "published",
      header: t("list.columns.published"),
      render: (row) =>
        row.publishedVersion === null ? (
          <StatusBadge kind="projection" value="unpublished" />
        ) : (
          <Group gap={6} wrap="nowrap">
            <StatusBadge kind="projection" value="published" />
            <Text size="sm" fw={500}>
              {t("list.publishedVersion", { version: row.publishedVersion })}
            </Text>
          </Group>
        ),
    },
    {
      key: "review",
      header: t("list.columns.review"),
      render: (row) =>
        row.reviewState ? (
          <StatusBadge kind="toolboxReview" value={row.reviewState} />
        ) : (
          <Text size="sm" c="dimmed">
            {t("list.review.none")}
          </Text>
        ),
    },
    {
      key: "enabled",
      header: t("list.columns.enabled"),
      render: (row) => (
        <Badge variant="light" color={row.enabled ? "green" : "gray"}>
          {t(row.enabled ? "list.status.enabled" : "list.status.disabled")}
        </Badge>
      ),
    },
    {
      key: "owner",
      header: t("list.columns.owner"),
      render: (row) => (
        <Text size="sm">
          {row.ownerName ?? row.ownerID ?? t("list.ownerNone")}
        </Text>
      ),
    },
    {
      key: "updatedAt",
      header: t("list.columns.updatedAt"),
      render: (row) => (
        <Text size="sm" component="time" dateTime={row.updatedAt}>
          {formatDate(row.updatedAt, locale)}
        </Text>
      ),
    },
    {
      key: "actions",
      header: t("list.columns.actions"),
      align: "right",
      render: (row) =>
        canManageToolbox(user, row.ownerID) ? (
          <Button
            type="button"
            variant="subtle"
            color="red"
            size="xs"
            onClick={() => {
              setDeleteError(undefined);
              setDeleteTarget(row);
            }}
          >
            {tActions("delete")}
          </Button>
        ) : null,
    },
  ];

  const empty = loaded
    ? data.length === 0
      ? {
          title: t("list.emptyTitle"),
          description: t("list.emptyDescription"),
          tone: "global" as const,
          action: {
            label: t("new"),
            href: "/toolboxes/new",
            icon: <IconPlus size={16} aria-hidden />,
          },
        }
      : filtered.length === 0
        ? {
            title: t("list.filteredTitle"),
            description: t("list.filteredDescription"),
            tone: "filtered" as const,
            onClearFilters: clearAll,
          }
        : undefined
    : undefined;

  return (
    <>
      <ListPage
        title={t("title")}
        actions={
          <Button
            component={Link}
            href="/toolboxes/new"
            leftSection={<IconPlus size={16} aria-hidden />}
          >
            {t("new")}
          </Button>
        }
        toolbar={
          <ListToolbar
            searchLabel={t("list.searchLabel")}
            searchPlaceholder={t("list.searchPlaceholder")}
            searchValue={query.q}
            onSearchChange={(value) => update({ q: value })}
            activeCount={active}
            onClear={clearAll}
            filters={
              <>
                <Select
                  aria-label={t("list.filters.owner")}
                  placeholder={t("list.filters.owner")}
                  data={ownerOptions}
                  value={query.owner ?? null}
                  onChange={(value) => update({ owner: value ?? undefined })}
                  clearable
                  w={170}
                  comboboxProps={{ withinPortal: true }}
                />
                <Select
                  aria-label={t("list.filters.published")}
                  placeholder={t("list.filters.published")}
                  data={[
                    {
                      value: "published",
                      label: t("list.publication.published"),
                    },
                    {
                      value: "unpublished",
                      label: t("list.publication.unpublished"),
                    },
                  ]}
                  value={query.published ?? null}
                  onChange={(value) =>
                    update({
                      published:
                        value === "published" || value === "unpublished"
                          ? value
                          : undefined,
                    })
                  }
                  clearable
                  w={170}
                  comboboxProps={{ withinPortal: true }}
                />
                <Select
                  aria-label={t("list.filters.review")}
                  placeholder={t("list.filters.review")}
                  data={[
                    { value: "pending", label: t("list.review.pending") },
                    { value: "approved", label: t("list.review.approved") },
                    { value: "rejected", label: t("list.review.rejected") },
                    { value: "superseded", label: t("list.review.superseded") },
                    { value: "none", label: t("list.review.none") },
                  ]}
                  value={query.review ?? null}
                  onChange={(value) =>
                    update({
                      review:
                        value === "pending" ||
                        value === "approved" ||
                        value === "rejected" ||
                        value === "superseded" ||
                        value === "none"
                          ? value
                          : undefined,
                    })
                  }
                  clearable
                  w={170}
                  comboboxProps={{ withinPortal: true }}
                />
                <Select
                  aria-label={t("list.filters.enabled")}
                  placeholder={t("list.filters.enabled")}
                  data={[
                    { value: "enabled", label: t("list.status.enabled") },
                    { value: "disabled", label: t("list.status.disabled") },
                  ]}
                  value={query.enabled ?? null}
                  onChange={(value) =>
                    update({
                      enabled:
                        value === "enabled" || value === "disabled"
                          ? value
                          : undefined,
                    })
                  }
                  clearable
                  w={150}
                  comboboxProps={{ withinPortal: true }}
                />
              </>
            }
          />
        }
        loading={!loaded}
        error={
          !loaded && resource.error !== undefined
            ? errorMessage(resource.error)
            : undefined
        }
        onRetry={resource.reload}
        empty={empty}
      >
        <DataTable
          ariaLabel={t("list.caption")}
          columns={columns}
          rows={filtered}
          getRowKey={(row) => row.id}
          minWidth={960}
        />
      </ListPage>
      <ConfirmModal
        opened={deleteTarget !== undefined}
        onClose={() => {
          setDeleteTarget(undefined);
          setDeleteError(undefined);
        }}
        onConfirm={handleDelete}
        title={t("delete.title")}
        confirmLabel={t("delete.confirm")}
        pending={deleteAction.pending}
      >
        <Stack gap="sm">
          <Text size="sm">
            {t("delete.body", { name: deleteTarget?.name ?? "" })}
          </Text>
          {deleteError && (
            <Alert color="red" title={t("delete.failed")} role="alert">
              <Text size="sm">{deleteError}</Text>
            </Alert>
          )}
        </Stack>
      </ConfirmModal>
    </>
  );
}
