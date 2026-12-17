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
import type { Provider } from "@xone/contracts/provider";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import { useCallback, useState, type FormEvent } from "react";

import { DeleteButton } from "../components/delete-button";
import { LoadState } from "../components/load-state";
import { client } from "../lib/client";
import type { Issues } from "../lib/issues";
import { useAction, useLoad } from "../lib/use-request";
import { createProviderInput, updateProviderInput } from "./lib";

export function ProvidersPage() {
  const t = useTranslations("Providers");
  const tCommon = useTranslations("Common");
  const { data, error, reload } = useLoad(
    useCallback(() => client.provider.list(), []),
  );
  const [editing, setEditing] = useState<Provider.Info>();
  const [name, setName] = useState("");
  const [model, setModel] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [issues, setIssues] = useState<Issues>({});
  const [saved, setSaved] = useState(false);
  const saveAction = useAction();
  const deleteAction = useAction();

  function clearForm() {
    setEditing(undefined);
    setName("");
    setModel("");
    setBaseUrl("");
    setApiKey("");
    setIssues({});
  }

  function edit(provider: Provider.Info) {
    setSaved(false);
    setEditing(provider);
    setName(provider.name);
    setModel(provider.model);
    setBaseUrl(provider.baseUrl ?? "");
    setApiKey("");
    setIssues({});
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    const form = { name, model, baseUrl, apiKey };
    if (editing) {
      const found = updateProviderInput(form);
      setIssues("issues" in found ? found.issues : {});
      if ("issues" in found) return;
      const done = await saveAction.runDetailed(() =>
        client.provider.update(editing.id, found.input),
      );
      if ("failure" in done) return;
    } else {
      const found = createProviderInput(form);
      setIssues("issues" in found ? found.issues : {});
      if ("issues" in found) return;
      const done = await saveAction.runDetailed(() =>
        client.provider.create(found.input),
      );
      if ("failure" in done) return;
    }
    clearForm();
    setSaved(true);
    reload();
  }

  async function remove(provider: Provider.Info) {
    const done = await deleteAction.runDetailed(() =>
      client.provider.remove(provider.id),
    );
    if ("failure" in done) return;
    if (editing?.id === provider.id) clearForm();
    reload();
  }

  return (
    <Stack gap="md">
      <PageHeader title={t("title")} />
      <Text size="sm" c="dimmed">
        {t("hint")}
      </Text>
      <Card withBorder padding="md" maw={760}>
        <form onSubmit={save} noValidate>
          <Stack gap="sm">
            <Title order={2} size="h4">
              {editing ? t("editTitle") : t("createTitle")}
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
              <TextInput
                label={t("model")}
                value={model}
                onChange={(event) => {
                  setModel(event.currentTarget.value);
                  setSaved(false);
                }}
                error={issues.model}
                required
              />
            </Group>
            <TextInput
              label={t("baseUrl")}
              description={t("baseUrlHint")}
              value={baseUrl}
              onChange={(event) => {
                setBaseUrl(event.currentTarget.value);
                setSaved(false);
              }}
              error={issues.baseUrl}
            />
            <PasswordInput
              label={t("apiKey")}
              description={
                editing ? t("apiKeyHintEdit") : t("apiKeyHintCreate")
              }
              value={apiKey}
              onChange={(event) => {
                setApiKey(event.currentTarget.value);
                setSaved(false);
              }}
              error={issues.apiKey}
              autoComplete="new-password"
              required={!editing}
            />
            <Group>
              <Button type="submit" loading={saveAction.pending}>
                {tCommon("save")}
              </Button>
              {editing && (
                <Button variant="default" onClick={clearForm}>
                  {tCommon("cancel")}
                </Button>
              )}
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
          <Table.ScrollContainer minWidth={640}>
            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t("name")}</Table.Th>
                  <Table.Th>{t("model")}</Table.Th>
                  <Table.Th>{t("baseUrl")}</Table.Th>
                  <Table.Th>{t("updatedAt")}</Table.Th>
                  <Table.Th>{t("actions")}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.map((provider) => (
                  <Table.Tr key={provider.id}>
                    <Table.Td>{provider.name}</Table.Td>
                    <Table.Td>
                      <Text span ff="monospace">
                        {provider.model}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      {provider.baseUrl ?? t("defaultBaseUrl")}
                    </Table.Td>
                    <Table.Td>{provider.updatedAt}</Table.Td>
                    <Table.Td>
                      <Group gap="xs">
                        <Button
                          size="xs"
                          variant="default"
                          onClick={() => edit(provider)}
                        >
                          {t("edit")}
                        </Button>
                        <DeleteButton
                          name={provider.name}
                          pending={deleteAction.pending}
                          onConfirm={() => void remove(provider)}
                        />
                      </Group>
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
