"use client";

import { NavLink, Stack } from "@mantine/core";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

export type SectionNavItem = {
  id: string;
  label: string;
  badge?: ReactNode;
};

/** Anchor section list for large editors; each link deep-links with `#section`. */
export function SectionNav({
  items,
  active,
  onSelect,
  ariaLabel,
}: {
  items: SectionNavItem[];
  active?: string;
  onSelect?: (id: string) => void;
  ariaLabel?: string;
}) {
  const t = useTranslations("Components");

  return (
    <nav aria-label={ariaLabel ?? t("nav.sections")}>
      <Stack gap={2}>
        {items.map((item) => (
          <NavLink
            key={item.id}
            component="a"
            href={`#${item.id}`}
            label={item.label}
            rightSection={item.badge}
            active={active === item.id}
            aria-current={active === item.id ? "location" : undefined}
            onClick={() => onSelect?.(item.id)}
          />
        ))}
      </Stack>
    </nav>
  );
}
