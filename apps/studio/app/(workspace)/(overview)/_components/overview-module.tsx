"use client";

import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  Skeleton,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { useTranslations } from "next-intl";
import Link from "next/link";
import type { ReactNode } from "react";

import { errorMessage } from "@/app/_lib/errors";
import type { Loadable } from "./overview-resources";

function RowsSkeleton() {
  const t = useTranslations("Common");
  return (
    <Stack gap="xs" role="status" aria-label={t("loading")}>
      {[0, 1, 2].map((row) => (
        <Skeleton
          key={row}
          height={16}
          width={`${70 - row * 10}%`}
          aria-hidden
        />
      ))}
    </Stack>
  );
}

function ModuleError({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry: () => void;
}) {
  const t = useTranslations("Common");
  return (
    <Alert color="red" title={t("loadFailed")}>
      <Stack gap="sm">
        <Text size="sm">{errorMessage(error)}</Text>
        <Button variant="default" size="xs" w="fit-content" onClick={onRetry}>
          {t("retry")}
        </Button>
      </Stack>
    </Alert>
  );
}

export function Loaded({
  resource,
  children,
}: {
  resource: Loadable;
  children: ReactNode;
}) {
  if (resource.data === undefined) {
    return resource.error === undefined ? (
      <RowsSkeleton />
    ) : (
      <ModuleError error={resource.error} onRetry={resource.reload} />
    );
  }
  return <>{children}</>;
}

export function AttentionList({ children }: { children: ReactNode }) {
  return (
    <Stack
      component="ul"
      gap="xs"
      style={{ listStyle: "none", margin: 0, padding: 0 }}
    >
      {children}
    </Stack>
  );
}

export function ModuleCard({
  title,
  description,
  count,
  href,
  shortcut,
  children,
}: {
  title: string;
  description: string;
  count?: number;
  href: string;
  shortcut: string;
  children: ReactNode;
}) {
  const t = useTranslations("Overview");
  return (
    <Card
      component="section"
      aria-label={title}
      withBorder
      padding="md"
      radius="sm"
    >
      <Stack gap="sm">
        <Group justify="space-between" align="flex-start" gap="sm" wrap="wrap">
          <Stack gap={4} miw={0}>
            <Title order={2} size="h4">
              {title}
            </Title>
            <Text size="sm" c="dimmed">
              {description}
            </Text>
          </Stack>
          <Group gap="sm" wrap="nowrap">
            {count !== undefined && (
              <Badge variant="light" color="gray">
                {t("total", { count })}
              </Badge>
            )}
            <Anchor component={Link} href={href} size="sm">
              {shortcut}
            </Anchor>
          </Group>
        </Group>
        {children}
      </Stack>
    </Card>
  );
}
