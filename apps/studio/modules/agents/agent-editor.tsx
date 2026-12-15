"use client";

import {
  Alert,
  Anchor,
  Breadcrumbs,
  Button,
  Group,
  List,
  MultiSelect,
  NumberInput,
  Select,
  Stack,
  Text,
  TextInput,
  Textarea,
} from "@mantine/core";
import type { AgentSpec } from "@xone/contracts/agent-spec";
import { Agent } from "@xone/contracts/agent";
import type { Catalog } from "@xone/contracts/catalog";
import type { Registry } from "@xone/contracts/registry";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { DeleteButton } from "../components/delete-button";
import { client } from "../lib/client";
import { choices, issueAt, type Issues } from "../lib/issues";
import { useAction } from "../lib/use-request";
import { RulesEditor } from "../rules/rules-editor";
import { emptyDraft, toDraft, toInput, type AgentDraft } from "./agent-form";
import { ToolFields } from "./tool-fields";

export function AgentEditor({
  detail,
  packs,
  items,
  agents,
  onSaved,
}: {
  /** Undefined while creating. */
  detail?: AgentSpec.Detail;
  packs: Catalog.Pack[];
  items: Registry.Summary[];
  agents: AgentSpec.Detail[];
  onSaved: () => void;
}) {
  const t = useTranslations("Agents");
  const tCommon = useTranslations("Common");
  const router = useRouter();
  const [draft, setDraft] = useState<AgentDraft>(() =>
    detail ? toDraft(detail.spec) : emptyDraft(),
  );
  const [issues, setIssues] = useState<Issues>({});
  const [saved, setSaved] = useState(false);
  const { pending, error, run } = useAction();
  const id = detail?.spec.id;

  const set = (patch: Partial<AgentDraft>) => {
    setSaved(false);
    setDraft((last) => ({ ...last, ...patch }));
  };
  const ofKind = (kind: Registry.Kind) =>
    items.filter((item) => item.kind === kind);
  const others = agents
    .map((agent) => agent.spec)
    .filter((spec) => spec.id !== id && spec.mode !== "primary");

  async function save(event: FormEvent) {
    event.preventDefault();
    const found = toInput(draft);
    setIssues("issues" in found ? found.issues : {});
    if ("issues" in found) return;
    const done = await run(() =>
      id
        ? client.agent.update(id, found.input)
        : client.agent.create(found.input),
    );
    if (!done) return;
    if (id) {
      setSaved(true);
      onSaved();
      return;
    }
    // The page may stay mounted behind the next one; start the next new agent empty.
    setDraft(emptyDraft());
    router.push(`/agents/${done.value.id}`);
  }

  async function remove(agentID: string) {
    if (await run(() => client.agent.remove(agentID))) router.push("/agents");
  }

  const reference = (
    field: "prompts" | "skills" | "policies",
    kind: Registry.Kind,
  ) => (
    <MultiSelect
      label={t(field)}
      data={choices(ofKind(kind), draft[field] ?? [])}
      value={draft[field] ?? []}
      onChange={(value) => set({ [field]: value })}
      searchable
    />
  );
  const rulesIssue = issues.permission;

  return (
    <form onSubmit={save} noValidate>
      <Stack gap="md" maw={720} mx="auto">
        <PageHeader
          breadcrumbs={
            <Breadcrumbs>
              <Anchor component={Link} href="/agents" size="sm">
                {t("title")}
              </Anchor>
            </Breadcrumbs>
          }
          title={detail ? detail.spec.name : t("new")}
          actions={
            detail && (
              <DeleteButton
                name={detail.spec.name}
                pending={pending}
                onConfirm={() => void remove(detail.spec.id)}
              />
            )
          }
        />
        {detail && detail.errors.length > 0 && (
          <Alert color="red" title={t("cannotRun")}>
            <List size="sm">
              {detail.errors.map((found, index) => (
                <List.Item key={index}>
                  {found.path.join(".")}: {found.message}
                </List.Item>
              ))}
            </List>
          </Alert>
        )}

        <TextInput
          label={t("name")}
          value={draft.name}
          onChange={(event) => set({ name: event.currentTarget.value })}
          error={issues.name}
          required
        />
        <TextInput
          label={t("description")}
          value={draft.description ?? ""}
          onChange={(event) => set({ description: event.currentTarget.value })}
        />
        <Group grow align="flex-start">
          <TextInput
            label={t("category")}
            value={draft.category ?? ""}
            onChange={(event) => set({ category: event.currentTarget.value })}
            error={issues.category}
          />
          <Select
            label={t("mode")}
            data={Agent.Mode.options.map((value) => ({
              value,
              label: t(`modes.${value}`),
            }))}
            value={draft.mode}
            onChange={(value) => set({ mode: Agent.Mode.parse(value) })}
            allowDeselect={false}
          />
        </Group>
        {reference("prompts", "prompt")}
        <Textarea
          label={t("prompt")}
          value={draft.prompt ?? ""}
          onChange={(event) => set({ prompt: event.currentTarget.value })}
          autosize
          minRows={5}
        />
        <ToolFields
          value={draft.tools}
          onChange={(tools) => set({ tools })}
          packs={packs}
          servers={ofKind("mcp")}
          issues={issues}
        />
        {reference("skills", "skill")}
        <MultiSelect
          label={t("subagents")}
          data={choices(others, draft.subagents ?? [])}
          value={draft.subagents ?? []}
          onChange={(subagents) => set({ subagents })}
          searchable
        />
        {reference("policies", "policy")}
        <RulesEditor
          label={t("rules")}
          rows={draft.rules}
          onChange={(rules) => set({ rules })}
          error={rulesIssue && t(`ruleIssues.${rulesIssue}`)}
        />
        <Group grow align="flex-start">
          <NumberInput
            label={t("maxSteps")}
            placeholder={t("default")}
            value={draft.maxSteps}
            onChange={(maxSteps) => set({ maxSteps })}
            error={issueAt(issues, "limits.maxSteps")}
            allowDecimal={false}
            min={1}
          />
          <NumberInput
            label={t("maxTokens")}
            placeholder={t("default")}
            value={draft.maxTokens}
            onChange={(maxTokens) => set({ maxTokens })}
            error={issueAt(issues, "limits.budget")}
            allowDecimal={false}
            min={1}
          />
        </Group>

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
  );
}
