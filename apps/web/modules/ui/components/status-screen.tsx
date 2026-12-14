"use client";

import { Button, Center, Group, Stack, Text, Title } from "@mantine/core";
import Link from "next/link";
import type { ReactNode } from "react";

export function StatusScreen({
  code,
  title,
  homeLabel,
  action,
}: {
  code?: string;
  title: string;
  homeLabel: string;
  action?: ReactNode;
}) {
  return (
    <Center mih="60vh" p="md">
      <Stack align="center" gap="md">
        {code ? (
          <Text c="dimmed" fw={600} size="xl">
            {code}
          </Text>
        ) : null}
        <Title order={1} size="h3" ta="center">
          {title}
        </Title>
        <Group>
          {action}
          <Button component={Link} href="/" variant="default">
            {homeLabel}
          </Button>
        </Group>
      </Stack>
    </Center>
  );
}
