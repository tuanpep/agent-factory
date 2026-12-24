"use client";

import { Stack, Text } from "@mantine/core";
import { PageHeader } from "@xone/ui/components/page-header";
import type { ReactNode } from "react";

import { EmptyState, type EmptyTone } from "./empty-state";
import { LoadState } from "./load-state";
import { PageContainer } from "./page-container";

/** Shared list chrome: header, load/empty states, and the result region. */
export function ListPage({
  title,
  description,
  actions,
  tabs,
  toolbar,
  loading,
  error,
  onRetry,
  empty,
  children,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  /** The area's tabs, when the list shares one. */
  tabs?: ReactNode;
  toolbar?: ReactNode;
  loading: boolean;
  error?: string;
  onRetry?: () => void;
  empty?: {
    title: string;
    description?: string;
    tone?: EmptyTone;
    action?: { label: string; href: string; icon?: ReactNode };
    onClearFilters?: () => void;
  };
  children: ReactNode;
}) {
  return (
    <PageContainer variant="full">
      <Stack gap="lg">
        <Stack gap="xs">
          <PageHeader title={title} actions={actions} />
          {tabs}
          {description && <Text c="dimmed">{description}</Text>}
        </Stack>
        {toolbar}
        {loading ? (
          <LoadState error={error} onRetry={onRetry} />
        ) : empty ? (
          <EmptyState
            title={empty.title}
            description={empty.description}
            tone={empty.tone}
            action={empty.action}
            onClearFilters={empty.onClearFilters}
          />
        ) : (
          children
        )}
      </Stack>
    </PageContainer>
  );
}
