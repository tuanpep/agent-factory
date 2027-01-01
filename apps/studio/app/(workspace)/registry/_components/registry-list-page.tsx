"use client";

import {
  Anchor,
  Badge,
  Button,
  Group,
  Select,
  Stack,
  Tabs,
  Text,
} from "@mantine/core";
import type { Registry } from "@xone/contracts/registry";
import { PageHeader } from "@xone/ui/components/page-header";
import {
  IconPackageExport,
  IconPackageImport,
  IconPlus,
  IconUpload,
} from "@tabler/icons-react";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo, useState } from "react";

import { useAuth } from "@/app/_components/auth/auth-context";
import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { EmptyState } from "@/app/_components/empty-state";
import { ListToolbar } from "@/app/_components/list-toolbar";
import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { withQuery } from "@/app/_lib/list-search";
import { invalidate, useResource } from "@/app/_lib/use-request";
import { canAuthor } from "@/app/_lib/workspace-scope";
import { RegistryManifestImportModal } from "./manifest-import";
import {
  activeRegistryFilterCount,
  categoryItemCount,
  filterRegistryItems,
  isRegistryKind,
  KINDS,
  kindCounts,
  parseRegistryListQuery,
  registryListKey,
  registryListQuery,
  toRegistryListSearch,
  totalItemCount,
  totalRegistryCount,
  type RegistryListQuery,
} from "../_lib/list-query";

const loadCategories = () => client.registry.categories();

function formatDate(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

/** P1 registry list with URL-backed kind tabs, counts, category and search. */
export function RegistryListPage() {
  const t = useTranslations("Registry");
  const locale = useLocale();
  const { user } = useAuth();
  const author = canAuthor(user);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchString = searchParams.toString();
  const query = useMemo(
    () => parseRegistryListQuery(new URLSearchParams(searchString)),
    [searchString],
  );
  const serverQuery = useMemo(() => registryListQuery(query), [query]);
  const list = useResource(registryListKey(query), () =>
    client.registry.list(serverQuery),
  );
  const categories = useResource("registry.categories", loadCategories);
  const [importOpened, setImportOpened] = useState(false);

  const update = useCallback(
    (patch: Partial<RegistryListQuery>) => {
      const next = { ...query, ...patch };
      router.replace(withQuery(pathname, toRegistryListSearch(next)), {
        scroll: false,
      });
    },
    [pathname, query, router],
  );

  const clearFilters = useCallback(() => {
    update({ q: "", category: undefined });
  }, [update]);

  const categoryCounts = categories.data;
  const counts = useMemo(
    () => kindCounts(categoryCounts ?? [], query.category),
    [categoryCounts, query.category],
  );
  const allCount = totalItemCount(categoryCounts ?? [], query.category);
  const categoryOptions = useMemo(() => {
    const options = (categoryCounts ?? []).map((category) => ({
      value: category.name,
      label: t("categoryOption", {
        name: category.name,
        count: categoryItemCount(category),
      }),
    }));
    return query.category !== undefined &&
      !options.some((option) => option.value === query.category)
      ? [...options, { value: query.category, label: query.category }]
      : options;
  }, [categoryCounts, query.category, t]);

  const rows = useMemo(
    () => filterRegistryItems(list.data ?? [], query),
    [list.data, query],
  );
  const loaded = list.data !== undefined;
  const loading = !loaded && list.error === undefined;
  const error = list.error === undefined ? undefined : errorMessage(list.error);
  const filtersActive = activeRegistryFilterCount(query) > 0;
  const activeKind = query.kind ?? "all";
  const newHref = query.kind
    ? `/registry/new?kind=${query.kind}`
    : "/registry/new";
  const importKind =
    query.kind === "skill" || query.kind === "prompt" || query.kind === "policy"
      ? query.kind
      : undefined;

  const columns: DataTableColumn<Registry.Summary>[] = [
    {
      key: "name",
      header: t("columns.name"),
      render: (row) => (
        <Anchor
          component={Link}
          href={`/registry/${row.id}`}
          size="sm"
          fw={500}
        >
          {row.name}
        </Anchor>
      ),
    },
    {
      key: "kind",
      header: t("columns.kind"),
      render: (row) => (
        <Badge variant="light" color="gray" size="sm">
          {t(`kindSingular.${row.kind}`)}
        </Badge>
      ),
    },
    {
      key: "description",
      header: t("columns.description"),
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
      header: t("columns.category"),
      render: (row) => <Text size="sm">{row.category}</Text>,
    },
    {
      key: "updatedAt",
      header: t("columns.updatedAt"),
      render: (row) => (
        <Text size="sm" component="time" dateTime={row.updatedAt}>
          {formatDate(row.updatedAt, locale)}
        </Text>
      ),
    },
  ];

  const empty = (
    <EmptyState
      tone={filtersActive ? "filtered" : "global"}
      title={t(filtersActive ? "filteredEmptyTitle" : "emptyTitle")}
      description={filtersActive ? t("filteredEmptyDescription") : undefined}
      onClearFilters={filtersActive ? clearFilters : undefined}
      action={
        !filtersActive && author
          ? {
              label: t("new"),
              href: newHref,
              icon: <IconPlus size={16} aria-hidden />,
            }
          : undefined
      }
    />
  );

  function handleTabChange(value: string | null) {
    if (value === null) return;
    update({
      kind:
        value === "all" ? undefined : isRegistryKind(value) ? value : undefined,
    });
  }

  return (
    <PageContainer variant="full">
      <Stack gap="lg">
        <PageHeader
          title={t("title")}
          actions={
            <Group gap="sm">
              {/* Exporting only reads, so it is offered to everyone. */}
              <Button
                component={Link}
                href="/registry/export-plugin"
                variant="default"
                leftSection={<IconPackageExport size={16} aria-hidden />}
              >
                {t("pluginExport.open")}
              </Button>
              {author && (
                <>
                  <Button
                    component={Link}
                    href="/registry/import-plugin"
                    variant="default"
                    leftSection={<IconPackageImport size={16} aria-hidden />}
                  >
                    {t("plugin.open")}
                  </Button>
                  <Button
                    type="button"
                    variant="default"
                    leftSection={<IconUpload size={16} aria-hidden />}
                    onClick={() => setImportOpened(true)}
                  >
                    {t("manifest.open")}
                  </Button>
                  <Button
                    component={Link}
                    href={newHref}
                    leftSection={<IconPlus size={16} aria-hidden />}
                  >
                    {t("new")}
                  </Button>
                </>
              )}
            </Group>
          }
        />
        <Tabs value={activeKind} onChange={handleTabChange}>
          <Tabs.List aria-label={t("kindTabsLabel")}>
            <Tabs.Tab
              value="all"
              rightSection={
                categoryCounts === undefined ? undefined : (
                  <Badge variant="light" color="gray" size="xs">
                    {allCount}
                  </Badge>
                )
              }
            >
              {t("kinds.all")}
            </Tabs.Tab>
            {KINDS.map((kind) => (
              <Tabs.Tab
                key={kind}
                value={kind}
                rightSection={
                  categoryCounts === undefined ? undefined : (
                    <Badge variant="light" color="gray" size="xs">
                      {counts[kind]}
                    </Badge>
                  )
                }
              >
                {t(`kinds.${kind}`)}
              </Tabs.Tab>
            ))}
          </Tabs.List>
          <Tabs.Panel value={activeKind} pt="md">
            <Stack gap="lg">
              <ListToolbar
                searchLabel={t("searchLabel")}
                searchPlaceholder={t("searchPlaceholder")}
                searchValue={query.q}
                onSearchChange={(value) => update({ q: value })}
                activeCount={activeRegistryFilterCount(query)}
                onClear={clearFilters}
                filters={
                  <Select
                    aria-label={t("category")}
                    placeholder={
                      categoryCounts === undefined
                        ? t("allCategories")
                        : t("allCategoriesCount", {
                            count: totalRegistryCount(categoryCounts),
                          })
                    }
                    data={categoryOptions}
                    value={query.category ?? null}
                    onChange={(value) =>
                      update({ category: value ?? undefined })
                    }
                    clearable
                    size="sm"
                    w={220}
                    comboboxProps={{ withinPortal: true }}
                  />
                }
              />
              <DataTable
                ariaLabel={t("title")}
                columns={columns}
                rows={rows}
                getRowKey={(row) => row.id}
                loading={loading}
                error={error}
                onRetry={list.reload}
                empty={empty}
                minWidth={760}
              />
            </Stack>
          </Tabs.Panel>
        </Tabs>
      </Stack>
      <RegistryManifestImportModal
        key={importKind ?? "any"}
        opened={importOpened}
        onClose={() => setImportOpened(false)}
        defaultKind={importKind}
        onImported={(item) => {
          invalidate("registry");
          router.push(`/registry/${item.id}`);
        }}
      />
    </PageContainer>
  );
}
