"use client";

import {
  Alert,
  Anchor,
  Button,
  Card,
  Group,
  SimpleGrid,
  Stack,
  Text,
} from "@mantine/core";
import type { Marketplace } from "@xone/contracts/marketplace";
import { IconPlus } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useState } from "react";

import { AreaTabs } from "@/app/_components/area-tabs";
import { useOptionalAuth } from "@/app/_components/auth/auth-context";
import { ListPage } from "@/app/_components/list-page";
import { client } from "@/app/_lib/client";
import { errorMessage, mapError } from "@/app/_lib/errors";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import { mayBuild } from "@/app/_lib/workspace-scope";

const loadEntries = () => client.marketplace.list();

export function MarketplacePage() {
  const t = useTranslations("Marketplace");
  const tShell = useTranslations("Shell");
  const resource = useResource("marketplace.list", loadEntries);
  const { pending, runDetailed } = useAction();
  const [added, setAdded] = useState<Marketplace.Added>();
  const [error, setError] = useState<string>();
  const data = resource.data;
  const user = useOptionalAuth()?.user;
  const builds = !user || mayBuild(user);

  async function add(entryID: string) {
    setError(undefined);
    const result = await runDetailed(() => client.marketplace.add(entryID));
    if ("failure" in result) {
      setError(mapError(result.failure).message);
      return;
    }
    setAdded(result.value);
    invalidate("toolbox");
  }

  return (
    <ListPage
      title={tShell("areas.tools")}
      description={t("intro")}
      tabs={<AreaTabs area="tools" active="/marketplace" />}
      actions={
        builds && (
          <Button
            component={Link}
            href="/marketplace/custom"
            leftSection={<IconPlus size={16} aria-hidden />}
          >
            {t("custom")}
          </Button>
        )
      }
      loading={data === undefined && resource.error === undefined}
      error={
        resource.error === undefined ? undefined : errorMessage(resource.error)
      }
      onRetry={resource.reload}
    >
      <Stack gap="md">
        {error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}
        {added && (
          <Alert color="teal" role="status" title={t("added")}>
            <Stack gap="xs">
              <Text size="sm">
                {added.created ? t("unpublished") : t("alreadyAdded")}
              </Text>
              <Group gap="md">
                <Anchor
                  component={Link}
                  href={`/toolboxes/${added.toolbox.id}`}
                  size="sm"
                >
                  {t("openToolbox")}
                </Anchor>
                {(added.toolbox.spec.auth?.length ?? 0) > 0 && (
                  <Anchor
                    component={Link}
                    href={`/connections/new?toolbox=${added.toolbox.id}`}
                    size="sm"
                  >
                    {t("connect")}
                  </Anchor>
                )}
              </Group>
            </Stack>
          </Alert>
        )}
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
          {(data ?? []).map((entry) => (
            <Card key={entry.id} withBorder padding="lg">
              <Stack gap="sm">
                <Text fw={600}>{entry.title}</Text>
                <Text size="sm" c="dimmed">
                  {entry.description}
                </Text>
                <Text size="xs" c="dimmed">
                  {entry.hosts.join(", ")}
                </Text>
                {builds && (
                  <Button
                    type="button"
                    onClick={() => void add(entry.id)}
                    loading={pending}
                  >
                    {t("add")}
                  </Button>
                )}
              </Stack>
            </Card>
          ))}
        </SimpleGrid>
      </Stack>
    </ListPage>
  );
}
