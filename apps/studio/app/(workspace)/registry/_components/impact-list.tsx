"use client";

import { Anchor, Badge, List, Stack, Text } from "@mantine/core";
import { Registry } from "@xone/contracts/registry";
import { useTranslations } from "next-intl";
import Link from "next/link";

import { labelImpact } from "../_lib/labels";

/** Which agents a label move reaches, and which it leaves alone. */
export function ImpactList({
  label,
  usage,
}: {
  label: string;
  usage?: Registry.Usage;
}) {
  const t = useTranslations("Registry.labels");
  if (!usage) {
    return (
      <Text size="sm" c="dimmed">
        {t("impactLoading")}
      </Text>
    );
  }
  const impact = labelImpact(usage, label);
  return (
    <Stack gap="sm">
      <Text size="sm" fw={600}>
        {t("impactTitle")}
      </Text>
      <Stack gap={4}>
        <Text size="sm" fw={500}>
          {t("followingLabel", { name: label })}
        </Text>
        {impact.followers.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("followingEmpty", { name: label })}
          </Text>
        ) : (
          <List size="sm">
            {impact.followers.map((entry) => (
              <List.Item key={entry.id}>
                <Anchor component={Link} href={`/agents/${entry.id}`} size="sm">
                  {entry.name}
                </Anchor>
                {" · "}
                {entry.resolvedVersion !== null
                  ? t("followsDetail", {
                      name: label,
                      version: entry.resolvedVersion,
                    })
                  : t("followsUnresolved", { name: label })}
              </List.Item>
            ))}
          </List>
        )}
      </Stack>
      <Stack gap={4}>
        <Text size="sm" fw={500}>
          {t("pinned")}
        </Text>
        {impact.pins.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("pinnedEmpty")}
          </Text>
        ) : (
          <List size="sm">
            {impact.pins.map((entry) => (
              <List.Item key={entry.id}>
                <Anchor component={Link} href={`/agents/${entry.id}`} size="sm">
                  {entry.name}
                </Anchor>
                {" · "}
                {"version" in entry.ref
                  ? t("pinnedDetail", { version: entry.ref.version })
                  : ""}{" "}
                <Badge variant="light" color="gray" size="xs">
                  {t("unaffected")}
                </Badge>
              </List.Item>
            ))}
          </List>
        )}
      </Stack>
      {impact.otherLabels.length > 0 && (
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            {t("otherLabels")}
          </Text>
          <List size="sm">
            {impact.otherLabels.map((entry) => {
              const other =
                "label" in entry.ref ? entry.ref.label : Registry.DEFAULT_LABEL;
              return (
                <List.Item key={entry.id}>
                  <Anchor
                    component={Link}
                    href={`/agents/${entry.id}`}
                    size="sm"
                  >
                    {entry.name}
                  </Anchor>
                  {" · "}
                  {entry.resolvedVersion !== null
                    ? t("followsDetail", {
                        name: other,
                        version: entry.resolvedVersion,
                      })
                    : t("followsUnresolved", { name: other })}{" "}
                  <Badge variant="light" color="gray" size="xs">
                    {t("unaffected")}
                  </Badge>
                </List.Item>
              );
            })}
          </List>
        </Stack>
      )}
    </Stack>
  );
}
