"use client";

import { Center, Group, Stack, Text } from "@mantine/core";
import type { ReactNode } from "react";

import { DuckMark } from "./duck-mark";

/** Centered sign-in column shared by Chat and Studio. */
export function AuthPage({
  name,
  children,
}: {
  name: string;
  children: ReactNode;
}) {
  return (
    <Center mih="100dvh" px="md" py="xl">
      <Stack w="100%" maw={360} gap="xl">
        <Group gap="sm">
          <DuckMark />
          <Text fw={600}>{name}</Text>
        </Group>
        {children}
      </Stack>
    </Center>
  );
}
