"use client";

import { ActionIcon, Box, Group, Stack } from "@mantine/core";
import { IconArrowDown, IconArrowUp } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

/** Order-sensitive list with explicit up/down buttons named after each item. */
export function OrderedList<T>({
  items,
  getKey,
  getLabel,
  onMove,
  label,
  describedBy,
  children,
  disabled,
}: {
  items: T[];
  getKey: (item: T, index: number) => string;
  getLabel: (item: T, index: number) => string;
  onMove: (from: number, to: number) => void;
  label: string;
  describedBy?: string;
  children: (item: T, index: number) => ReactNode;
  disabled?: boolean;
}) {
  const t = useTranslations("Components");

  return (
    <Stack
      component="ol"
      gap="xs"
      aria-label={label}
      aria-describedby={describedBy}
      style={{ margin: 0, padding: 0, listStyle: "none" }}
    >
      {items.map((item, index) => {
        const name = getLabel(item, index);
        return (
          <Group
            key={getKey(item, index)}
            component="li"
            gap="xs"
            wrap="nowrap"
            align="flex-start"
          >
            <Box style={{ flex: 1, minWidth: 0 }}>{children(item, index)}</Box>
            <Group gap={4} wrap="nowrap">
              <ActionIcon
                variant="subtle"
                size="lg"
                aria-label={t("order.moveUp", { name })}
                onClick={() => onMove(index, index - 1)}
                disabled={disabled || index === 0}
              >
                <IconArrowUp size={16} aria-hidden />
              </ActionIcon>
              <ActionIcon
                variant="subtle"
                size="lg"
                aria-label={t("order.moveDown", { name })}
                onClick={() => onMove(index, index + 1)}
                disabled={disabled || index === items.length - 1}
              >
                <IconArrowDown size={16} aria-hidden />
              </ActionIcon>
            </Group>
          </Group>
        );
      })}
    </Stack>
  );
}
