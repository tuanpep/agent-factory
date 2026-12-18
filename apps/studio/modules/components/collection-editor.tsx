"use client";

import { Button, Stack, Text } from "@mantine/core";
import { IconPlus } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { FormSection } from "./form-section";

/** Collection section: add action in the header, empty state, and item cards. */
export function CollectionEditor({
  title,
  description,
  id,
  isEmpty,
  addLabel,
  onAdd,
  addDisabled,
  emptyTitle,
  emptyDescription,
  children,
}: {
  title: string;
  description?: string;
  id?: string;
  isEmpty: boolean;
  addLabel?: string;
  onAdd?: () => void;
  addDisabled?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  children: ReactNode;
}) {
  const t = useTranslations("Components");
  const addButton =
    onAdd && addLabel ? (
      <Button
        type="button"
        variant="default"
        size="sm"
        leftSection={<IconPlus size={16} aria-hidden />}
        onClick={onAdd}
        disabled={addDisabled}
      >
        {addLabel}
      </Button>
    ) : undefined;

  return (
    <FormSection
      id={id}
      title={title}
      description={description}
      actions={addButton}
    >
      {isEmpty ? (
        <Stack gap={4} py="md">
          <Text fw={600}>{emptyTitle ?? t("collection.empty")}</Text>
          {emptyDescription && (
            <Text size="sm" c="dimmed">
              {emptyDescription}
            </Text>
          )}
        </Stack>
      ) : (
        <Stack gap="sm">{children}</Stack>
      )}
    </FormSection>
  );
}
