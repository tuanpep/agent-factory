"use client";

import {
  ActionIcon,
  Box,
  Button,
  Group,
  Input,
  Select,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { Permission } from "@xone/contracts/permission";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useId } from "react";

import { ruleLabel, type RuleRow } from "../_lib/rules";
import { OrderedList } from "./ordered-list";

/** Ordered permission rules editor shared by agents, registry policies and platform settings. */
export function PermissionRulesEditor({
  label,
  rows,
  onChange,
  error,
  description,
  disabled,
  id,
}: {
  label: string;
  rows: RuleRow[];
  onChange: (rows: RuleRow[]) => void;
  error?: string;
  description?: string;
  disabled?: boolean;
  id?: string;
}) {
  const t = useTranslations("Rules");
  const generatedId = useId();
  const baseId = id ?? generatedId;
  const descriptionId = `${baseId}-description`;
  const errorId = `${baseId}-error`;
  const describedBy = error ? `${descriptionId} ${errorId}` : descriptionId;

  const nameOf = (row: RuleRow, index: number) =>
    ruleLabel(row, t("row", { count: index + 1 }));

  const patch = (index: number, change: Partial<RuleRow>) =>
    onChange(
      rows.map((row, at) => (at === index ? { ...row, ...change } : row)),
    );

  const move = (from: number, to: number) => {
    if (to < 0 || to >= rows.length || from === to) return;
    const next = [...rows];
    const [moved] = next.splice(from, 1);
    if (moved) next.splice(to, 0, moved);
    onChange(next);
  };

  const actionData = Permission.Action.options.map((value) => ({
    value,
    label: t(value),
  }));

  return (
    <Box id={id}>
      <Input.Wrapper
        id={baseId}
        label={label}
        error={error}
        description={description ?? t("hint")}
        descriptionProps={{ id: descriptionId }}
        errorProps={{ id: errorId, role: "alert" }}
      >
        <Stack gap="xs" mt={4}>
          {rows.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t("empty")}
            </Text>
          ) : (
            <OrderedList
              label={label}
              describedBy={describedBy}
              items={rows}
              getKey={(_row, index) => `rule-${index}`}
              getLabel={nameOf}
              onMove={move}
              disabled={disabled}
            >
              {(row, index) => (
                <Group gap="xs" align="flex-end" wrap="wrap">
                  <TextInput
                    aria-label={t("tool")}
                    placeholder={t("toolPlaceholder")}
                    value={row.tool}
                    onChange={(event) =>
                      patch(index, { tool: event.currentTarget.value })
                    }
                    disabled={disabled}
                    size="sm"
                    style={{ flex: "1 1 140px", minWidth: 0 }}
                  />
                  <TextInput
                    aria-label={t("pattern")}
                    placeholder={t("patternPlaceholder")}
                    value={row.pattern}
                    onChange={(event) =>
                      patch(index, { pattern: event.currentTarget.value })
                    }
                    disabled={disabled}
                    size="sm"
                    style={{ flex: "1 1 140px", minWidth: 0 }}
                  />
                  <Select
                    aria-label={t("action")}
                    data={actionData}
                    value={row.action}
                    onChange={(value) => {
                      if (!value) return;
                      patch(index, { action: Permission.Action.parse(value) });
                    }}
                    allowDeselect={false}
                    disabled={disabled}
                    size="sm"
                    w={120}
                  />
                  <ActionIcon
                    variant="subtle"
                    color="red"
                    size="lg"
                    aria-label={t("remove", { name: nameOf(row, index) })}
                    onClick={() =>
                      onChange(rows.filter((_, at) => at !== index))
                    }
                    disabled={disabled}
                  >
                    <IconTrash size={16} aria-hidden />
                  </ActionIcon>
                </Group>
              )}
            </OrderedList>
          )}
          <Button
            type="button"
            variant="light"
            size="sm"
            w="fit-content"
            leftSection={<IconPlus size={16} aria-hidden />}
            onClick={() =>
              onChange([...rows, { tool: "", pattern: "", action: "ask" }])
            }
            disabled={disabled}
          >
            {t("add")}
          </Button>
        </Stack>
      </Input.Wrapper>
    </Box>
  );
}

/** Earlier name kept for existing feature imports. */
export const RulesEditor = PermissionRulesEditor;
