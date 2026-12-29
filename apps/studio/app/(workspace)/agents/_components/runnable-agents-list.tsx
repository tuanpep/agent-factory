"use client";

import { Anchor, Avatar, Group, Stack, Text } from "@mantine/core";
import { IconPlus } from "@tabler/icons-react";
import type { Agent } from "@xone/contracts/agent";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback } from "react";

import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { ListPage } from "@/app/_components/list-page";
import { ListToolbar } from "@/app/_components/list-toolbar";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { withQuery } from "@/app/_lib/list-search";
import { memberAgents } from "@/app/_lib/member-agents";
import { useResource } from "@/app/_lib/use-request";
import { parseAgentListQuery } from "../_lib/list-query";
import { AgentCreateActions } from "./agent-create-actions";

const loadAgents = () => client.agent.list();

/**
 * The agents a contributor can run. Definitions, and with them category and errors, are admin-only, so this list
 * offers what the run list of agents answers: search by name and description.
 */
export function RunnableAgentsList({
  canCreate = false,
  withMaintained = false,
}: {
  canCreate?: boolean;
  withMaintained?: boolean;
}) {
  const t = useTranslations("Agents");
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const q = parseAgentListQuery(new URLSearchParams(params.toString())).q;
  const resource = useResource(
    withMaintained ? "agent.member-list" : "agent.list",
    withMaintained ? memberAgents : loadAgents,
  );
  const needle = q?.toLocaleLowerCase();
  const visible = (resource.data ?? [])
    .filter(
      ({ name, description }) =>
        !needle ||
        `${name} ${description}`.toLocaleLowerCase().includes(needle),
    )
    .toSorted((left, right) => left.name.localeCompare(right.name));

  const search = useCallback(
    (value: string) => {
      const next = new URLSearchParams(value ? { q: value } : {});
      router.replace(withQuery(pathname, next.toString()), { scroll: false });
    },
    [pathname, router],
  );

  const columns: DataTableColumn<Agent.Summary>[] = [
    {
      key: "name",
      header: t("columns.name"),
      render: ({ id, name, description }) => (
        <Group wrap="nowrap" gap="sm">
          <Avatar name={name} color="initials" size={28} aria-hidden />
          <Stack gap={0} miw={0}>
            <Anchor component={Link} href={`/agents/${id}`} size="sm" fw={600}>
              {name}
            </Anchor>
            {description && (
              <Text size="xs" c="dimmed" lineClamp={1}>
                {description}
              </Text>
            )}
          </Stack>
        </Group>
      ),
    },
    {
      key: "mode",
      header: t("columns.mode"),
      render: ({ mode }) => t(`modes.${mode}`),
    },
    {
      key: "model",
      header: t("columns.model"),
      render: ({ model }) => <Text ff="monospace">{model}</Text>,
    },
    {
      key: "tools",
      header: t("columns.tools"),
      render: ({ tools }) => t("toolCount", { count: tools.length }),
    },
  ];

  const firstLoad = resource.data === undefined;
  const error = resource.error ? errorMessage(resource.error) : undefined;

  return (
    <ListPage
      title={t("title")}
      description={t("intro")}
      actions={canCreate ? <AgentCreateActions /> : undefined}
      toolbar={
        firstLoad ? undefined : (
          <ListToolbar
            searchLabel={t("searchLabel")}
            searchPlaceholder={t("searchPlaceholder")}
            searchValue={q ?? ""}
            onSearchChange={search}
            activeCount={q ? 1 : 0}
          />
        )
      }
      loading={firstLoad}
      error={firstLoad ? error : undefined}
      onRetry={resource.reload}
      empty={
        firstLoad || visible.length > 0
          ? undefined
          : q
            ? {
                title: t("filteredEmptyTitle"),
                description: t("filteredEmptyDescription"),
                tone: "filtered",
                onClearFilters: () => search(""),
              }
            : {
                title: t("emptyTitle"),
                tone: "global",
                ...(canCreate
                  ? {
                      action: {
                        label: t("new"),
                        href: "/agents/new",
                        icon: <IconPlus size={16} aria-hidden />,
                      },
                    }
                  : {}),
              }
      }
    >
      <DataTable
        ariaLabel={t("title")}
        columns={columns}
        rows={visible}
        getRowKey={({ id }) => id}
        error={firstLoad ? undefined : error}
        onRetry={resource.reload}
        minWidth={560}
      />
    </ListPage>
  );
}
