"use client";

import {
  Alert,
  Anchor,
  Avatar,
  Button,
  Group,
  Select,
  Stack,
  Text,
} from "@mantine/core";
import type { AgentSpec } from "@xone/contracts/agent-spec";
import { IconPlus } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo, useState } from "react";

import { useAuth } from "@/app/_components/auth/auth-context";
import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { DeleteButton } from "@/app/_components/delete-button";
import { ListPage } from "@/app/_components/list-page";
import { ListToolbar } from "@/app/_components/list-toolbar";
import { StatusBadge } from "@/app/_components/status-badge";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { withQuery } from "@/app/_lib/list-search";
import { isAdmin } from "@/app/_lib/roles";
import { invalidate, useResource } from "@/app/_lib/use-request";
import { canAuthor, memberships } from "@/app/_lib/workspace-scope";
import {
  activeFilterCount,
  agentCategories,
  defaultAgentListQuery,
  filterAndSortAgents,
  parseAgentListQuery,
  serializeAgentListQuery,
  SORTS,
  STATUSES,
  type AgentListQuery,
} from "../_lib/list-query";
import { AgentCreateActions } from "./agent-create-actions";
import { RunnableAgentsList } from "./runnable-agents-list";

const loadAgentSpecs = () => client.agent.specs();

/** Administrators manage every definition; contributors see the agents they can run, and builders add to them. */
export function AgentsListPage() {
  const { user } = useAuth();
  return isAdmin(user) ? (
    <AllAgentsList />
  ) : (
    <RunnableAgentsList
      canCreate={canAuthor(user)}
      withMaintained={memberships(user).length > 0}
    />
  );
}

/** P1 agents catalog with URL-backed search, filters and sorting. */
function AllAgentsList() {
  const t = useTranslations("Agents");
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const params = useMemo(
    () => new URLSearchParams(searchParams.toString()),
    [searchParams],
  );
  const query = useMemo(() => parseAgentListQuery(params), [params]);
  const resource = useResource("agent.specs", loadAgentSpecs);
  const records = useResource("agent.records", () => client.agent.records());
  const [deleteError, setDeleteError] = useState<string>();

  const agents = useMemo(() => resource.data ?? [], [resource.data]);
  const unconfirmed = useMemo(
    () =>
      new Set(
        (records.data ?? [])
          .filter((record) => !record.ownerConfirmedAt)
          .map((record) => record.agentID),
      ),
    [records.data],
  );
  const visible = useMemo(() => {
    const listed = filterAndSortAgents(agents, query);
    return query.owner === "unconfirmed"
      ? listed.filter(({ spec }) => unconfirmed.has(spec.id))
      : listed;
  }, [agents, query, unconfirmed]);
  const categories = useMemo(() => agentCategories(agents), [agents]);

  const replaceQuery = useCallback(
    (patch: Partial<AgentListQuery>) => {
      const next = serializeAgentListQuery({ ...query, ...patch });
      router.replace(withQuery(pathname, next), { scroll: false });
    },
    [pathname, query, router],
  );

  const onSearchChange = useCallback(
    (value: string) => replaceQuery({ q: value || undefined }),
    [replaceQuery],
  );

  const clearFilters = useCallback(() => {
    router.replace(
      withQuery(pathname, serializeAgentListQuery(defaultAgentListQuery)),
      { scroll: false },
    );
  }, [pathname, router]);

  async function remove(agentID: string) {
    setDeleteError(undefined);
    try {
      await client.agent.remove(agentID);
      invalidate("agent");
      return true;
    } catch (cause) {
      setDeleteError(errorMessage(cause));
      return false;
    }
  }

  const columns: DataTableColumn<AgentSpec.Detail>[] = [
    {
      key: "name",
      header: t("columns.name"),
      render: ({ spec }) => (
        <Group wrap="nowrap" gap="sm">
          <Avatar name={spec.name} color="initials" size={28} aria-hidden />
          <Stack gap={0} miw={0}>
            <Anchor
              component={Link}
              href={`/agents/${spec.id}`}
              size="sm"
              fw={600}
            >
              {spec.name}
            </Anchor>
            {spec.description && (
              <Text size="xs" c="dimmed" lineClamp={1}>
                {spec.description}
              </Text>
            )}
          </Stack>
        </Group>
      ),
    },
    {
      key: "status",
      header: t("columns.status"),
      render: ({ errors }) => (
        <StatusBadge
          kind="readiness"
          value={errors.length > 0 ? "broken" : "ready"}
        />
      ),
    },
    {
      key: "mode",
      header: t("columns.mode"),
      render: ({ spec }) => t(`modes.${spec.mode}`),
    },
    {
      key: "model",
      header: t("columns.model"),
      render: ({ spec }) =>
        spec.model ? (
          <Text ff="monospace">{spec.model}</Text>
        ) : spec.provider ? (
          t("providerDefault")
        ) : (
          t("platformDefault")
        ),
    },
    {
      key: "tools",
      header: t("columns.tools"),
      render: ({ spec }) => t("toolCount", { count: spec.tools.length }),
    },
    {
      key: "category",
      header: t("columns.category"),
      render: ({ spec }) => spec.category,
    },
    {
      key: "actions",
      header: t("columns.actions"),
      align: "right" as const,
      render: ({ spec }: AgentSpec.Detail) => (
        <Group gap="xs" wrap="nowrap" justify="flex-end">
          <Anchor component={Link} href={`/agents/${spec.id}`} size="sm">
            {t("edit")}
          </Anchor>
          <DeleteButton
            name={spec.name}
            confirm={t("retireConfirm", { name: spec.name })}
            onConfirm={() => remove(spec.id)}
          />
        </Group>
      ),
    },
  ];

  const firstLoad = resource.data === undefined;
  const loadError =
    firstLoad && resource.error ? errorMessage(resource.error) : undefined;
  const staleError =
    !firstLoad && resource.error ? errorMessage(resource.error) : undefined;
  const filtered = activeFilterCount(query) > 0;
  const empty =
    !firstLoad && !loadError && visible.length === 0
      ? {
          title: filtered ? t("filteredEmptyTitle") : t("emptyTitle"),
          ...(filtered ? { description: t("filteredEmptyDescription") } : {}),
          tone: filtered ? ("filtered" as const) : ("global" as const),
          ...(filtered
            ? { onClearFilters: clearFilters }
            : {
                action: {
                  label: t("new"),
                  href: "/agents/new",
                  icon: <IconPlus size={16} aria-hidden />,
                },
              }),
        }
      : undefined;

  const toolbar =
    resource.data !== undefined ? (
      <Stack gap="sm">
        <Group
          gap={4}
          className="studio-segments"
          role="group"
          aria-label={t("status")}
        >
          {STATUSES.map((status) => (
            <Button
              key={status}
              type="button"
              variant={query.status === status ? "default" : "subtle"}
              className="studio-touch"
              aria-pressed={query.status === status}
              onClick={() => replaceQuery({ status })}
            >
              {t(`statusFilter.${status}`)}{" "}
              {status === "all"
                ? agents.length
                : agents.filter(({ errors }) =>
                    status === "broken"
                      ? errors.length > 0
                      : errors.length === 0,
                  ).length}
            </Button>
          ))}
        </Group>
        <ListToolbar
          searchLabel={t("searchLabel")}
          searchPlaceholder={t("searchPlaceholder")}
          searchValue={query.q ?? ""}
          onSearchChange={onSearchChange}
          activeCount={activeFilterCount(query)}
          onClear={clearFilters}
          filters={
            <>
              <Select
                aria-label={t("category")}
                placeholder={t("allCategories")}
                data={categories.map((value) => ({
                  value,
                  label: value,
                }))}
                value={query.category ?? null}
                onChange={(value) =>
                  replaceQuery({ category: value ?? undefined })
                }
                clearable
                size="sm"
                w={180}
              />
              <Select
                aria-label={t("ownerFilter")}
                data={[
                  { value: "all", label: t("ownerFilterAll") },
                  { value: "unconfirmed", label: t("ownerUnconfirmedFilter") },
                ]}
                value={query.owner ?? "all"}
                onChange={(value) =>
                  replaceQuery({
                    owner: value === "unconfirmed" ? "unconfirmed" : undefined,
                  })
                }
                allowDeselect={false}
                size="sm"
                w={200}
              />
              <Select
                aria-label={t("sort")}
                data={SORTS.map((value) => ({
                  value,
                  label: t(`sortOptions.${value}`),
                }))}
                value={query.sort}
                onChange={(value) =>
                  replaceQuery({
                    sort:
                      value === "category" ||
                      value === "mode" ||
                      value === "status"
                        ? value
                        : "name",
                  })
                }
                allowDeselect={false}
                size="sm"
                w={160}
              />
            </>
          }
        />
        {deleteError && (
          <Alert color="red" title={t("deleteFailed")}>
            {deleteError}
          </Alert>
        )}
      </Stack>
    ) : undefined;

  return (
    <>
      <ListPage
        title={t("title")}
        description={t("intro")}
        actions={<AgentCreateActions />}
        toolbar={toolbar}
        loading={firstLoad}
        error={loadError}
        onRetry={resource.reload}
        empty={empty}
      >
        <DataTable
          ariaLabel={t("title")}
          columns={columns}
          rows={visible}
          getRowKey={({ spec }) => spec.id}
          error={staleError}
          onRetry={resource.reload}
          minWidth={760}
        />
      </ListPage>
    </>
  );
}
