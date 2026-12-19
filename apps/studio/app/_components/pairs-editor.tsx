"use client";

import {
  ActionIcon,
  Button,
  Group,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useId } from "react";

export type PairRow = { key: string; value: string };

/** Key/value row editor for simple maps such as fixed query parameters and headers. */
export function PairsEditor({
  label,
  value,
  onChange,
  error,
  disabled,
  id,
}: {
  label: string;
  value: PairRow[];
  onChange: (value: PairRow[]) => void;
  error?: string;
  disabled?: boolean;
  id?: string;
}) {
  const t = useTranslations("Components");
  const generatedId = useId();
  const errorId = `${id ?? generatedId}-error`;

  function update(index: number, patch: Partial<PairRow>) {
    onChange(
      value.map((row, rowIndex) =>
        rowIndex === index ? { ...row, ...patch } : row,
      ),
    );
  }

  return (
    <Stack
      gap="xs"
      id={id}
      role="group"
      aria-label={label}
      aria-describedby={error ? errorId : undefined}
    >
      {value.map((row, index) => {
        const number = index + 1;
        return (
          <Group key={index} gap="xs" align="flex-start" wrap="nowrap">
            <TextInput
              aria-label={t("pairs.key", { count: number })}
              placeholder={t("pairs.keyPlaceholder")}
              value={row.key}
              onChange={(event) =>
                update(index, { key: event.currentTarget.value })
              }
              disabled={disabled}
              style={{ flex: 1, minWidth: 0 }}
            />
            <TextInput
              aria-label={t("pairs.value", { count: number })}
              placeholder={t("pairs.valuePlaceholder")}
              value={row.value}
              onChange={(event) =>
                update(index, { value: event.currentTarget.value })
              }
              disabled={disabled}
              style={{ flex: 1, minWidth: 0 }}
            />
            <ActionIcon
              variant="subtle"
              color="red"
              size="lg"
              aria-label={t("pairs.remove", { count: number })}
              onClick={() =>
                onChange(value.filter((_, rowIndex) => rowIndex !== index))
              }
              disabled={disabled}
            >
              <IconTrash size={16} aria-hidden />
            </ActionIcon>
          </Group>
        );
      })}
      {error && (
        <Text id={errorId} size="sm" c="red" role="alert">
          {error}
        </Text>
      )}
      <Button
        type="button"
        variant="default"
        size="xs"
        w="fit-content"
        leftSection={<IconPlus size={14} aria-hidden />}
        onClick={() => onChange([...value, { key: "", value: "" }])}
        disabled={disabled}
      >
        {t("pairs.add")}
      </Button>
    </Stack>
  );
}
