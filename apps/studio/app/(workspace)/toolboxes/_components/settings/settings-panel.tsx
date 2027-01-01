"use client";

import {
  Alert,
  Badge,
  Button,
  Group,
  Select,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import { IconX } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useCallback, useMemo, useState } from "react";

import { useReadOnlyHint } from "@/app/_components/auth/admin-only";
import { FormSection } from "@/app/_components/form-section";
import { client } from "@/app/_lib/client";
import { mapError } from "@/app/_lib/errors";
import type { Issues } from "@/app/_lib/issues";
import { isAdmin, type RoleUser } from "@/app/_lib/roles";
import { useAction, useResource } from "@/app/_lib/use-request";
import {
  canMaintainToolbox,
  maintainerIDsOf,
  maintainersInput,
} from "../../_lib/settings";
import { AppsSection } from "./apps-section";

export function SettingsPanel({
  detail,
  user,
  onDetailChange,
}: {
  detail: Toolbox.Detail;
  user: RoleUser;
  onDetailChange: (detail: Toolbox.Detail) => void;
}) {
  const t = useTranslations("Toolboxes.settings");
  const readable = canMaintainToolbox(user, detail);
  const readOnlyHint = useReadOnlyHint(user, t("readOnly"));
  const admin = isAdmin(user);
  const [maintainers, setMaintainers] = useState<string[]>(() =>
    maintainerIDsOf(detail),
  );
  const [visibility, setVisibility] = useState<Toolbox.Visibility>(
    detail.visibility ?? "private",
  );
  const [selectedUser, setSelectedUser] = useState<string | null>(null);
  const [userID, setUserID] = useState("");
  const [issues, setIssues] = useState<Issues>({});
  const [failure, setFailure] = useState<string>();
  const [saved, setSaved] = useState(false);
  const action = useAction();

  const loadUsers = useCallback(
    () => (admin ? client.user.list() : Promise.resolve([])),
    [admin],
  );
  const users = useResource(
    admin ? "user.list" : "toolbox.settings.noUsers",
    loadUsers,
  );

  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of detail.maintainers ?? []) map.set(entry.id, entry.name);
    for (const entry of users.data ?? []) map.set(entry.id, entry.name);
    return map;
  }, [detail.maintainers, users.data]);

  const userOptions = useMemo(
    () =>
      (users.data ?? [])
        .filter((entry) => !maintainers.includes(entry.id))
        .map((entry) => ({
          value: entry.id,
          label: `${entry.name} (${entry.email})`,
        })),
    [maintainers, users.data],
  );

  function addMaintainer(id: string) {
    const trimmed = id.trim();
    if (!trimmed) return;
    setMaintainers((current) =>
      current.includes(trimmed) ? current : [...current, trimmed],
    );
    setSelectedUser(null);
    setUserID("");
    setSaved(false);
  }

  function removeMaintainer(id: string) {
    setMaintainers((current) => current.filter((entry) => entry !== id));
    setSaved(false);
  }

  async function save() {
    if (!readable || action.pending) return;
    const found = maintainersInput(maintainers, visibility);
    if ("issues" in found) {
      setIssues(found.issues);
      setFailure(undefined);
      return;
    }
    setIssues({});
    setFailure(undefined);
    const done = await action.runDetailed(() =>
      client.toolbox.maintainers(detail.id, found.input),
    );
    if ("failure" in done) {
      const mapped = mapError(done.failure);
      setIssues(mapped.issues);
      setFailure(mapped.message);
      return;
    }
    setSaved(true);
    setMaintainers(maintainerIDsOf(done.value));
    setVisibility(done.value.visibility ?? "private");
    onDetailChange(done.value);
  }

  return (
    <Stack gap="lg">
      {!readable && (
        <Alert color="yellow" title={t("readOnlyTitle")}>
          <Text size="sm">{readOnlyHint}</Text>
        </Alert>
      )}
      <FormSection id="settings-maintainers" title={t("maintainers")}>
        <Stack gap="sm">
          <Text size="sm" c="dimmed">
            {t("maintainersHint")}
          </Text>
          <Stack
            gap="xs"
            component="ul"
            style={{ margin: 0, padding: 0, listStyle: "none" }}
          >
            {maintainers.map((id) => (
              <Group key={id} component="li" gap="xs" wrap="wrap">
                <Badge variant="light" radius="sm">
                  {names.get(id) ?? id}
                </Badge>
                <Text size="xs" c="dimmed" ff="monospace">
                  {id}
                </Text>
                {readable && (
                  <Button
                    type="button"
                    variant="subtle"
                    color="gray"
                    size="xs"
                    aria-label={t("removeMaintainer", {
                      name: names.get(id) ?? id,
                    })}
                    onClick={() => removeMaintainer(id)}
                  >
                    <IconX size={14} aria-hidden />
                  </Button>
                )}
              </Group>
            ))}
          </Stack>
          {issues.maintainers && (
            <Text size="sm" c="red" role="alert">
              {issues.maintainers}
            </Text>
          )}
          {readable &&
            (admin ? (
              <Group align="flex-end" gap="sm" wrap="wrap">
                <Select
                  label={t("addMaintainer")}
                  data={userOptions}
                  value={selectedUser}
                  onChange={setSelectedUser}
                  searchable
                  clearable
                  maw={360}
                  comboboxProps={{ withinPortal: true }}
                />
                <Button
                  type="button"
                  variant="default"
                  disabled={selectedUser === null}
                  onClick={() => {
                    if (selectedUser) addMaintainer(selectedUser);
                  }}
                >
                  {t("add")}
                </Button>
              </Group>
            ) : (
              <Group align="flex-end" gap="sm" wrap="wrap">
                <TextInput
                  label={t("addMaintainer")}
                  placeholder={t("addMaintainerPlaceholder")}
                  value={userID}
                  onChange={(event) => setUserID(event.currentTarget.value)}
                  autoComplete="off"
                  maw={360}
                />
                <Button
                  type="button"
                  variant="default"
                  disabled={!userID.trim()}
                  onClick={() => addMaintainer(userID)}
                >
                  {t("add")}
                </Button>
              </Group>
            ))}
        </Stack>
      </FormSection>
      <FormSection id="settings-visibility" title={t("visibility")}>
        <Stack gap="sm">
          <Select
            label={t("visibility")}
            description={t("visibilityHint")}
            data={[
              { value: "private", label: t("visibilities.private") },
              { value: "org", label: t("visibilities.org") },
            ]}
            value={visibility}
            onChange={(value) => {
              if (value === "private" || value === "org") {
                setVisibility(value);
                setSaved(false);
              }
            }}
            error={issues.visibility}
            disabled={!readable || action.pending}
            allowDeselect={false}
            maw={320}
            comboboxProps={{ withinPortal: true }}
          />
        </Stack>
      </FormSection>
      {detail.spec.sources.some((source) => source.type === "mcp") && (
        <AppsSection
          detail={detail}
          admin={admin}
          onDetailChange={onDetailChange}
        />
      )}
      {failure && (
        <Alert color="red" title={t("failed")} role="alert">
          <Text size="sm">{failure}</Text>
        </Alert>
      )}
      {readable && (
        <Group gap="sm">
          <Button
            type="button"
            loading={action.pending}
            disabled={action.pending}
            onClick={() => void save()}
          >
            {t("save")}
          </Button>
          {saved && (
            <Text size="sm" c="green" role="status">
              {t("saved")}
            </Text>
          )}
        </Group>
      )}
    </Stack>
  );
}
