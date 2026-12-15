"use client";

import {
  ActionIcon,
  Button,
  Group,
  Input,
  Select,
  Stack,
  TextInput,
} from "@mantine/core";
import { Permission } from "@xone/contracts/permission";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";

import type { RuleRow } from "./rules";

export function RulesEditor({
  label,
  rows,
  onChange,
  error,
}: {
  label: string;
  rows: RuleRow[];
  onChange: (rows: RuleRow[]) => void;
  error?: string;
}) {
  const t = useTranslations("Rules");
  const set = (index: number, patch: Partial<RuleRow>) =>
    onChange(
      rows.map((row, at) => (at === index ? { ...row, ...patch } : row)),
    );

  return (
    <Input.Wrapper label={label} error={error}>
      <Stack gap="xs" align="flex-start">
        {rows.map((row, index) => (
          <Group key={index} gap="xs" wrap="nowrap" w="100%">
            <TextInput
              aria-label={t("tool")}
              placeholder={t("tool")}
              value={row.tool}
              onChange={(event) =>
                set(index, { tool: event.currentTarget.value })
              }
              flex={1}
            />
            <TextInput
              aria-label={t("pattern")}
              placeholder={t("pattern")}
              value={row.pattern}
              onChange={(event) =>
                set(index, { pattern: event.currentTarget.value })
              }
              flex={1}
            />
            <Select
              aria-label={t("action")}
              data={Permission.Action.options.map((value) => ({
                value,
                label: t(value),
              }))}
              value={row.action}
              onChange={(value) =>
                set(index, { action: Permission.Action.parse(value) })
              }
              allowDeselect={false}
              w={120}
            />
            <ActionIcon
              variant="subtle"
              color="red"
              aria-label={t("remove")}
              onClick={() => onChange(rows.filter((_, at) => at !== index))}
            >
              <IconTrash size={16} aria-hidden />
            </ActionIcon>
          </Group>
        ))}
        <Button
          variant="light"
          leftSection={<IconPlus size={16} aria-hidden />}
          onClick={() =>
            onChange([...rows, { tool: "", pattern: "", action: "ask" }])
          }
        >
          {t("add")}
        </Button>
      </Stack>
    </Input.Wrapper>
  );
}
