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
import { IconX } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useCallback, useMemo, useState } from "react";

import { useReadOnlyHint } from "@/app/_components/auth/admin-only";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import {
  canMaintainItem,
  maintainerIDs,
  type Maintainer,
} from "@/app/_lib/maintainers";
import { isAdmin, type RoleUser } from "@/app/_lib/roles";
import { useResource } from "@/app/_lib/use-request";
import { FormSection } from "@/app/_components/form-section";

export function MaintainersPanel({
  type,
  maintainers,
  user,
  onSave,
}: {
  /** What is maintained, for the words about it. */
  type: "agent" | "item";
  maintainers: readonly Maintainer[];
  user: RoleUser;
  onSave: (maintainers: string[]) => Promise<readonly Maintainer[]>;
}) {
  const t = useTranslations("Maintainers");
  const readable = canMaintainItem(user, maintainers);
  const readOnlyHint = useReadOnlyHint(user, t(`readOnly.${type}`));
  const admin = isAdmin(user);
  const [ids, setIDs] = useState<string[]>(() => maintainerIDs(maintainers));
  const [selected, setSelected] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState<string>();
  const loadUsers = useCallback(
    () => (admin ? client.user.list() : Promise.resolve([])),
    [admin],
  );
  const users = useResource(
    admin ? "user.list" : "maintainers.noUsers",
    loadUsers,
  );
  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of maintainers) map.set(entry.id, entry.name);
    for (const entry of users.data ?? []) map.set(entry.id, entry.name);
    return map;
  }, [maintainers, users.data]);
  const options = useMemo(
    () =>
      (users.data ?? [])
        .filter((entry) => !ids.includes(entry.id))
        .map((entry) => ({
          value: entry.id,
          label: `${entry.name} (${entry.email})`,
        })),
    [ids, users.data],
  );

  function add(id: string) {
    const value = id.trim();
    if (!value) return;
    setIDs((current) =>
      current.includes(value) ? current : [...current, value],
    );
    setSelected(null);
    setTyped("");
    setSaved(false);
  }

  async function save() {
    if (!readable || pending) return;
    if (ids.length === 0) {
      setFailure(t("required"));
      return;
    }
    setPending(true);
    setFailure(undefined);
    try {
      const next = await onSave(ids);
      setIDs(maintainerIDs(next));
      setSaved(true);
    } catch (cause) {
      setFailure(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <Stack gap="lg">
      {!readable && (
        <Alert color="yellow" title={t("readOnlyTitle")}>
          <Text size="sm">{readOnlyHint}</Text>
        </Alert>
      )}
      <FormSection id="maintainers" title={t("title")}>
        <Stack gap="sm">
          <Text size="sm" c="dimmed">
            {t(`hint.${type}`)}
          </Text>
          <Stack
            gap="xs"
            component="ul"
            style={{ margin: 0, padding: 0, listStyle: "none" }}
          >
            {ids.map((id) => (
              <Group key={id} component="li" gap="xs" wrap="wrap">
                <Badge variant="light" radius="sm">
                  {names.get(id) ?? id}
                </Badge>
                {readable && (
                  <Button
                    type="button"
                    variant="subtle"
                    color="gray"
                    size="xs"
                    aria-label={t("remove", { name: names.get(id) ?? id })}
                    onClick={() => {
                      setIDs((current) =>
                        current.filter((entry) => entry !== id),
                      );
                      setSaved(false);
                    }}
                  >
                    <IconX size={14} aria-hidden />
                  </Button>
                )}
              </Group>
            ))}
          </Stack>
          {readable &&
            (admin ? (
              <Group align="flex-end" gap="sm" wrap="wrap">
                <Select
                  label={t("addMaintainer")}
                  data={options}
                  value={selected}
                  onChange={setSelected}
                  searchable
                  clearable
                  maw={360}
                  comboboxProps={{ withinPortal: true }}
                />
                <Button
                  type="button"
                  variant="default"
                  disabled={selected === null}
                  onClick={() => {
                    if (selected) add(selected);
                  }}
                >
                  {t("add")}
                </Button>
              </Group>
            ) : (
              <Group align="flex-end" gap="sm" wrap="wrap">
                <TextInput
                  label={t("addMaintainer")}
                  placeholder={t("placeholder")}
                  value={typed}
                  onChange={(event) => setTyped(event.currentTarget.value)}
                  autoComplete="off"
                  maw={360}
                />
                <Button
                  type="button"
                  variant="default"
                  disabled={!typed.trim()}
                  onClick={() => add(typed)}
                >
                  {t("add")}
                </Button>
              </Group>
            ))}
          {failure && (
            <Text size="sm" c="red" role="alert">
              {failure}
            </Text>
          )}
          {saved && (
            <Text size="sm" c="green">
              {t("saved")}
            </Text>
          )}
          {readable && (
            <Button
              type="button"
              w="fit-content"
              loading={pending}
              onClick={() => void save()}
            >
              {t("save")}
            </Button>
          )}
        </Stack>
      </FormSection>
    </Stack>
  );
}
