"use client";

import { Anchor, Button, Group, Select, Stack, Text } from "@mantine/core";
import type { Catalog } from "@xone/contracts/catalog";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo } from "react";

import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { useAuth } from "@/app/_components/auth/auth-context";
import { EmptyState } from "@/app/_components/empty-state";
import { ListToolbar } from "@/app/_components/list-toolbar";
import { PageContainer } from "@/app/_components/page-container";
import { StatusBadge } from "@/app/_components/status-badge";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { withQuery } from "@/app/_lib/list-search";
import { useResource } from "@/app/_lib/use-request";
import {
  activeCatalogFilterCount,
  catalogToolHref,
  catalogToolsKey,
  catalogToolsQuery,
  filterCatalogTools,
  formatSourceDetail,
  isCatalogSourceKind,
  parseCatalogSearch,
  sourceHref,
  sourceName,
  toCatalogSearch,
  toolRowKey,
  totalCategoryCount,
  type CatalogSearch,
} from "../_lib/catalog-search";

const loadCategories = () => client.catalog.categories();

/** Compiled tool catalog: server-filtered list. Detail lives on `/catalog/[tool]`. */
export function CatalogPage() {
  const t = useTranslations("Catalog");
  const { user } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchString = searchParams.toString();
  const search = useMemo(
    () => parseCatalogSearch(new URLSearchParams(searchString)),
    [searchString],
  );
  const serverQuery = useMemo(() => catalogToolsQuery(search), [search]);
  const tools = useResource(catalogToolsKey(search), () =>
    client.catalog.tools(serverQuery),
  );
  const categories = useResource("catalog.categories", loadCategories);

  useEffect(() => {
    if (search.tool === "") return;
    router.replace(catalogToolHref(search.tool, search), { scroll: false });
  }, [router, search]);

  const update = useCallback(
    (patch: Partial<CatalogSearch>) => {
      const next = { ...search, ...patch };
      router.replace(withQuery(pathname, toCatalogSearch(next)), {
        scroll: false,
      });
    },
    [pathname, router, search],
  );

  const clearFilters = useCallback(() => {
    update({ q: "", category: "", source: "" });
  }, [update]);

  const categoryCounts = categories.data;
  const categoryOptions = useMemo(() => {
    const options = (categoryCounts ?? []).map((category) => ({
      value: category.name,
      label: t("filters.categoryOption", {
        name: category.name,
        count: category.count,
      }),
    }));
    return search.category !== "" &&
      !options.some((option) => option.value === search.category)
      ? [...options, { value: search.category, label: search.category }]
      : options;
  }, [categoryCounts, search.category, t]);

  const categoryPlaceholder =
    categoryCounts === undefined
      ? t("filters.allCategories")
      : t("filters.allCategoriesCount", {
          count: totalCategoryCount(categoryCounts),
        });

  const rows = useMemo(
    () => filterCatalogTools(tools.data ?? [], search),
    [tools.data, search],
  );
  const error =
    tools.error === undefined ? undefined : errorMessage(tools.error);
  const loading = tools.data === undefined && tools.error === undefined;
  const filtersActive = activeCatalogFilterCount(search) > 0;
  const columns: DataTableColumn<Catalog.Tool>[] = [
    {
      key: "name",
      header: t("table.columns.name"),
      render: (tool) => (
        <Anchor
          component={Link}
          href={catalogToolHref(tool.name, search)}
          size="sm"
          fw={600}
          ff="monospace"
          aria-label={t("table.openTool", { name: tool.name })}
        >
          {tool.name}
        </Anchor>
      ),
    },
    {
      key: "description",
      header: t("table.columns.description"),
      render: (tool) =>
        tool.description ? (
          <Text size="sm" lineClamp={2}>
            {tool.description}
          </Text>
        ) : (
          <Text size="sm" c="dimmed">
            {t("detail.noDescription")}
          </Text>
        ),
    },
    {
      key: "source",
      header: t("table.columns.source"),
      render: (tool) => (
        <Stack gap={2}>
          <Anchor
            component={Link}
            href={sourceHref(tool.source)}
            size="sm"
            fw={500}
          >
            {sourceName(tool.source)}
          </Anchor>
          <Text size="xs" c="dimmed" ff="monospace">
            {formatSourceDetail(tool)}
          </Text>
        </Stack>
      ),
    },
    {
      key: "risk",
      header: t("table.columns.risk"),
      render: (tool) => <StatusBadge kind="risk" value={tool.risk} />,
    },
    {
      key: "category",
      header: t("table.columns.category"),
      render: (tool) => <Text size="sm">{tool.category}</Text>,
    },
    {
      key: "review",
      header: t("table.columns.review"),
      render: (tool) => (
        <StatusBadge kind="mcpReview" value={tool.review.state} />
      ),
    },
    {
      key: "permission",
      header: t("table.columns.permission"),
      render: (tool) => (
        <Stack gap={4} align="flex-start">
          <StatusBadge kind="permission" value={tool.permission.default} />
          <Text size="xs" c="dimmed">
            {tool.permission.patterns.length === 0
              ? t("table.noPatterns")
              : t("table.patternsCount", {
                  count: tool.permission.patterns.length,
                })}
          </Text>
        </Stack>
      ),
    },
  ];

  const empty = (
    <EmptyState
      tone={filtersActive ? "filtered" : "global"}
      title={t(filtersActive ? "empty.filteredTitle" : "empty.title")}
      description={t(
        filtersActive ? "empty.filteredDescription" : "empty.description",
      )}
      onClearFilters={filtersActive ? clearFilters : undefined}
    />
  );

  return (
    <PageContainer variant="full">
      <Stack gap="lg">
        <Stack gap="xs">
          <PageHeader
            title={t("title")}
            actions={
              user.role === "admin" && (
                <Button component={Link} href="/registry/new?kind=mcp">
                  {t("addMcp")}
                </Button>
              )
            }
          />
          <Text c="dimmed">{t("intro")}</Text>
        </Stack>
        <ListToolbar
          searchLabel={t("filters.searchLabel")}
          searchPlaceholder={t("filters.searchPlaceholder")}
          searchValue={search.q}
          onSearchChange={(value) => update({ q: value })}
          activeCount={activeCatalogFilterCount(search)}
          onClear={clearFilters}
          filters={
            <Group gap="sm" align="flex-end" wrap="wrap">
              <Select
                aria-label={t("filters.source")}
                placeholder={t("filters.allSources")}
                data={[
                  {
                    value: "toolbox",
                    label: t("detail.sourceTypes.toolbox"),
                  },
                  { value: "mcp", label: t("detail.sourceTypes.mcp") },
                ]}
                value={search.source === "" ? null : search.source}
                onChange={(value) =>
                  update({
                    source: value && isCatalogSourceKind(value) ? value : "",
                  })
                }
                clearable
                w={180}
                comboboxProps={{ withinPortal: true }}
              />
              <Select
                aria-label={t("filters.category")}
                placeholder={categoryPlaceholder}
                data={categoryOptions}
                value={search.category === "" ? null : search.category}
                onChange={(value) => update({ category: value ?? "" })}
                clearable
                w={220}
                comboboxProps={{ withinPortal: true }}
              />
            </Group>
          }
        />
        <DataTable
          ariaLabel={t("table.caption")}
          columns={columns}
          rows={rows}
          getRowKey={toolRowKey}
          loading={loading}
          error={error}
          onRetry={tools.reload}
          empty={empty}
          minWidth={1040}
        />
      </Stack>
    </PageContainer>
  );
}
