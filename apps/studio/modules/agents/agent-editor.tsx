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
  Title,
} from "@mantine/core";
import { Agent } from "@xone/contracts/agent";
import type { AgentSpec } from "@xone/contracts/agent-spec";
import type { Provider } from "@xone/contracts/provider";
import type { Registry } from "@xone/contracts/registry";
import type { Toolbox } from "@xone/contracts/toolbox";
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
  items,
  agents,
  toolboxes,
  providers,
  onSaved,
}: {
  /** Undefined while creating. */
  detail?: Awaited<ReturnType<typeof client.agent.get>>;
  items: Registry.Summary[];
  agents: AgentSpec.Detail[];
  toolboxes: Toolbox.Summary[];
  providers: Provider.Info[];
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
  const provider = providers.find((item) => item.id === draft.provider);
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
      <Stack gap="md" maw={880}>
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
        {detail?.effective && (
          <EffectiveConfiguration effective={detail.effective} />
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
        <Group grow align="flex-start">
          <Select
            label={t("provider")}
            description={t("providerHint")}
            data={providers.map((item) => ({
              value: item.id,
              label: item.name,
            }))}
            value={draft.provider ?? null}
            onChange={(value) =>
              set({ provider: value ?? undefined, model: undefined })
            }
            error={issues.provider}
            placeholder={t("providerPlaceholder")}
            allowDeselect={false}
            required
          />
          <Select
            label={t("model")}
            description={t("modelHint")}
            data={(provider?.models ?? []).map((value) => ({
              value,
              label: value,
            }))}
            value={draft.model ?? null}
            onChange={(value) => set({ model: value ?? undefined })}
            error={issues.model}
            placeholder={t("modelPlaceholder")}
            allowDeselect={false}
            disabled={!provider}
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
          servers={ofKind("mcp")}
          toolboxes={toolboxes}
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

function EffectiveConfiguration({ effective }: { effective: Agent.Effective }) {
  const t = useTranslations("Agents.effective");
  const { maxSteps, runTokenBudget, completionTokenLimit, ceiling } = effective;
  // The compiler preserves repeated references; count occurrences per block, not positions in the list.
  const occurrences = new Map<string, number>();
  const promptComponents = effective.promptComponents.map((part) => {
    if (part.kind !== "block") {
      return {
        key: part.kind,
        label: t(part.kind === "agent" ? "agentPrompt" : "skills"),
      };
    }
    const occurrence = (occurrences.get(part.id) ?? 0) + 1;
    occurrences.set(part.id, occurrence);
    return {
      key: `${part.id}:${occurrence}`,
      label: t("block", { name: part.name }),
    };
  });
  return (
    <section aria-labelledby="effective-configuration">
      <Stack gap="xs" style={{ overflowWrap: "anywhere" }}>
        <Title id="effective-configuration" order={2} size="h4">
          {t("title")}
        </Title>
        <Text size="sm" c="dimmed">
          {t("savedOnly")}
        </Text>
        <Text size="sm">{t("model", { name: effective.model })}</Text>
        <Text size="sm">
          {t("steps", { value: maxSteps.value, source: t(maxSteps.source) })}
        </Text>
        <Text size="sm">
          {runTokenBudget.source === "agent"
            ? t("runTokens", {
                value: runTokenBudget.value,
                source: t("agent"),
              })
            : t("noRunBudget")}
        </Text>
        {completionTokenLimit && (
          <Text size="sm">
            {t("completionTokens", {
              value: completionTokenLimit.value,
              source: t(completionTokenLimit.source),
            })}
          </Text>
        )}
        <Text size="sm">
          {t("tools", { names: effective.tools.join(", ") || t("none") })}
        </Text>
        <Text size="sm" fw={500}>
          {t("promptComponents")}
        </Text>
        {promptComponents.length ? (
          <List size="sm" type="ordered">
            {promptComponents.map(({ key, label }) => (
              <List.Item key={key}>{label}</List.Item>
            ))}
          </List>
        ) : (
          <Text size="sm">{t("none")}</Text>
        )}
        <Text size="sm">
          {t("policies", {
            names:
              [
                ...effective.policies,
                ...(effective.ownRules ? [t("ownRules")] : []),
              ].join(", ") || t("none"),
          })}
        </Text>
        <Text size="sm">
          {t("ceiling", {
            name:
              ceiling.source === "registry"
                ? t("registryCeiling", { name: ceiling.name })
                : t("server"),
          })}
        </Text>
        <Text size="sm" c="dimmed">
          {t("permissionNote")}
        </Text>
      </Stack>
    </section>
  );
}
