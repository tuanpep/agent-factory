"use client";

import {
  MultiSelect,
  NumberInput,
  Select,
  Stack,
  Switch,
  TextInput,
  Textarea,
} from "@mantine/core";

export type RunInputFieldOption = {
  value: string;
  label: string;
  raw: unknown;
};

export type RunInputField = {
  name: string;
  kind: "string" | "enum" | "number" | "integer" | "boolean" | "multi" | "json";
  label: string;
  description?: string;
  required: boolean;
  format?: string;
  options?: RunInputFieldOption[];
  defaultValue?: unknown;
};

/** Renders declared run-input fields from a JSON Schema as a Mantine form. */
export function RunInputForm({
  fields,
  values,
  onChange,
  disabled = false,
}: {
  fields: readonly RunInputField[];
  values: Record<string, unknown>;
  onChange: (values: Record<string, unknown>) => void;
  disabled?: boolean;
}) {
  if (!fields.length) return null;
  const valueOf = (field: RunInputField) =>
    values[field.name] !== undefined ? values[field.name] : field.defaultValue;
  const set = (name: string, value: unknown) =>
    onChange({
      ...values,
      [name]: value,
    });
  const optionValue = (field: RunInputField, raw: unknown) =>
    field.options?.find((option) => option.raw === raw || option.value === raw)
      ?.value;
  const rawValue = (field: RunInputField, value: string) =>
    field.options?.find((option) => option.value === value)?.raw ?? value;

  return (
    <Stack gap="xs">
      {fields.map((field) => {
        const value = valueOf(field);
        const label = field.label;
        if (field.kind === "enum") {
          return (
            <Select
              key={field.name}
              label={label}
              description={field.description}
              required={field.required}
              data={(field.options ?? []).map((option) => ({
                value: option.value,
                label: option.label,
              }))}
              value={optionValue(field, value) ?? null}
              onChange={(next) =>
                set(
                  field.name,
                  next === null ? undefined : rawValue(field, next),
                )
              }
              allowDeselect={!field.required}
              disabled={disabled}
            />
          );
        }
        if (field.kind === "multi") {
          return (
            <MultiSelect
              key={field.name}
              label={label}
              description={field.description}
              required={field.required}
              data={(field.options ?? []).map((option) => ({
                value: option.value,
                label: option.label,
              }))}
              value={
                Array.isArray(value)
                  ? value.map(
                      (item) => optionValue(field, item) ?? String(item),
                    )
                  : []
              }
              onChange={(next) =>
                set(
                  field.name,
                  next.map((item) => rawValue(field, item)),
                )
              }
              disabled={disabled}
            />
          );
        }
        if (field.kind === "number" || field.kind === "integer") {
          return (
            <NumberInput
              key={field.name}
              label={label}
              description={field.description}
              required={field.required}
              value={
                typeof value === "number" || typeof value === "string"
                  ? value
                  : ""
              }
              onChange={(next) =>
                set(
                  field.name,
                  next === "" || next === undefined ? undefined : Number(next),
                )
              }
              allowDecimal={field.kind !== "integer"}
              disabled={disabled}
            />
          );
        }
        if (field.kind === "boolean") {
          return (
            <Switch
              key={field.name}
              label={label}
              description={field.description}
              checked={value === true}
              onChange={(event) => set(field.name, event.currentTarget.checked)}
              disabled={disabled}
            />
          );
        }
        if (field.kind === "json") {
          return (
            <Textarea
              key={field.name}
              label={label}
              description={field.description}
              required={field.required}
              value={
                typeof value === "string"
                  ? value
                  : value === undefined
                    ? ""
                    : JSON.stringify(value, null, 2)
              }
              onChange={(event) => {
                const text = event.currentTarget.value;
                if (text === "") return set(field.name, undefined);
                try {
                  set(field.name, JSON.parse(text));
                } catch {
                  set(field.name, text);
                }
              }}
              autosize
              minRows={2}
              disabled={disabled}
            />
          );
        }
        return (
          <TextInput
            key={field.name}
            label={label}
            description={field.description}
            required={field.required}
            type={field.format === "date" ? "date" : "text"}
            value={value === undefined || value === null ? "" : String(value)}
            onChange={(event) => {
              const text = event.currentTarget.value;
              set(
                field.name,
                text === "" && !field.required ? undefined : text,
              );
            }}
            disabled={disabled}
          />
        );
      })}
    </Stack>
  );
}
