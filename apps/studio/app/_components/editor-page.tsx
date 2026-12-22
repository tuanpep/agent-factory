"use client";

import { Stack } from "@mantine/core";
import { PageHeader } from "@xone/ui/components/page-header";
import type { ReactNode } from "react";

import { PageContainer, type PageWidth } from "./page-container";
import {
  SectionTabList,
  SectionTabsRoot,
  type SectionTabsConfig,
} from "./section-tabs";

/**
 * Editor frame: capped PageContainer, page header, and editor content. With `tabs`, the tab strip sits right under
 * the header and the content places the panels with `SectionPanels`. Editors use one column: secondary information is
 * a tab, not a side column.
 */
export function EditorPage({
  title,
  breadcrumbs,
  meta,
  actions,
  tabs,
  width = "agent",
  children,
}: {
  title: ReactNode;
  breadcrumbs?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  tabs?: SectionTabsConfig;
  width?: PageWidth;
  children: ReactNode;
}) {
  const header = (
    <PageHeader
      title={title}
      breadcrumbs={breadcrumbs}
      meta={meta}
      actions={actions}
    />
  );
  return (
    <PageContainer variant={width}>
      {tabs ? (
        <SectionTabsRoot tabs={tabs}>
          <Stack gap="lg">
            <Stack gap="md">
              {header}
              <SectionTabList tabs={tabs} />
            </Stack>
            {children}
          </Stack>
        </SectionTabsRoot>
      ) : (
        <Stack gap="lg">
          {header}
          {children}
        </Stack>
      )}
    </PageContainer>
  );
}
