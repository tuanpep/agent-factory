"use client";

import {
  ActionIcon,
  Button,
  Checkbox,
  Group,
  NativeSelect,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { JsonField } from "./json-field";

const PARAM_TYPES = ["string", "number", "integer", "boolean"] as const;
type ParamType = (typeof PARAM_TYPES)[number];

type ParamRow = {
  name: string;
  type: ParamType;
  required: boolean;
  description: string;
};

const TOP_LEVEL_KEYS = new Set([
  "type",
  "properties",
  "required",
  "additionalProperties",
  "description",
]);
const PROPERTY_KEYS = new Set(["type", "description"]);
const EMPTY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {},
  required: [],
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isParamType(value: unknown): value is ParamType {
  return (PARAM_TYPES as readonly unknown[]).includes(value);
}

/** True when the value is a flat object JSON Schema that can be edited as rows. */
export function isFlatSchema(value: unknown): value is Record<string, unknown> {
  if (value === undefined) return true;
  if (!isPlainObject(value)) return false;
  if (Object.keys(value).some((key) => !TOP_LEVEL_KEYS.has(key))) return false;
  if (value.type !== undefined && value.type !== "object") return false;
  if (
    value.description !== undefined &&
    typeof value.description !== "string"
  ) {
    return false;
  }
  if (
    value.additionalProperties !== undefined &&
    typeof value.additionalProperties !== "boolean"
  ) {
    return false;
  }
  if (
    value.required !== undefined &&
    (!Array.isArray(value.required) ||
      !value.required.every((item) => typeof item === "string"))
  ) {
    return false;
  }
  if (value.properties !== undefined) {
    if (!isPlainObject(value.properties)) return false;
    for (const property of Object.values(value.properties)) {
      if (!isPlainObject(property)) return false;
      if (Object.keys(property).some((key) => !PROPERTY_KEYS.has(key))) {
        return false;
      }
      if (property.type !== undefined && !isParamType(property.type)) {
        return false;
      }
      if (
        property.description !== undefined &&
        typeof property.description !== "string"
      ) {
        return false;
      }
    }
  }
  return true;
}

function rowsFromSchema(value: unknown): ParamRow[] {
  if (!isPlainObject(value) || !isPlainObject(value.properties)) return [];
  const required = new Set(
    Array.isArray(value.required)
      ? value.required.filter(
          (item): item is string => typeof item === "string",
        )
      : [],
  );
  return Object.entries(value.properties).map(([name, raw]) => {
    const property = isPlainObject(raw) ? raw : {};
    return {
      name,
      type: isParamType(property.type) ? property.type : "string",
      required: required.has(name),
      description:
        typeof property.description === "string" ? property.description : "",
    };
  });
}

function baseSchema(value: unknown): Record<string, unknown> {
  return value === undefined
    ? { ...EMPTY_SCHEMA, properties: {}, required: [] }
    : (value as Record<string, unknown>);
}

function rowsToSchema(
  base: unknown,
  rows: ParamRow[],
): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const row of rows) {
    const name = row.name.trim();
    if (name === "") continue;
    const property: Record<string, unknown> = { type: row.type };
    if (row.description.trim() !== "") property.description = row.description;
    properties[name] = property;
    if (row.required) required.push(name);
  }
  const current = baseSchema(base);
  return {
    ...current,
    type: current.type ?? "object",
    properties,
    required,
  };
}

function stringifySchema(value: unknown): string {
  return JSON.stringify(value === undefined ? EMPTY_SCHEMA : value, null, 2);
}

function draftRow(): ParamRow {
  return { name: "", type: "string", required: false, description: "" };
}

type RawState = { source: unknown; text: string };

/**
 * Flat JSON-Schema object builder (name/type/required/description). Falls back
 * to `JsonField` for unsupported schemas so the original definition is preserved.
 */
export function SchemaParamsEditor({
  value,
  onChange,
  label,
  description,
  error,
  disabled,
  id,
}: {
  value: unknown;
  onChange: (value: unknown) => void;
  label?: string;
  description?: string;
  error?: string;
  disabled?: boolean;
  id?: string;
}) {
  const t = useTranslations("Components");
  const generatedId = useId();
  const errorId = `${id ?? generatedId}-error`;
  const groupLabel = label ?? t("schema.label");
  const [jsonMode, setJsonMode] = useState(
    value !== undefined && !isFlatSchema(value),
  );
  const [draft, setDraft] = useState<ParamRow | null>(null);
  const [rawState, setRawState] = useState<RawState | null>(null);

  const rows = rowsFromSchema(value);
  const allRows = draft ? [...rows, draft] : rows;
  const supported = isFlatSchema(value);
  const showJson = jsonMode || !supported;
  const raw =
    rawState !== null && rawState.source === value
      ? rawState.text
      : stringifySchema(value);

  function updateRow(index: number, patch: Partial<ParamRow>) {
    if (index < rows.length) {
      const nextRows = rows.map((row, rowIndex) =>
        rowIndex === index ? { ...row, ...patch } : row,
      );
      onChange(rowsToSchema(value, nextRows));
      return;
    }
    if (!draft) return;
    const nextDraft = { ...draft, ...patch };
    if (nextDraft.name.trim() === "") {
      setDraft(nextDraft);
      return;
    }
    setDraft(null);
    onChange(rowsToSchema(value, [...rows, nextDraft]));
  }

  function removeRow(index: number) {
    if (index < rows.length) {
      onChange(
        rowsToSchema(
          value,
          rows.filter((_, rowIndex) => rowIndex !== index),
        ),
      );
      return;
    }
    setDraft(null);
  }

  function editJson() {
    setRawState(null);
    setDraft(null);
    setJsonMode(true);
  }

  function editRows() {
    setDraft(null);
    setRawState(null);
    setJsonMode(false);
  }

  function changeRaw(nextText: string) {
    try {
      const parsed: unknown = JSON.parse(nextText);
      setRawState({ source: parsed, text: nextText });
      onChange(parsed);
    } catch {
      setRawState({ source: value, text: nextText });
    }
  }

  if (showJson) {
    return (
      <Stack gap="xs" id={id}>
        <JsonField
          label={groupLabel}
          description={description}
          value={raw}
          onChange={changeRaw}
          error={error}
          disabled={disabled}
        />
        {supported && (
          <Button
            type="button"
            variant="subtle"
            size="xs"
            w="fit-content"
            onClick={editRows}
            disabled={disabled}
          >
            {t("schema.editRows")}
          </Button>
        )}
      </Stack>
    );
  }

  return (
    <Stack
      gap="xs"
      id={id}
      role="group"
      aria-label={groupLabel}
      aria-describedby={error ? errorId : undefined}
    >
      <Group justify="space-between" align="flex-start" gap="sm" wrap="wrap">
        <Stack gap={0}>
          <Text fw={600} size="sm">
            {groupLabel}
          </Text>
          {description && (
            <Text size="sm" c="dimmed">
              {description}
            </Text>
          )}
        </Stack>
        <Button
          type="button"
          variant="subtle"
          size="xs"
          onClick={editJson}
          disabled={disabled}
        >
          {t("schema.editJson")}
        </Button>
      </Group>
      {allRows.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t("schema.empty")}
        </Text>
      ) : (
        allRows.map((row, index) => {
          const number = index + 1;
          return (
            <Group key={index} gap="xs" align="flex-end" wrap="wrap">
              <TextInput
                aria-label={t("schema.name", { count: number })}
                value={row.name}
                onChange={(event) =>
                  updateRow(index, { name: event.currentTarget.value })
                }
                disabled={disabled}
                style={{ flex: "1 1 120px", minWidth: 0 }}
              />
              <NativeSelect
                aria-label={t("schema.type", { count: number })}
                data={[...PARAM_TYPES]}
                value={row.type}
                onChange={(event) => {
                  const nextType = event.currentTarget.value;
                  if (isParamType(nextType)) {
                    updateRow(index, { type: nextType });
                  }
                }}
                disabled={disabled}
                w={120}
              />
              <Checkbox
                aria-label={t("schema.required", { count: number })}
                checked={row.required}
                onChange={(event) =>
                  updateRow(index, { required: event.currentTarget.checked })
                }
                disabled={disabled}
                mb={6}
              />
              <TextInput
                aria-label={t("schema.description", { count: number })}
                value={row.description}
                onChange={(event) =>
                  updateRow(index, { description: event.currentTarget.value })
                }
                disabled={disabled}
                style={{ flex: "1 1 120px", minWidth: 0 }}
              />
              <ActionIcon
                variant="subtle"
                color="red"
                size="lg"
                aria-label={t("schema.remove", {
                  name: row.name || `#${number}`,
                })}
                onClick={() => removeRow(index)}
                disabled={disabled}
              >
                <IconTrash size={16} aria-hidden />
              </ActionIcon>
            </Group>
          );
        })
      )}
      <Button
        type="button"
        variant="default"
        size="xs"
        w="fit-content"
        leftSection={<IconPlus size={14} aria-hidden />}
        onClick={() => setDraft((current) => current ?? draftRow())}
        disabled={disabled || draft !== null}
      >
        {t("schema.add")}
      </Button>
      {error && (
        <Text id={errorId} size="sm" c="red" role="alert">
          {error}
        </Text>
      )}
    </Stack>
  );
}
