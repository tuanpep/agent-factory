"use client";

import {
  Anchor,
  Button,
  Card,
  Group,
  Select,
  Stack,
  Table,
  Tabs,
  Text,
} from "@mantine/core";
import { Registry } from "@xone/contracts/registry";
import { IconPlus } from "@tabler/icons-react";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useState } from "react";

import { LoadState } from "../components/load-state";
import { client } from "../lib/client";
import { useLoad } from "../lib/use-request";

export function RegistryList() {
  const t = useTranslations("Registry");
  const router = useRouter();
  const kind = Registry.Kind.catch("policy").parse(
    useSearchParams().get("kind"),
  );
  const [category, setCategory] = useState<string | null>(null);
  const { data, error } = useLoad(
    useCallback(() => client.registry.list(), []),
  );
  const ofKind = data?.filter((item) => item.kind === kind) ?? [];
  const categories = [...new Set(ofKind.map((item) => item.category))].sort();
  const shown = ofKind.filter(
    (item) =>
      !category || !categories.includes(category) || item.category === category,
  );

  return (
    <Stack gap="md" maw={880} mx="auto">
      <PageHeader
        title={t("title")}
        actions={
          <Button
            component={Link}
            href={`/registry/new?kind=${kind}`}
            leftSection={<IconPlus size={16} aria-hidden />}
          >
            {t(`new.${kind}`)}
          </Button>
        }
      />
      <Group justify="space-between" align="flex-end">
        <Tabs
          value={kind}
          onChange={(value) => router.replace(`/registry?kind=${value}`)}
        >
          <Tabs.List>
            {Registry.Kind.options.map((value) => (
              <Tabs.Tab key={value} value={value}>
                {t(`kinds.${value}`)}
              </Tabs.Tab>
            ))}
          </Tabs.List>
        </Tabs>
        {categories.length > 1 && (
          <Select
            aria-label={t("category")}
            placeholder={t("allCategories")}
            data={categories}
            value={category}
            onChange={setCategory}
            clearable
            w={200}
          />
        )}
      </Group>
      {!data ? (
        <LoadState error={error} />
      ) : shown.length === 0 ? (
        <Text c="dimmed">{t("empty")}</Text>
      ) : (
        <Card>
          <Table.ScrollContainer minWidth={400}>
            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t("name")}</Table.Th>
                  <Table.Th>{t("category")}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {shown.map((item) => (
                  <Table.Tr key={item.id}>
                    <Table.Td>
                      <Anchor component={Link} href={`/registry/${item.id}`}>
                        {item.name}
                      </Anchor>
                      <Text size="xs" c="dimmed" lineClamp={1}>
                        {item.description}
                      </Text>
                    </Table.Td>
                    <Table.Td>{item.category}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Card>
      )}
    </Stack>
  );
}
