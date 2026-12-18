"use client";

import { Button, Group, Text, TextInput } from "@mantine/core";
import { IconSearch } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";

/** List toolbar with debounced search, filter/sort slots, active filter count and clear action. */
export function ListToolbar({
  searchLabel,
  searchValue = "",
  onSearchChange,
  searchPlaceholder,
  searchDebounceMs = 300,
  filters,
  activeCount = 0,
  onClear,
}: {
  searchLabel: string;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  searchPlaceholder?: string;
  searchDebounceMs?: number;
  filters?: ReactNode;
  activeCount?: number;
  onClear?: () => void;
}) {
  const t = useTranslations("Components");
  const [text, setText] = useState(searchValue);
  const emitted = useRef(searchValue);

  useEffect(() => {
    if (searchValue !== emitted.current) {
      emitted.current = searchValue;
      setText(searchValue);
    }
  }, [searchValue]);

  useEffect(() => {
    if (!onSearchChange || text === emitted.current) return;
    const timer = setTimeout(() => {
      emitted.current = text;
      onSearchChange(text);
    }, searchDebounceMs);
    return () => clearTimeout(timer);
  }, [text, onSearchChange, searchDebounceMs]);

  function clear() {
    setText("");
    emitted.current = "";
    if (searchValue !== "") onSearchChange?.("");
    onClear?.();
  }

  const showClear = Boolean(onClear) && (activeCount > 0 || text !== "");

  return (
    <Group gap="sm" align="flex-end" wrap="wrap">
      <TextInput
        aria-label={searchLabel}
        placeholder={searchPlaceholder ?? t("toolbar.search")}
        leftSection={<IconSearch size={16} aria-hidden />}
        value={text}
        onChange={(event) => setText(event.currentTarget.value)}
        w={260}
      />
      {filters}
      {activeCount > 0 && (
        <Text size="sm" c="dimmed" role="status" aria-live="polite">
          {t("toolbar.activeCount", { count: activeCount })}
        </Text>
      )}
      {showClear && (
        <Button type="button" variant="default" size="sm" onClick={clear}>
          {t("toolbar.clear")}
        </Button>
      )}
    </Group>
  );
}
