"use client";

import { Stack, Table, Text } from "@mantine/core";
import { ContextBudget } from "@xone/contracts/context-budget";
import type { Event } from "@xone/contracts/event";
import { useTranslations } from "next-intl";

/**
 * What each step's request held and what it left out, from the run's recorded events. Shows nothing for a run whose
 * model has no recorded context window.
 */
export function RunContext({ events }: { events: Event.Info[] }) {
  const t = useTranslations("RunContext");
  const selections = events.filter((event) => event.type === "context.selected");
  if (!selections.length) return null;
  return (
    <Stack component="section" aria-label={t("title")} gap={4}>
      <Text size="xs" fw={600} c="dimmed">
        {t("title")}
      </Text>
      {selections.map((selection) => {
        const omitted = selection.entries.filter((entry) => !entry.included);
        return (
          <details key={selection.seq}>
            <summary>
              <Text span size="sm">
                {selection.overflow
                  ? t("overflow", { window: selection.windowTokens })
                  : t("step", {
                      step: selection.step,
                      omitted: omitted.length,
                      window: selection.windowTokens,
                    })}
              </Text>
            </summary>
            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t("category")}</Table.Th>
                  <Table.Th>{t("sent")}</Table.Th>
                  <Table.Th>{t("leftOut")}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {ContextBudget.totals(selection.entries).map((total) => (
                  <Table.Tr key={total.category}>
                    <Table.Td>{t(`categories.${total.category}`)}</Table.Td>
                    <Table.Td>{total.included}</Table.Td>
                    <Table.Td>{total.omitted}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
            {omitted.map((entry, index) => (
              <Text
                key={index}
                size="xs"
                c="dimmed"
                style={{ overflowWrap: "anywhere" }}
              >
                {t("omitted", {
                  source: entry.unavailable ? t("unavailable") : entry.source,
                  category: t(`categories.${entry.category}`),
                  tokens: entry.tokens,
                })}
              </Text>
            ))}
          </details>
        );
      })}
    </Stack>
  );
}
