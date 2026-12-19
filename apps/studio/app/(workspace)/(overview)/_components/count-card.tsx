"use client";

import { Anchor, Box, Card, Skeleton, Stack, Title } from "@mantine/core";
import { useTranslations } from "next-intl";
import Link from "next/link";

import { LoadState } from "@/app/_components/load-state";
import { errorMessage } from "@/app/_lib/errors";
import type { Loadable } from "./overview-resources";

export function CountCard({
  title,
  href,
  count,
  resource,
}: {
  title: string;
  href: string;
  count: number;
  resource: Loadable;
}) {
  const tCommon = useTranslations("Common");
  const failed = resource.data === undefined && resource.error !== undefined;
  const loading = resource.data === undefined && !failed;

  return (
    <Card
      component="section"
      aria-label={title}
      withBorder
      padding="md"
      radius="sm"
    >
      <Stack gap="sm" h="100%" justify="space-between">
        <Anchor component={Link} href={href} size="sm" fw={500}>
          {title}
        </Anchor>
        {failed ? (
          <LoadState
            error={errorMessage(resource.error)}
            onRetry={resource.reload}
          />
        ) : loading ? (
          <Box role="status" aria-label={tCommon("loading")}>
            <Skeleton height={32} width={72} aria-hidden />
          </Box>
        ) : (
          <Title order={2} size="h2">
            {count}
          </Title>
        )}
      </Stack>
    </Card>
  );
}
