"use client";

import { Stack, Text, Title } from "@mantine/core";
import type { ReactNode } from "react";

/** Form region with a heading; proximity only—no nested card chrome. */
export function FormSection({
  id,
  title,
  description,
  children,
}: {
  id?: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <Stack
      id={id}
      gap="md"
      component="section"
      aria-labelledby={id ? `${id}-title` : undefined}
    >
      <Stack gap={4}>
        <Title id={id ? `${id}-title` : undefined} order={2} size="h4">
          {title}
        </Title>
        {description && (
          <Text size="sm" c="dimmed">
            {description}
          </Text>
        )}
      </Stack>
      <Stack gap="sm">{children}</Stack>
    </Stack>
  );
}
