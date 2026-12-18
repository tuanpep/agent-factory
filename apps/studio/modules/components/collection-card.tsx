"use client";

import {
  ActionIcon,
  Card,
  Collapse,
  Group,
  Text,
  UnstyledButton,
} from "@mantine/core";
import { IconChevronDown, IconTrash } from "@tabler/icons-react";
import { useId, useState, type ReactNode } from "react";

/** Collapsible item card with a header summary and a labelled remove action. */
export function CollectionCard({
  title,
  meta,
  removeLabel,
  onRemove,
  removeDisabled,
  defaultOpen = false,
  children,
}: {
  title: ReactNode;
  meta?: ReactNode;
  removeLabel: string;
  onRemove: () => void;
  removeDisabled?: boolean;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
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
