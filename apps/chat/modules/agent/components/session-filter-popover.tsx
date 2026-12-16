"use client";

import {
  ActionIcon,
  Button,
  Group,
  MultiSelect,
  Popover,
  Select,
  Stack,
  TextInput,
} from "@mantine/core";
import { IconFilter, IconSearch } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import {
  countActiveFilters,
  emptySessionFilter,
  type SessionFilter,
  type TimeRange,
} from "../lib/session-filter";

export function SessionFilterPopover({
  filter,
  agents,
  onChange,
}: {
  filter: SessionFilter;
  agents: { value: string; label: string }[];
  onChange: (filter: SessionFilter) => void;
}) {
  const t = useTranslations("Agent");
  const [opened, setOpened] = useState(false);
  const active = countActiveFilters(filter);

  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      width={260}
      position="right-start"
      shadow="md"
    >
      <Popover.Target>
        <ActionIcon
          variant={active > 0 ? "light" : "subtle"}
          color={active > 0 ? "blue" : "gray"}
          size="sm"
          aria-label={t("filterConversations")}
          onClick={() => setOpened((current) => !current)}
        >
          <IconFilter size={16} aria-hidden />
        </ActionIcon>
      </Popover.Target>
      <Popover.Dropdown p="sm">
        <Stack gap="xs">
          <TextInput
            type="search"
            size="xs"
            label={t("filterSearch")}
            placeholder={t("filterSearchPlaceholder")}
            leftSection={<IconSearch size={14} aria-hidden />}
            value={filter.query}
            onChange={(event) =>
              onChange({ ...filter, query: event.currentTarget.value })
            }
          />
          {agents.length > 1 && (
            <MultiSelect
              size="xs"
              searchable
              clearable
              label={t("filterByAgent")}
              placeholder={t("anyAgent")}
              data={agents}
              value={filter.agentIDs}
              onChange={(agentIDs) => onChange({ ...filter, agentIDs })}
              comboboxProps={{ withinPortal: false }}
            />
          )}
          <Select
            size="xs"
            allowDeselect={false}
            label={t("filterTime")}
            data={[
              { value: "any", label: t("timeAny") },
              { value: "today", label: t("timeToday") },
              { value: "week", label: t("timeWeek") },
              { value: "month", label: t("timeMonth") },
            ]}
            value={filter.time}
            onChange={(value) =>
              onChange({
                ...filter,
                time: (value ?? "any") as TimeRange,
              })
            }
            comboboxProps={{ withinPortal: false }}
          />
          <Group justify="flex-end" mt={4}>
            <Button
              variant="subtle"
              size="compact-xs"
              disabled={active === 0}
              onClick={() => onChange(emptySessionFilter)}
            >
              {t("clearFilters")}
            </Button>
          </Group>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
