"use client";

import {
  Group,
  Pagination,
  Paper,
  Skeleton,
  Stack,
  Table,
} from "@mantine/core";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { EmptyState } from "./empty-state";
import { LoadState } from "./load-state";

export type DataTableColumn<T> = {
  key: string;
  header: ReactNode;
  render: (row: T, index: number) => ReactNode;
  align?: "left" | "center" | "right";
  width?: number | string;
};

export type DataTablePagination = {
  page: number;
  pages: number;
  onChange: (page: number) => void;
};

type DataTableLabel =
  | { caption: string; ariaLabel?: string }
  | { caption?: string; ariaLabel: string };

type DataTableProps<T> = DataTableLabel & {
  columns: DataTableColumn<T>[];
  rows: T[];
  getRowKey: (row: T, index: number) => string;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  empty?: ReactNode;
  skeletonRows?: number;
  minWidth?: number | string;
  pagination?: DataTablePagination;
};

/** Shared data table: caption, labelled scroll region, skeletons, empty/error states and pagination. */
export function DataTable<T>({
  caption,
  ariaLabel,
  columns,
  rows,
  getRowKey,
  loading = false,
  error,
  onRetry,
  empty,
  skeletonRows = 4,
  minWidth = 600,
  pagination,
}: DataTableProps<T>) {
  const t = useTranslations("Components");
  const name = ariaLabel ?? caption ?? "";

  const table = (
    <Table.ScrollContainer
      type="native"
      minWidth={minWidth}
      role="region"
      aria-label={t("table.scrollRegion", { name })}
      tabIndex={0}
    >
      <Table
        aria-label={ariaLabel}
        aria-busy={loading || undefined}
        verticalSpacing="xs"
        horizontalSpacing="md"
        highlightOnHover
      >
        {caption && <Table.Caption>{caption}</Table.Caption>}
        <Table.Thead>
          <Table.Tr>
            {columns.map((column) => (
              <Table.Th
                key={column.key}
                scope="col"
                style={{
                  textAlign: column.align ?? "left",
                  width: column.width,
                }}
              >
                {column.header}
              </Table.Th>
            ))}
          </Table.Tr>
        </Table.Thead>
        {!loading && !error && rows.length > 0 && (
          <Table.Tbody>
            {rows.map((row, index) => (
              <Table.Tr key={getRowKey(row, index)}>
                {columns.map((column) => (
                  <Table.Td
                    key={column.key}
                    style={{ textAlign: column.align ?? "left" }}
                  >
                    {column.render(row, index)}
                  </Table.Td>
                ))}
              </Table.Tr>
            ))}
          </Table.Tbody>
        )}
        {loading && (
          <Table.Tbody>
            {Array.from({ length: skeletonRows }, (_, rowIndex) => (
              <Table.Tr key={rowIndex}>
                {columns.map((column) => (
                  <Table.Td key={column.key}>
                    <Skeleton height={16} width="80%" />
                  </Table.Td>
                ))}
              </Table.Tr>
            ))}
          </Table.Tbody>
        )}
      </Table>
    </Table.ScrollContainer>
  );

  return (
    <Stack gap="sm">
      {error && !loading ? (
        <>
          <LoadState error={error} onRetry={onRetry} />
          {rows.length > 0 && table}
        </>
      ) : rows.length === 0 && !loading ? (
        (empty ?? <EmptyState title={t("table.emptyTitle")} />)
      ) : (
        <Paper withBorder radius="md" p={0} className="studio-table">
          {table}
        </Paper>
      )}
      {pagination && pagination.pages > 1 && (
        <Group
          component="nav"
          aria-label={t("table.pagination")}
          justify="flex-end"
        >
          <Pagination
            total={pagination.pages}
            value={pagination.page}
            onChange={pagination.onChange}
            size="sm"
          />
        </Group>
      )}
    </Stack>
  );
}
