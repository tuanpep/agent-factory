"use client";

import {
  Alert,
  Button,
  Card,
  Group,
  PasswordInput,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import { useCallback, useState, type FormEvent } from "react";

import { DeleteButton } from "../components/delete-button";
import { LoadState } from "../components/load-state";
import { client } from "../lib/client";
import type { Issues } from "../lib/issues";
import { useAction, useLoad } from "../lib/use-request";
import { validateSecret } from "./lib";

export function SecretsPage() {
  const t = useTranslations("Secrets");
  const tCommon = useTranslations("Common");
  const { data, error, reload } = useLoad(
    useCallback(() => client.secret.list(), []),
  );
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [issues, setIssues] = useState<Issues>({});
  const [saved, setSaved] = useState(false);
  const saveAction = useAction();
  const deleteAction = useAction();

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    const found = validateSecret({ name, value });
    setIssues("issues" in found ? found.issues : {});
    if ("issues" in found) return;
    const done = await saveAction.runDetailed(() =>
      client.secret.put(found.name, found.input),
    );
    if ("failure" in done) return;
    setValue("");
    setSaved(true);
    reload();
  }

  async function remove(secretName: string) {
    const done = await deleteAction.runDetailed(() =>
      client.secret.remove(secretName),
    );
    if ("failure" in done) return;
    reload();
  }

  return (
    <Stack gap="md" maw={880} mx="auto">
      <PageHeader title={t("title")} />
      <Text size="sm" c="dimmed">
        {t("hint")}
      </Text>
      <Card withBorder padding="md">
        <form onSubmit={save} noValidate>
          <Stack gap="sm">
            <Title order={2} size="h4">
              {t("addOrUpdate")}
            </Title>
            {saveAction.error && <Alert color="red">{saveAction.error}</Alert>}
            <Group grow align="flex-start">
              <TextInput
                label={t("name")}
                value={name}
                onChange={(event) => {
                  setName(event.currentTarget.value);
                  setSaved(false);
                }}
                error={issues.name}
                required
              />
              <PasswordInput
                label={t("value")}
                value={value}
                onChange={(event) => {
                  setValue(event.currentTarget.value);
                  setSaved(false);
                }}
                error={issues.value}
                autoComplete="new-password"
                required
              />
            </Group>
            <Text size="xs" c="dimmed">
              {t("writeOnly")}
            </Text>
            <Group>
              <Button type="submit" loading={saveAction.pending}>
                {tCommon("save")}
              </Button>
              {saved && (
                <Text role="status" size="sm" c="dimmed">
                  {tCommon("saved")}
                </Text>
              )}
            </Group>
          </Stack>
        </form>
      </Card>
      {!data ? (
        <LoadState error={error} />
      ) : data.length === 0 ? (
        <Text c="dimmed">{t("empty")}</Text>
      ) : (
        <Card>
          <Table.ScrollContainer minWidth={480}>
            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t("name")}</Table.Th>
                  <Table.Th>{t("updatedAt")}</Table.Th>
                  <Table.Th>{t("actions")}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.map((secret) => (
                  <Table.Tr key={secret.name}>
                    <Table.Td>
                      <Text span ff="monospace">
                        {secret.name}
                      </Text>
                    </Table.Td>
                    <Table.Td>{secret.updatedAt}</Table.Td>
                    <Table.Td>
                      <DeleteButton
                        name={secret.name}
                        pending={deleteAction.pending}
                        onConfirm={() => void remove(secret.name)}
                      />
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Card>
      )}
      {deleteAction.error && <Alert color="red">{deleteAction.error}</Alert>}
    </Stack>
  );
}
