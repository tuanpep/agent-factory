"use client";

import { Group, Stack, Text, Title } from "@mantine/core";
import { useId, type ReactNode } from "react";

/** Form region with a heading; proximity only-no nested card chrome. */
export function FormSection({
  id,
  title,
  description,
  actions,
  children,
}: {
  id?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const generatedId = useId();
  const sectionId = id ?? generatedId;
  const titleId = `${sectionId}-title`;

  return (
    <Stack
      id={sectionId}
      gap="md"
      component="section"
      aria-labelledby={titleId}
    >
      <Stack gap={4}>
        <Group justify="space-between" align="flex-start" gap="sm" wrap="wrap">
          <Stack gap={4}>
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
