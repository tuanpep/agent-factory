"use client";

import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Group,
  Modal,
  PasswordInput,
  Select,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { Auth } from "@xone/contracts/auth";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import { useCallback, useState, type FormEvent } from "react";

import { LoadState } from "../components/load-state";
import { client } from "../lib/client";
import type { Issues } from "../lib/issues";
import { useAction, useLoad } from "../lib/use-request";
import { createUserInput, resetPasswordInput, updateUserInput } from "./lib";

type Role = Auth.User["role"];

export function UsersPage() {
  const t = useTranslations("Users");
  const tCommon = useTranslations("Common");
  const { data, error, reload } = useLoad(
    useCallback(() => client.user.list(), []),
  );
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("contributor");
  const [password, setPassword] = useState("");
  const [issues, setIssues] = useState<Issues>({});
  const [created, setCreated] = useState(false);
  const createAction = useAction();

  const roleData = Auth.Role.options.map((value) => ({
    value,
    label: t(`roles.${value}`),
  }));

  async function create(event: FormEvent) {
    event.preventDefault();
    setCreated(false);
    const found = createUserInput({ email, name, role, password });
    setIssues("issues" in found ? found.issues : {});
    if ("issues" in found) return;
    const done = await createAction.runDetailed(() =>
      client.user.create(found.input),
    );
    if ("failure" in done) return;
    setEmail("");
    setName("");
    setRole("contributor");
    setPassword("");
    setCreated(true);
    reload();
  }

  return (
    <Stack gap="md" maw={960} mx="auto">
      <PageHeader title={t("title")} />
      <Card withBorder padding="md">
        <form onSubmit={create} noValidate>
          <Stack gap="sm">
            <Title order={2} size="h4">
              {t("createTitle")}
            </Title>
            {createAction.error && (
              <Alert color="red">{createAction.error}</Alert>
            )}
            <Group grow align="flex-start">
              <TextInput
                label={t("email")}
                type="email"
                value={email}
                onChange={(event) => {
                  setEmail(event.currentTarget.value);
                  setCreated(false);
                }}
                error={issues.email}
                required
              />
              <TextInput
                label={t("name")}
                value={name}
                onChange={(event) => {
                  setName(event.currentTarget.value);
                  setCreated(false);
                }}
                error={issues.name}
                required
              />
            </Group>
            <Group grow align="flex-start">
              <Select
                label={t("role")}
                data={roleData}
                value={role}
                onChange={(value) => {
                  if (value) setRole(value as Role);
                }}
                error={issues.role}
                allowDeselect={false}
              />
              <PasswordInput
                label={t("password")}
                description={t("passwordHint")}
                value={password}
                onChange={(event) => {
                  setPassword(event.currentTarget.value);
                  setCreated(false);
                }}
                error={issues.password}
                autoComplete="new-password"
                required
              />
            </Group>
            <Group>
              <Button type="submit" loading={createAction.pending}>
                {t("create")}
              </Button>
              {created && (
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
        <Stack gap="sm">
          {data.map((user) => (
            <UserCard
              key={`${user.id}:${user.updatedAt}`}
              user={user}
              onDone={reload}
            />
          ))}
        </Stack>
      )}
    </Stack>
  );
}

function UserCard({ user, onDone }: { user: Auth.User; onDone: () => void }) {
  const t = useTranslations("Users");
  const tCommon = useTranslations("Common");
  const [name, setName] = useState(user.name);
  const [role, setRole] = useState<Role>(user.role);
  const [disabled, setDisabled] = useState(user.disabled);
  const [issues, setIssues] = useState<Issues>({});
  const [saved, setSaved] = useState(false);
  const [opened, { open, close }] = useDisclosure(false);
  const [newPassword, setNewPassword] = useState("");
  const [resetIssues, setResetIssues] = useState<Issues>({});
  const updateAction = useAction();
  const resetAction = useAction();

  const roleData = Auth.Role.options.map((value) => ({
    value,
    label: t(`roles.${value}`),
  }));

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    const found = updateUserInput({ name, role, disabled });
    setIssues("issues" in found ? found.issues : {});
    if ("issues" in found) return;
    const done = await updateAction.runDetailed(() =>
      client.user.update(user.id, found.input),
    );
    if ("failure" in done) return;
    setSaved(true);
    onDone();
  }

  async function resetPassword() {
    const found = resetPasswordInput(newPassword);
    setResetIssues("issues" in found ? found.issues : {});
    if ("issues" in found) return;
    const done = await resetAction.runDetailed(() =>
      client.user.resetPassword(user.id, found.input),
    );
    if ("failure" in done) return;
    setNewPassword("");
    close();
  }

  function closeReset() {
    setNewPassword("");
    setResetIssues({});
    close();
  }

  return (
    <Card withBorder padding="sm">
      <Stack gap="xs">
        <Group justify="space-between" wrap="wrap">
          <Group gap="xs">
            <Text fw={500}>{user.email}</Text>
            <Badge variant="light" color={user.disabled ? "gray" : "green"}>
              {user.disabled ? t("disabled") : t("enabled")}
            </Badge>
          </Group>
          <Button size="xs" variant="default" onClick={open}>
            {t("resetPassword")}
          </Button>
        </Group>
        <form onSubmit={save} noValidate>
          <Stack gap="xs">
            {updateAction.error && (
              <Alert color="red">{updateAction.error}</Alert>
            )}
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
              <Select
                label={t("role")}
                data={roleData}
                value={role}
                onChange={(value) => {
                  if (value) setRole(value as Role);
                  setSaved(false);
                }}
                error={issues.role}
                allowDeselect={false}
              />
            </Group>
            <Group justify="space-between">
              <Checkbox
                label={t("disabled")}
                checked={disabled}
                onChange={(event) => {
                  setDisabled(event.currentTarget.checked);
                  setSaved(false);
                }}
              />
              <Group gap="xs">
                {saved && (
                  <Text role="status" size="sm" c="dimmed">
                    {tCommon("saved")}
                  </Text>
                )}
                <Button type="submit" size="sm" loading={updateAction.pending}>
                  {tCommon("save")}
                </Button>
              </Group>
            </Group>
          </Stack>
        </form>
        <Modal
          opened={opened}
          onClose={closeReset}
          title={t("resetTitle")}
          centered
        >
          <Stack gap="sm">
            <Text size="sm">{user.email}</Text>
            {resetAction.error && (
              <Alert color="red">{resetAction.error}</Alert>
            )}
            <PasswordInput
              label={t("newPassword")}
              description={t("passwordHint")}
              value={newPassword}
              onChange={(event) => setNewPassword(event.currentTarget.value)}
              error={resetIssues.password}
              autoComplete="new-password"
              required
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={closeReset}>
                {tCommon("cancel")}
              </Button>
              <Button
                loading={resetAction.pending}
                onClick={() => void resetPassword()}
              >
                {t("resetPassword")}
              </Button>
            </Group>
          </Stack>
        </Modal>
      </Stack>
    </Card>
  );
}
