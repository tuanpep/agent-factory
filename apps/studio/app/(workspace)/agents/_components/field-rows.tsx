"use client";

import {
  ActionIcon,
  Box,
  Group,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
} from "@mantine/core";
import { IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";

import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { issueAt, type Issues } from "@/app/_lib/issues";
import type { InputFieldDraft } from "../_lib/agent-form";

const FIELD_TYPES: InputFieldDraft["type"][] = [
  "string",
  "date",
  "number",
  "integer",
  "boolean",
  "enum",
];

export const emptyField = (): InputFieldDraft => ({
  name: "",
  type: "string",
  required: false,
  description: "",
  enumValues: "",
});

/** Editable schema properties, shared by the run input and result declarations. */
export function FieldRows({
  rows,
  onChange,
  issues,
  issuePath,
  title,
  removeLabel,
  disabled,
}: {
  rows: InputFieldDraft[];
  onChange: (rows: InputFieldDraft[]) => void;
  issues: Issues;
  /** Row issues live at `<issuePath>.<index>.name` and `.enumValues`. */
  issuePath: string;
  title: (position: string) => string;
  removeLabel: (position: string) => string;
  disabled?: boolean;
}) {
  const t = useTranslations("Agents.inputs");
  const tTypes = useTranslations("Agents.inputs.types");

  const updateRow = (index: number, patch: Partial<InputFieldDraft>) =>
    onChange(
      rows.map((row, at) => (at === index ? { ...row, ...patch } : row)),
    );

  return (
    <Stack gap="sm">
      {rows.map((field, index) => (
        <Box
          key={index}
          p="sm"
          style={{
            border: "1px solid var(--mantine-color-default-border)",
          }}
        >
          <Stack gap="xs">
            <Group justify="space-between" align="flex-start">
              <Text size="sm" fw={500}>
                {title(String(index + 1))}
              </Text>
              <ActionIcon
                variant="subtle"
                color="red"
                size="lg"
                aria-label={removeLabel(String(index + 1))}
                disabled={disabled}
                onClick={() => onChange(rows.filter((_, at) => at !== index))}
              >
                <IconTrash size={16} aria-hidden />
              </ActionIcon>
            </Group>
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <TextInput
                id={fieldAnchorId(`${issuePath}.${index}.name`)}
                label={t("name")}
                value={field.name}
                error={issueAt(issues, `${issuePath}.${index}.name`)}
                disabled={disabled}
                onChange={(event) =>
                  updateRow(index, { name: event.currentTarget.value })
                }
              />
              <Select
                label={t("type")}
                data={FIELD_TYPES.map((value) => ({
                  value,
                  label: tTypes(value),
                }))}
                value={field.type}
                allowDeselect={false}
                disabled={disabled}
                onChange={(value) => {
                  if (
                    value &&
                    FIELD_TYPES.includes(value as InputFieldDraft["type"])
                  )
                    updateRow(index, {
                      type: value as InputFieldDraft["type"],
                    });
                }}
              />
            </SimpleGrid>
            <TextInput
              label={t("fieldDescription")}
              value={field.description}
              disabled={disabled}
              onChange={(event) =>
                updateRow(index, { description: event.currentTarget.value })
              }
            />
            {field.type === "enum" && (
              <TextInput
                id={fieldAnchorId(`${issuePath}.${index}.enumValues`)}
                label={t("enumValues")}
                description={t("enumValuesHint")}
                value={field.enumValues}
                error={issueAt(issues, `${issuePath}.${index}.enumValues`)}
                disabled={disabled}
                onChange={(event) =>
                  updateRow(index, { enumValues: event.currentTarget.value })
                }
              />
            )}
            <Switch
              label={t("required")}
              checked={field.required}
              disabled={disabled}
              onChange={(event) =>
                updateRow(index, { required: event.currentTarget.checked })
              }
            />
          </Stack>
        </Box>
      ))}
    </Stack>
  );
}
