"use client";

import { Alert, Button, Group, Select, Stack, Text } from "@mantine/core";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { LoadState } from "../components/load-state";
import { client } from "../lib/client";
import { useAction, useLoad } from "../lib/use-request";

/** The policy that caps every agent's rules. */
export function CeilingPage() {
  const t = useTranslations("Ceiling");
  const tCommon = useTranslations("Common");
  const { data, error, reload } = useLoad(
    useCallback(async () => {
      const [ceiling, policies] = await Promise.all([
        client.settings.ceiling(),
        client.registry.list({ kind: "policy" }),
      ]);
      return { ceiling, policies };
    }, []),
  );
  /** Unset until the person picks; "" stands for platform settings. */
  const [picked, setPicked] = useState<string>();
  const [saved, setSaved] = useState(false);
  const action = useAction();
  const value = picked ?? data?.ceiling.policyID ?? "";

  async function save() {
    const done = await action.run(() =>
      client.settings.setCeiling({ policyID: value || null }),
    );
    if (!done) return;
    setSaved(true);
    setPicked(undefined);
    reload();
  }

  return (
    <Stack gap="md" maw={560} mx="auto">
      <PageHeader title={t("title")} />
      {!data ? (
        <LoadState error={error} />
      ) : (
        <>
          <Select
            label={t("policy")}
            description={t("hint")}
            data={[
              { value: "", label: t("fromSettings") },
              ...data.policies.map((item) => ({
                value: item.id,
                label: item.name,
              })),
            ]}
            value={value}
            onChange={(next) => {
              setSaved(false);
              setPicked(next ?? "");
            }}
            allowDeselect={false}
          />
          {action.error && (
            <Alert color="red" title={tCommon("saveFailed")}>
              {action.error}
            </Alert>
          )}
          <Group>
            <Button loading={action.pending} onClick={() => void save()}>
              {tCommon("save")}
            </Button>
            {saved && (
              <Text role="status" size="sm" c="dimmed">
                {tCommon("saved")}
              </Text>
            )}
          </Group>
        </>
      )}
    </Stack>
  );
}
