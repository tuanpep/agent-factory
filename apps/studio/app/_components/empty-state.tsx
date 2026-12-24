"use client";

import { Button, Stack, Text, Title } from "@mantine/core";
import { useTranslations } from "next-intl";
import Link from "next/link";
import type { ReactNode } from "react";

export type EmptyTone = "global" | "filtered" | "notFound";

/** Short empty body: global create CTA, filtered clear action, or not-found. */
export function EmptyState({
  title,
  description,
  tone = "global",
  action,
  onClearFilters,
}: {
  title: string;
  description?: string;
  tone?: EmptyTone;
  action?: { label: string; href: string; icon?: ReactNode };
  onClearFilters?: () => void;
}) {
  const t = useTranslations("Common");
  const filtered = tone === "filtered";

  return (
    <Stack
      gap="sm"
      py="xl"
      className="studio-surface"
      align="center"
      ta="center"
    >
      {/* A missing or refused item is the whole page, so its words are the page heading. */}
      <Title order={tone === "notFound" ? 1 : 2} size="h4">
        {title}
      </Title>
      {description && (
        <Text size="sm" c="dimmed">
          {description}
        </Text>
      )}
      {filtered && onClearFilters ? (
        <Button variant="default" w="fit-content" onClick={onClearFilters}>
          {t("clearFilters")}
        </Button>
      ) : (
        action && (
          <Button
            component={Link}
            href={action.href}
            leftSection={action.icon}
            w="fit-content"
          >
            {action.label}
          </Button>
        )
      )}
    </Stack>
  );
}
