"use client";

import { Tabs } from "@mantine/core";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import classes from "./section-tabs.module.css";

export type SectionTabItem = {
  value: string;
  label: string;
  badge?: ReactNode;
  content?: ReactNode;
};

/** Page-level tabs; the parent owns the URL (`?tab=`) value. */
export type SectionTabsConfig = {
  items: SectionTabItem[];
  value: string;
  onChange: (value: string) => void;
  ariaLabel?: string;
};

/** Tab state for a whole page, so the header tab list and panels further down share it. */
export function SectionTabsRoot({
  tabs,
  children,
}: {
  tabs: SectionTabsConfig;
  children: ReactNode;
}) {
  return (
    <Tabs
      value={tabs.value}
      onChange={(next) => {
        if (next !== null) tabs.onChange(next);
      }}
      keepMounted={false}
    >
      {children}
    </Tabs>
  );
}

/** The tab strip under the page header. Must sit inside `SectionTabsRoot`. */
export function SectionTabList({ tabs }: { tabs: SectionTabsConfig }) {
  const t = useTranslations("Components");
  return (
    <Tabs.List
      className={classes.list}
      aria-label={tabs.ariaLabel ?? t("nav.sections")}
    >
      {tabs.items.map((item) => (
        <Tabs.Tab key={item.value} value={item.value} rightSection={item.badge}>
          {item.label}
        </Tabs.Tab>
      ))}
    </Tabs.List>
  );
}

/** The active tab's content. Must sit inside `SectionTabsRoot`. */
export function SectionPanels({ items }: { items: SectionTabItem[] }) {
  return items.map((item) => (
    <Tabs.Panel key={item.value} value={item.value}>
      {item.content}
    </Tabs.Panel>
  ));
}
