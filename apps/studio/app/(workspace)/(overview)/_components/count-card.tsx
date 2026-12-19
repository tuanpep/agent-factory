"use client";

import {
  Anchor,
  Box,
  Button,
  Card,
  Skeleton,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { useTranslations } from "next-intl";
import Link from "next/link";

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
  const t = useTranslations("Overview");
  const tCommon = useTranslations("Common");
  const failed = resource.data === undefined && resource.error !== undefined;
  const loading = resource.data === undefined && !failed;

  return (
    <Card withBorder padding="md" radius="sm">
      <Stack gap="xs" h="100%" justify="space-between">
        <Text size="sm" c="dimmed" fw={500}>
          {title}
        </Text>
        {failed ? (
          <Stack gap="xs">
            <Text size="xs" fw={500}>
              {tCommon("loadFailed")}
            </Text>
            <Text size="xs" c="red">
              {errorMessage(resource.error)}
            </Text>
            <Button
              variant="default"
              size="xs"
              w="fit-content"
              onClick={resource.reload}
            >
              {tCommon("retry")}
            </Button>
          </Stack>
        ) : loading ? (
          <Box role="status" aria-label={tCommon("loading")}>
            <Skeleton height={32} width={72} aria-hidden />
          </Box>
        ) : (
          <Title order={2} size="h2">
            {count}
          </Title>
        )}
        <Anchor component={Link} href={href} size="sm">
          {t("cards.open", { name: title })}
        </Anchor>
      </Stack>
    </Card>
  );
}
