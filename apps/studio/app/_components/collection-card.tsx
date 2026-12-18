"use client";

import {
  ActionIcon,
  Card,
  Collapse,
  Group,
  Text,
  UnstyledButton,
} from "@mantine/core";
import {
  IconArrowDown,
  IconArrowUp,
  IconChevronDown,
  IconTrash,
} from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useId, useState, type ReactNode } from "react";

export type CollectionOrder = {
  name: string;
  index: number;
  count: number;
  onMove: (from: number, to: number) => void;
  disabled?: boolean;
};

/** Collapsible item card with a header summary, optional reorder controls and a labelled remove action. */
export function CollectionCard({
  title,
  meta,
  removeLabel,
  onRemove,
  removeDisabled,
  defaultOpen = false,
  order,
  children,
}: {
  title: ReactNode;
  meta?: ReactNode;
  removeLabel: string;
  onRemove: () => void;
  removeDisabled?: boolean;
  defaultOpen?: boolean;
  order?: CollectionOrder;
  children: ReactNode;
}) {
  const t = useTranslations("Components");
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();

  return (
    <Card withBorder padding="sm" radius="sm">
      <Group justify="space-between" gap="xs" wrap="nowrap">
        <UnstyledButton
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-controls={bodyId}
          style={{ flex: 1, minWidth: 0 }}
        >
          <Group gap="xs" wrap="nowrap">
            <IconChevronDown
              size={16}
              aria-hidden
              style={{
                flexShrink: 0,
                transform: open ? "rotate(0deg)" : "rotate(-90deg)",
              }}
            />
            <Text fw={600} size="sm" truncate>
              {title}
            </Text>
            {meta}
          </Group>
        </UnstyledButton>
        {order && (
          <Group gap={4} wrap="nowrap">
            <ActionIcon
              variant="subtle"
              size="lg"
              aria-label={t("order.moveUp", { name: order.name })}
              onClick={() => order.onMove(order.index, order.index - 1)}
              disabled={order.disabled || order.index <= 0}
            >
              <IconArrowUp size={16} aria-hidden />
            </ActionIcon>
            <ActionIcon
              variant="subtle"
              size="lg"
              aria-label={t("order.moveDown", { name: order.name })}
              onClick={() => order.onMove(order.index, order.index + 1)}
              disabled={order.disabled || order.index >= order.count - 1}
            >
              <IconArrowDown size={16} aria-hidden />
            </ActionIcon>
          </Group>
        )}
        <ActionIcon
          variant="subtle"
          color="red"
          size="lg"
          aria-label={removeLabel}
          onClick={onRemove}
          disabled={removeDisabled}
        >
          <IconTrash size={16} aria-hidden />
        </ActionIcon>
      </Group>
      <Collapse
        expanded={open}
        id={bodyId}
        transitionDuration={0}
        keepMounted={false}
      >
        <Group pt="sm" align="flex-start">
          {children}
        </Group>
      </Collapse>
    </Card>
  );
}
