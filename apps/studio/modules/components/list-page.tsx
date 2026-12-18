"use client";

import { Card, Stack } from "@mantine/core";
import { PageHeader } from "@xone/ui/components/page-header";
import type { ReactNode } from "react";

import { EmptyState, type EmptyTone } from "./empty-state";
import { LoadState } from "./load-state";
import { PageContainer } from "./page-container";

/** Shared list chrome: header, load/empty states, bordered result region. */
export function ListPage({
  title,
  actions,
  toolbar,
  loading,
  error,
  onRetry,
  empty,
  children,
}: {
  title: string;
  actions?: ReactNode;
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
      <Stack gap="md">
        <PageHeader title={title} actions={actions} />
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
          <Card withBorder padding={0} radius="sm">
            {children}
          </Card>
        )}
      </Stack>
    </PageContainer>
  );
}
