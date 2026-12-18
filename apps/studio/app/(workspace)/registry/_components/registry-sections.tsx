"use client";

import {
  Alert,
  Anchor,
  Button,
  Group,
  List,
  Loader,
  Stack,
  TagsInput,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import type { Registry } from "@xone/contracts/registry";
import { useTranslations } from "next-intl";
import Link from "next/link";

import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { RulesEditor } from "@/app/_components/rules-editor";
import { issueAt, type Issues } from "@/app/_lib/issues";
import type {
  CommonFields,
  PolicyDraft,
  PromptDraft,
  RegistryDraft,
  SkillDraft,
} from "../_lib/item-form";

export function BasicsSection({
  draft,
  kind,
  onChange,
  issues,
  disabled,
}: {
  draft: Pick<RegistryDraft, "name" | "description" | "category">;
  kind: Registry.Kind;
  onChange: (patch: Partial<CommonFields>) => void;
  issues: Issues;
  disabled?: boolean;
}) {
  const t = useTranslations("Registry");

  return (
    <FormSection
      id="basics"
      title={t("sections.basics")}
      description={t("basicsHint")}
    >
      <TextInput
        id={fieldAnchorId("name")}
        label={t("name")}
        description={t("nameHint")}
        value={draft.name}
        onChange={(event) => onChange({ name: event.currentTarget.value })}
        error={issues.name}
        required
        disabled={disabled}
      />
      <Textarea
        id={fieldAnchorId("description")}
        label={t("description")}
        description={
          kind === "skill" ? t("skillDescriptionHint") : t("descriptionHint")
        }
        value={draft.description}
        onChange={(event) =>
          onChange({ description: event.currentTarget.value })
        }
        error={issueAt(issues, "description")}
        autosize
        minRows={2}
        disabled={disabled}
      />
      <TextInput
        id={fieldAnchorId("category")}
        label={t("category")}
        description={t("categoryHint")}
        value={draft.category}
        onChange={(event) => onChange({ category: event.currentTarget.value })}
        error={issueAt(issues, "category")}
        disabled={disabled}
      />
    </FormSection>
  );
}

export function PolicySection({
  draft,
  onChange,
  issues,
  disabled,
}: {
  draft: PolicyDraft;
  onChange: (draft: PolicyDraft) => void;
  issues: Issues;
  disabled?: boolean;
}) {
  const t = useTranslations("Registry");

  return (
    <FormSection id="kind-fields" title={t("sections.policy")}>
      <RulesEditor
        id={fieldAnchorId("spec.rules")}
        label={t("policy.rules")}
        rows={draft.rules}
        onChange={(rules) => onChange({ ...draft, rules })}
        error={issueAt(issues, "spec.rules")}
        description={t("policy.rulesHint")}
        disabled={disabled}
      />
      <TagsInput
        id={fieldAnchorId("spec.noRemember")}
        label={t("policy.noRemember")}
        description={t("policy.noRememberHint")}
        placeholder={t("policy.noRememberPlaceholder")}
        value={draft.noRemember}
        onChange={(noRemember) => onChange({ ...draft, noRemember })}
        error={issueAt(issues, "spec.noRemember")}
        disabled={disabled}
      />
    </FormSection>
  );
}

export function SkillFields({
  draft,
  onChange,
  issues,
  disabled,
}: {
  draft: SkillDraft;
  onChange: (draft: SkillDraft) => void;
  issues: Issues;
  disabled?: boolean;
}) {
  const t = useTranslations("Registry");

  return (
    <FormSection
      id="instructions"
      title={t("sections.instructions")}
      description={t("skill.instructionsHint")}
    >
      <Textarea
        id={fieldAnchorId("spec.body")}
        label={t("skill.instructions")}
        value={draft.body}
        onChange={(event) =>
          onChange({ ...draft, body: event.currentTarget.value })
        }
        error={issueAt(issues, "spec.body")}
        minRows={8}
        disabled={disabled}
      />
    </FormSection>
  );
}

export function PromptFields({
  draft,
  onChange,
  issues,
  disabled,
}: {
  draft: PromptDraft;
  onChange: (draft: PromptDraft) => void;
  issues: Issues;
  disabled?: boolean;
}) {
  const t = useTranslations("Registry");

  return (
    <FormSection
      id="prompt"
      title={t("sections.prompt")}
      description={t("prompt.bodyHint")}
    >
      <Textarea
        id={fieldAnchorId("spec.body")}
        label={t("prompt.body")}
        value={draft.body}
        onChange={(event) =>
          onChange({ ...draft, body: event.currentTarget.value })
        }
        error={issueAt(issues, "spec.body")}
        minRows={8}
        disabled={disabled}
      />
    </FormSection>
  );
}

export function UsageSection({
  usage,
  error,
  onRetry,
  notSaved = false,
}: {
  usage?: Registry.Usage;
  error?: string;
  onRetry?: () => void;
  /** A new item has no stored identity yet, so usage is only checked after saving. */
  notSaved?: boolean;
}) {
  const t = useTranslations("Registry");
  const tCommon = useTranslations("Common");

  return (
    <FormSection
      id="usage"
      title={t("usage.title")}
      description={t("usage.description")}
    >
      {notSaved ? (
        <Text size="sm" c="dimmed">
          {t("usage.notSaved")}
        </Text>
      ) : usage ? (
        usage.ceiling || usage.agents.length > 0 ? (
          <Alert
            id="registry-usage-alert"
            color="yellow"
            title={t("usage.blockedTitle")}
          >
            <Stack gap="xs">
              {usage.ceiling && (
                <Stack gap={4}>
                  <Text size="sm">{t("usage.ceilingHint")}</Text>
                  <Anchor component={Link} href="/ceiling" size="sm">
                    {t("usage.ceilingLink")}
                  </Anchor>
                </Stack>
              )}
              {usage.agents.length > 0 && (
                <Stack gap={4}>
                  <Text size="sm">
                    {t("usage.agentsHint", { count: usage.agents.length })}
                  </Text>
                  <List size="sm">
                    {usage.agents.map((agent) => (
                      <List.Item key={agent.id}>
                        <Anchor
                          component={Link}
                          href={`/agents/${agent.id}`}
                          size="sm"
                        >
                          {agent.name}
                        </Anchor>
                      </List.Item>
                    ))}
                  </List>
                </Stack>
              )}
            </Stack>
          </Alert>
        ) : (
          <Text size="sm" c="dimmed">
            {t("usage.unused")}
          </Text>
        )
      ) : error ? (
        <Alert color="red" title={t("usage.loadFailed")} role="alert">
          <Stack gap="sm">
            <Text size="sm">{error}</Text>
            {onRetry && (
              <Button
                type="button"
                variant="default"
                size="xs"
                w="fit-content"
                onClick={onRetry}
              >
                {tCommon("retry")}
              </Button>
            )}
          </Stack>
        </Alert>
      ) : (
        <Group gap="xs">
          <Loader size="sm" aria-hidden />
          <Text size="sm" c="dimmed">
            {t("usage.loading")}
          </Text>
        </Group>
      )}
    </FormSection>
  );
}
