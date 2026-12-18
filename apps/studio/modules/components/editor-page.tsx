"use client";

import { Grid, Stack } from "@mantine/core";
import { PageHeader } from "@xone/ui/components/page-header";
import type { ReactNode } from "react";

import { PageContainer, type PageWidth } from "./page-container";

/** Editor frame: capped PageContainer, page header, and editor content. */
export function EditorPage({
  title,
  breadcrumbs,
  meta,
  actions,
  width = "agent",
  children,
}: {
  title: ReactNode;
  breadcrumbs?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  width?: PageWidth;
  children: ReactNode;
}) {
  return (
    <PageContainer variant={width}>
      <Stack gap="lg">
        <PageHeader
          title={title}
          breadcrumbs={breadcrumbs}
          meta={meta}
          actions={actions}
        />
        {children}
      </Stack>
    </PageContainer>
  );
}

/** Editor columns: main content plus an optional aside that stacks below on small screens. */
export function EditorGrid({
  main,
  aside,
}: {
  main: ReactNode;
  aside?: ReactNode;
}) {
  if (!aside) {
    return <Grid gap="lg">{main}</Grid>;
  }
  return (
    <Grid gap="lg" align="flex-start">
      <Grid.Col span={{ base: 12, lg: 8 }}>{main}</Grid.Col>
      <Grid.Col span={{ base: 12, lg: 4 }}>{aside}</Grid.Col>
    </Grid>
  );
}
