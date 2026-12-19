"use client";

import { Button, Group, Stack, Textarea } from "@mantine/core";
import { IconBraces } from "@tabler/icons-react";
import { useTranslations } from "next-intl";

function syntaxError(value: string): boolean {
  if (value.trim() === "") return false;
  try {
    JSON.parse(value);
    return false;
  } catch {
    return true;
  }
}

/** Validated monospace JSON textarea with a format action, shown only for explicit Advanced JSON. */
export function JsonField({
  label,
  description,
  value,
  onChange,
  error,
  required,
  placeholder,
  minRows = 6,
  disabled,
  id,
}: {
  label: string;
  description?: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  required?: boolean;
  placeholder?: string;
  minRows?: number;
  disabled?: boolean;
  id?: string;
}) {
  const t = useTranslations("Components");
  const invalid = syntaxError(value);
  const shownError = error ?? (invalid ? t("json.invalid") : undefined);

  function format() {
    if (invalid || value.trim() === "") return;
    onChange(JSON.stringify(JSON.parse(value), null, 2));
  }

  return (
    <Stack gap={4}>
      <Textarea
        id={id}
        label={label}
        description={description}
        required={required}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        error={shownError}
        errorProps={{ role: "alert" }}
        minRows={minRows}
        disabled={disabled}
        spellCheck={false}
        styles={{
          input: {
            fontFamily: "var(--mantine-font-family-monospace)",
            fontSize: "var(--mantine-font-size-sm)",
          },
        }}
      />
      <Group justify="flex-end">
        <Button
          type="button"
          variant="subtle"
          size="xs"
          leftSection={<IconBraces size={14} aria-hidden />}
          onClick={format}
          disabled={disabled || invalid || value.trim() === ""}
        >
          {t("json.format")}
        </Button>
      </Group>
    </Stack>
  );
}
