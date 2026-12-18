"use client";

import { Tabs } from "@mantine/core";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

export type SectionTabItem = {
  value: string;
  label: string;
  badge?: ReactNode;
  content?: ReactNode;
};

/** Tab strip for large editors; the parent owns the URL (`?tab=`) value. */
export function SectionTabs({
  items,
  value,
  onChange,
  ariaLabel,
}: {
  items: SectionTabItem[];
  value: string;
  onChange: (value: string) => void;
  ariaLabel?: string;
}) {
  const t = useTranslations("Components");
  const showPanels = items.some((item) => item.content !== undefined);

  return (
    <Tabs
      value={value}
      onChange={(next) => {
        if (next !== null) onChange(next);
      }}
      keepMounted={false}
    >
      <Tabs.List aria-label={ariaLabel ?? t("nav.sections")}>
        {items.map((item) => (
          <Tabs.Tab
            key={item.value}
            value={item.value}
            rightSection={item.badge}
          >
            {item.label}
          </Tabs.Tab>
        ))}
      </Tabs.List>
      {showPanels &&
        items.map((item) => (
          <Tabs.Panel key={item.value} value={item.value} pt="md">
            {item.content}
          </Tabs.Panel>
        ))}
    </Tabs>
  );
}
