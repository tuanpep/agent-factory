import { Group, Stack, Title } from "@mantine/core";
import type { ReactNode } from "react";

/** Page title row with optional breadcrumbs above and actions on the right. */
export function PageHeader({
  title,
  breadcrumbs,
  meta,
  actions,
}: {
  title: ReactNode;
  breadcrumbs?: ReactNode;
  /** Inline status beside the title, such as a badge. */
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <Stack gap={6}>
      {breadcrumbs}
      <Group justify="space-between" gap="sm" wrap="wrap">
        <Group gap="xs" wrap="nowrap" miw={0}>
          <Title order={1}>{title}</Title>
          {meta}
        </Group>
        {actions && (
          <Group gap="xs" wrap="wrap">
            {actions}
          </Group>
        )}
      </Group>
    </Stack>
  );
}
