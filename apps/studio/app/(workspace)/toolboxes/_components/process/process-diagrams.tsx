"use client";

import { Badge, Card, Group, Stack, Text } from "@mantine/core";
import { IconArrowDown } from "@tabler/icons-react";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useTranslations } from "next-intl";

import { processDiagram, type Link } from "../../_lib/process-diagram";

function Links({ links }: { links: Link[] }) {
  const t = useTranslations("Toolboxes.process");
  return links.map(({ name, from }) => (
    <Text key={name} size="xs" c="dimmed" style={{ wordBreak: "break-word" }}>
      <Text span ff="monospace" size="xs">
        {name}
      </Text>
      {" ← "}
      {from.kind === "input"
        ? t("fromInput", { path: from.path })
        : from.kind === "const"
          ? t("fromConstant", { value: from.value })
          : from.kind === "status"
            ? t("fromStatus", { step: from.step })
            : t("fromStep", { step: from.step, path: from.path ?? "$" })}
    </Text>
  ));
}

const Arrow = () => (
  <Group justify="center">
    <IconArrowDown size={16} aria-hidden />
  </Group>
);

/**
 * The fixed processes of a toolbox version, drawn. Display only (ADR 006): the definition is the only way to define
 * one, so nothing here can be moved, connected or changed.
 */
export function ProcessDiagrams({
  composites,
}: {
  composites: readonly Toolbox.Composite[];
}) {
  const t = useTranslations("Toolboxes.process");
  if (composites.length === 0) return null;
  return (
    <Stack gap="sm">
      <Stack gap={2}>
        <Text size="sm" fw={600}>
          {t("title")}
        </Text>
        <Text size="xs" c="dimmed">
          {t("hint")}
        </Text>
      </Stack>
      {composites.map(processDiagram).map((diagram) => (
        <Card key={diagram.name} withBorder padding="sm" radius="sm">
          <Stack gap="xs">
            <Text size="sm" fw={600}>
              {diagram.title}
            </Text>
            <Text size="xs">{diagram.description}</Text>
            <Stack
              component="ol"
              gap={4}
              m={0}
              p={0}
              style={{ listStyle: "none" }}
              aria-label={t("steps", { name: diagram.title })}
            >
              {diagram.steps.map((step, index) => (
                <Stack component="li" key={step.id} gap={4}>
                  {index > 0 && <Arrow />}
                  <Card withBorder padding="xs" radius="sm">
                    <Stack gap={2}>
                      <Group gap="xs" wrap="wrap">
                        <Text size="sm" fw={500}>
                          {t("step", { number: index + 1, step: step.id })}
                        </Text>
                        <Text span ff="monospace" size="xs">
                          {step.operation}
                        </Text>
                        {step.checks > 0 && (
                          <Badge size="sm" variant="light">
                            {t("checks", { count: step.checks })}
                          </Badge>
                        )}
                      </Group>
                      {step.description && (
                        <Text size="xs">{step.description}</Text>
                      )}
                      <Links links={step.links} />
                    </Stack>
                  </Card>
                </Stack>
              ))}
            </Stack>
            <Arrow />
            <Card withBorder padding="xs" radius="sm">
              <Stack gap={2}>
                <Text size="sm" fw={500}>
                  {t("result")}
                </Text>
                {diagram.output.length === 0 ? (
                  <Text size="xs" c="dimmed">
                    {t("lastStep")}
                  </Text>
                ) : (
                  <Links links={diagram.output} />
                )}
              </Stack>
            </Card>
          </Stack>
        </Card>
      ))}
    </Stack>
  );
}
