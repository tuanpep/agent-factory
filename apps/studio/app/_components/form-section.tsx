"use client";

import { Group, Stack, Text, Title } from "@mantine/core";
import { useId, type ReactNode } from "react";

/** Form region with a heading. Use a surface for top-level editor sections. */
export function FormSection({
  id,
  title,
  description,
  actions,
  surface = true,
  children,
}: {
  id?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
  surface?: boolean;
  children: ReactNode;
}) {
  const generatedId = useId();
  const sectionId = id ?? generatedId;
  const titleId = `${sectionId}-title`;

  return (
    <Stack
      id={sectionId}
      gap="lg"
      component="section"
      aria-labelledby={titleId}
      className={surface ? "studio-surface" : undefined}
    >
      <Stack gap="sm">
        <Group justify="space-between" align="flex-start" gap="sm" wrap="wrap">
          <Stack gap="sm">
            <Title id={titleId} order={2} size="h4">
              {title}
            </Title>
            {description && (
              <Text size="sm" c="dimmed">
                {description}
              </Text>
            )}
          </Stack>
          {actions}
        </Group>
      </Stack>
      <Stack gap="sm">{children}</Stack>
    </Stack>
  );
}
