"use client";

import {
  Card,
  EmptyState,
  SimpleGrid,
  Text,
  UnstyledButton,
} from "@mantine/core";
import { IconRobot } from "@tabler/icons-react";
import { useTranslations } from "next-intl";

import classes from "./agent.module.css";

const starterKeys = ["report", "total", "convert"] as const;

/** The empty page: example tasks that start a run in one click. */
export function StarterTasks({ onPick }: { onPick: (task: string) => void }) {
  const t = useTranslations("Agent");

  return (
    <Card>
      <EmptyState
        icon={<IconRobot size={24} aria-hidden />}
        title={t("empty")}
        py="lg"
      >
        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm" mt="sm" w="100%">
          {starterKeys.map((key) => (
            <UnstyledButton
              key={key}
              className={classes.starter}
              onClick={() => onPick(t(`starters.${key}`))}
            >
              <Text size="sm" lineClamp={4}>
                {t(`starters.${key}`)}
              </Text>
            </UnstyledButton>
          ))}
        </SimpleGrid>
      </EmptyState>
    </Card>
  );
}
