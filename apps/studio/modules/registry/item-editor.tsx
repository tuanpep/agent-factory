"use client";

import {
  Alert,
  Anchor,
  Breadcrumbs,
  Button,
  Group,
  List,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import type { Registry } from "@xone/contracts/registry";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { DeleteButton } from "../components/delete-button";
import { client } from "../lib/client";
import type { Issues } from "../lib/issues";
import { useAction } from "../lib/use-request";
import {
  emptyItem,
  toItemDraft,
  toItemInput,
  type ItemDraft,
} from "./item-form";
import { KindFields } from "./kind-fields";
import { SkillFiles } from "./skill-files";

export function ItemEditor({
  kind,
  item,
  usage,
  onSaved,
}: {
  kind: Registry.Kind;
  /** Undefined while creating. */
  item?: Registry.Item;
  usage?: Registry.Usage;
  onSaved: () => void;
}) {
  const t = useTranslations("Registry");
  const tCommon = useTranslations("Common");
  const router = useRouter();
  const [draft, setDraft] = useState<ItemDraft>(() =>
    item ? toItemDraft(item) : emptyItem(kind),
  );
  const [issues, setIssues] = useState<Issues>({});
  const [saved, setSaved] = useState(false);
  const { pending, error, run } = useAction();
  const testing = useAction();
  const [tools, setTools] = useState<Registry.McpTest["tools"]>();
  const used =
    usage !== undefined && (usage.ceiling || usage.agents.length > 0);
  const back = `/registry?kind=${kind}`;

  const set = (patch: Partial<ItemDraft>) => {
    setSaved(false);
    setDraft((last) => ({ ...last, ...patch }));
  };

  async function save(event: FormEvent) {
    event.preventDefault();
    const found = toItemInput(draft);
    setIssues("issues" in found ? found.issues : {});
    if ("issues" in found) return;
    const done = await run(() =>
      item
        ? client.registry.update(item.id, found.input)
        : client.registry.create(found.input),
    );
    if (!done) return;
    if (item) {
      setSaved(true);
      setTools(undefined);
      onSaved();
      return;
    }
    // The page may stay mounted behind the next one; start the next new item empty.
    setDraft(emptyItem(kind));
    router.push(`/registry/${done.value.id}`);
  }

  async function remove(itemID: string) {
    if (await run(() => client.registry.remove(itemID))) router.push(back);
  }

  async function test(itemID: string) {
    setTools(undefined);
    const done = await testing.run(() => client.registry.test(itemID));
    if (done) setTools(done.value.tools);
  }

  return (
    <Stack gap="md" maw={720} mx="auto">
      <PageHeader
        breadcrumbs={
          <Breadcrumbs>
            <Anchor component={Link} href={back} size="sm">
              {t(`kinds.${kind}`)}
            </Anchor>
          </Breadcrumbs>
        }
        title={item ? item.name : t(`new.${kind}`)}
        actions={
          item && (
            <DeleteButton
              name={item.name}
              pending={pending}
              disabled={used}
              onConfirm={() => void remove(item.id)}
            />
          )
        }
      />
      {used && (
        <Alert title={t("usedBy")}>
          <List size="sm">
            {usage.agents.map((agent) => (
              <List.Item key={agent.id}>
                <Anchor component={Link} href={`/agents/${agent.id}`} size="sm">
                  {agent.name}
                </Anchor>
              </List.Item>
            ))}
            {usage.ceiling && (
              <List.Item>
                <Anchor component={Link} href="/ceiling" size="sm">
                  {t("isCeiling")}
                </Anchor>
              </List.Item>
            )}
          </List>
        </Alert>
      )}

      <form onSubmit={save} noValidate>
        <Stack gap="md">
          <TextInput
            label={t("name")}
            value={draft.name}
            onChange={(event) => set({ name: event.currentTarget.value })}
            error={issues.name}
            required
          />
          <TextInput
            label={t("description")}
            description={
              kind === "skill" ? t("skillDescriptionHint") : undefined
            }
            value={draft.description}
            onChange={(event) =>
              set({ description: event.currentTarget.value })
            }
          />
          <TextInput
            label={t("category")}
            value={draft.category}
            onChange={(event) => set({ category: event.currentTarget.value })}
            error={issues.category}
          />
          <KindFields
            draft={draft}
            set={set}
            issues={issues}
            saved={item !== undefined}
          />
          {error && (
            <Alert color="red" title={tCommon("saveFailed")}>
              {error}
            </Alert>
          )}
          <Group>
            <Button type="submit" loading={pending}>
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

      {item?.kind === "skill" && (
        <SkillFiles
          itemID={item.id}
          files={item.spec.files}
          onChange={onSaved}
        />
      )}
      {item?.kind === "mcp" && (
        <Stack gap="xs" align="flex-start">
          <Button
            variant="default"
            loading={testing.pending}
            onClick={() => void test(item.id)}
          >
            {t("test")}
          </Button>
          {testing.error && <Alert color="red">{testing.error}</Alert>}
          {tools && (
            <Stack gap={4} role="status">
              <Text size="sm" fw={600}>
                {t("toolCount", { count: tools.length })}
              </Text>
              {tools.map((tool) => (
                <Text key={tool.name} size="sm">
                  {tool.name}
                  <Text span c="dimmed">
                    {" "}
                    {tool.description}
                  </Text>
                </Text>
              ))}
            </Stack>
          )}
        </Stack>
      )}
    </Stack>
  );
}
