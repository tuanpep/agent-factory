"use client";

import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Select,
  Stack,
  Text,
} from "@mantine/core";
import { IconAlertTriangle } from "@tabler/icons-react";
import type { Catalog } from "@xone/contracts/catalog";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";

import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { EmptyState } from "@/app/_components/empty-state";
import { ListToolbar } from "@/app/_components/list-toolbar";
import { PageContainer } from "@/app/_components/page-container";
import { StatusBadge } from "@/app/_components/status-badge";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { withQuery } from "@/app/_lib/list-search";
import { useResource } from "@/app/_lib/use-request";
import { CatalogDetailDrawer } from "./catalog-detail";
import {
  activeCatalogFilterCount,
  catalogToolsKey,
  catalogToolsQuery,
  findCatalogTool,
  formatSourceDetail,
  parseCatalogSearch,
  sourceHref,
  sourceName,
  toCatalogSearch,
  toolRowKey,
  toolsNeedingReview,
  totalCategoryCount,
  type CatalogSearch,
} from "../_lib/catalog-search";

const loadCategories = () => client.catalog.categories();

/** Compiled tool catalog: server-filtered list plus a read-only detail drawer. */
export function CatalogPage() {
  const t = useTranslations("Catalog");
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
    update({ q: "", category: "" });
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

  const rows = tools.data ?? [];
  const attentionCount = toolsNeedingReview(rows).length;
  const error =
    tools.error === undefined ? undefined : errorMessage(tools.error);
  const loading = tools.data === undefined && tools.error === undefined;
  const filtersActive = activeCatalogFilterCount(search) > 0;
  const selectedTool = findCatalogTool(rows, search.tool);
  const detailOpened = search.tool !== "" && tools.data !== undefined;

  const columns: DataTableColumn<Catalog.Tool>[] = [
    {
      key: "name",
      header: t("table.columns.name"),
      render: (tool) => (
        <Button
          type="button"
          variant="subtle"
          size="compact-sm"
          px={4}
          justify="flex-start"
          aria-haspopup="dialog"
          aria-label={t("table.openTool", { name: tool.name })}
          onClick={() => update({ tool: tool.name })}
        >
          <Text component="span" size="sm" fw={600} ff="monospace">
            {tool.name}
          </Text>
        </Button>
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
      render: (tool) => (
        <Badge variant="light" color="gray" size="sm">
          {tool.category}
        </Badge>
      ),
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
      <Stack gap="md">
        <PageHeader title={t("title")} />
        {attentionCount > 0 && (
          <Alert
            color="yellow"
            title={t("reviewWarning.title")}
            role="status"
            aria-label={t("reviewWarning.title")}
            icon={<IconAlertTriangle size={18} aria-hidden />}
          >
            <Text size="sm">
              {t("reviewWarning.description", { count: attentionCount })}
            </Text>
          </Alert>
        )}
        <ListToolbar
          searchLabel={t("filters.searchLabel")}
          searchPlaceholder={t("filters.searchPlaceholder")}
          searchValue={search.q}
          onSearchChange={(value) => update({ q: value })}
          activeCount={activeCatalogFilterCount(search)}
          onClear={clearFilters}
          filters={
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
          }
        />
        <Card withBorder padding="sm" radius="sm">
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
        </Card>
        <CatalogDetailDrawer
          tool={selectedTool}
          requestedName={search.tool === "" ? undefined : search.tool}
          opened={detailOpened}
          onClose={() => update({ tool: "" })}
        />
      </Stack>
    </PageContainer>
  );
}
