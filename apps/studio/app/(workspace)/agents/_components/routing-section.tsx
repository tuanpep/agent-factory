"use client";

import {
  ActionIcon,
  Autocomplete,
  Button,
  Group,
  MultiSelect,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  TagsInput,
  Text,
  TextInput,
} from "@mantine/core";
import type { Registry } from "@xone/contracts/registry";
import {
  IconArrowDown,
  IconArrowUp,
  IconPlus,
  IconTrash,
} from "@tabler/icons-react";
import { useTranslations } from "next-intl";

import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { client } from "@/app/_lib/client";
import { issueAt, type Issues } from "@/app/_lib/issues";
import { useResource } from "@/app/_lib/use-request";
import { moveItem, type AgentDraft } from "../_lib/agent-form";
import {
  newRouting,
  newRule,
  predicateValues,
  promptKey,
  promptRef,
  withProfile,
  type Predicate,
  type Routing,
  type RoutingChoice,
  type RoutingRule,
} from "../_lib/routing-form";

const loadSettings = async () => client.settings.get();

/** Rules that pick extra prompt blocks and a model profile from facts the server holds. The first match wins. */
export function RoutingSection({
  draft,
  onChange,
  issues,
  prompts,
  disabled,
}: {
  draft: AgentDraft;
  onChange: (patch: Partial<AgentDraft>) => void;
  issues: Issues;
  prompts: readonly Registry.Summary[];
  disabled?: boolean;
}) {
  const t = useTranslations("Agents.routing");
  const routing = draft.routing as Routing | undefined;
  // The approved IDs are suggestions; the server refuses one that does not exist.
  const settings = useResource("settings.info", loadSettings);
  const profiles = (settings.data?.modelProfiles ?? []).map(
    (profile) => profile.id,
  );
  const update = (next: Routing | undefined) => onChange({ routing: next });
  const setRules = (rules: RoutingRule[]) =>
    update({ ...routing!, rules });
  const fields = [
    "user.region",
    "user.role",
    "run.origin",
    ...draft.inputFields
      .filter((field) => field.name.trim())
      .map((field) => `input.${field.name.trim()}`),
  ];
  const typeOf = (field: string) =>
    draft.inputFields.find((input) => `input.${input.name.trim()}` === field)
      ?.type;

  function choiceFields(
    choice: RoutingChoice,
    prefix: string,
    change: (next: RoutingChoice) => void,
  ) {
    const options = prompts.map((item) => ({
      value: item.id as string,
      label: item.name,
    }));
    const selected = (choice.prompts ?? []).map(promptKey);
    return (
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <MultiSelect
          id={fieldAnchorId(`${prefix}.prompts`)}
          label={t("prompts")}
          data={[
            ...options,
            ...selected
              .filter((key) => !options.some((option) => option.value === key))
              .map((key) => ({ value: key, label: key })),
          ]}
          value={selected}
          onChange={(keys) =>
            change({ ...choice, prompts: keys.map(promptRef) })
          }
          searchable
          error={issueAt(issues, `${prefix}.prompts`)}
          disabled={disabled}
        />
        <Autocomplete
          id={fieldAnchorId(`${prefix}.profile`)}
          label={t("profile")}
          description={t("profileHint")}
          data={profiles}
          value={choice.profile ?? ""}
          onChange={(profile) => change(withProfile(choice, profile))}
          error={issueAt(issues, `${prefix}.profile`)}
          disabled={disabled}
        />
      </SimpleGrid>
    );
  }

  return (
    <FormSection
      id="routing"
      title={t("title")}
      description={t("description")}
      actions={
        <Button
          type="button"
          size="xs"
          variant="default"
          disabled={disabled || (routing?.rules.length ?? 0) >= 20}
          leftSection={<IconPlus size={14} aria-hidden />}
          onClick={() =>
            routing
              ? setRules([...routing.rules, newRule(routing.rules)])
              : update(newRouting())
          }
        >
          {t("addRule")}
        </Button>
      }
    >
      {!routing && (
        <Text size="sm" c="dimmed">
          {t("empty")}
        </Text>
      )}
      {routing?.rules.map((rule, index) => {
        const prefix = `routing.rules.${index}`;
        const name = rule.id || t("rule", { number: index + 1 });
        const change = (next: RoutingRule) =>
          setRules(
            routing.rules.map((entry, current) =>
              current === index ? next : entry,
            ),
          );
        const setWhen = (position: number, next: Predicate) =>
          change({
            ...rule,
            when: rule.when.map((entry, current) =>
              current === position ? next : entry,
            ),
          });
        return (
          <Paper key={index} withBorder p="sm" role="group" aria-label={name}>
            <Stack gap="sm">
              <Group align="flex-end" justify="space-between" gap="xs">
                <TextInput
                  id={fieldAnchorId(`${prefix}.id`)}
                  label={t("ruleID")}
                  value={rule.id}
                  onChange={(event) =>
                    change({ ...rule, id: event.currentTarget.value })
                  }
                  error={issueAt(issues, `${prefix}.id`)}
                  disabled={disabled}
                />
                <Group gap={4}>
                  <ActionIcon
                    variant="default"
                    aria-label={t("moveUp", { name })}
                    disabled={disabled || index === 0}
                    onClick={() =>
                      setRules(moveItem(routing.rules, index, index - 1))
                    }
                  >
                    <IconArrowUp size={14} aria-hidden />
                  </ActionIcon>
                  <ActionIcon
                    variant="default"
                    aria-label={t("moveDown", { name })}
                    disabled={disabled || index === routing.rules.length - 1}
                    onClick={() =>
                      setRules(moveItem(routing.rules, index, index + 1))
                    }
                  >
                    <IconArrowDown size={14} aria-hidden />
                  </ActionIcon>
                  <ActionIcon
                    variant="subtle"
                    color="red"
                    aria-label={t("removeRule", { name })}
                    disabled={disabled}
                    onClick={() => {
                      const rest = routing.rules.filter(
                        (_, current) => current !== index,
                      );
                      // With no rule left there is nothing to route.
                      update(
                        rest.length ? { ...routing, rules: rest } : undefined,
                      );
                    }}
                  >
                    <IconTrash size={14} aria-hidden />
                  </ActionIcon>
                </Group>
              </Group>
              {issueAt(issues, `${prefix}.when`) && (
                <Text size="xs" c="red" role="alert">
                  {issueAt(issues, `${prefix}.when`)}
                </Text>
              )}
              {rule.when.map((predicate, position) => {
                const at = `${prefix}.when.${position}`;
                return (
                  <Group key={position} align="flex-end" gap="xs">
                    <Select
                      id={fieldAnchorId(`${at}.field`)}
                      label={t("field")}
                      data={[...new Set([...fields, predicate.field])]}
                      value={predicate.field}
                      onChange={(field) => {
                        if (field) setWhen(position, { field, in: [] });
                      }}
                      allowDeselect={false}
                      error={issueAt(issues, `${at}.field`)}
                      disabled={disabled}
                    />
                    <TagsInput
                      id={fieldAnchorId(`${at}.in`)}
                      label={t("values")}
                      style={{ flex: 1 }}
                      value={predicate.in.map(String)}
                      onChange={(values) =>
                        setWhen(position, {
                          ...predicate,
                          in: predicateValues(typeOf(predicate.field), values),
                        })
                      }
                      error={
                        issueAt(issues, `${at}.in`) ?? issueAt(issues, at)
                      }
                      disabled={disabled}
                    />
                    <ActionIcon
                      variant="subtle"
                      color="red"
                      aria-label={t("removeCondition", { name })}
                      disabled={disabled || rule.when.length === 1}
                      onClick={() =>
                        change({
                          ...rule,
                          when: rule.when.filter(
                            (_, current) => current !== position,
                          ),
                        })
                      }
                    >
                      <IconTrash size={14} aria-hidden />
                    </ActionIcon>
                  </Group>
                );
              })}
              <Button
                type="button"
                size="xs"
                variant="subtle"
                w="fit-content"
                disabled={disabled || rule.when.length >= 10}
                onClick={() =>
                  change({
                    ...rule,
                    when: [...rule.when, { field: "user.role", in: [] }],
                  })
                }
              >
                {t("addCondition")}
              </Button>
              {choiceFields(rule, prefix, (next) =>
                change(next as RoutingRule),
              )}
            </Stack>
          </Paper>
        );
      })}
      {routing && (
        <Paper withBorder p="sm" role="group" aria-label={t("default")}>
          <Stack gap="sm">
            <Text size="sm" fw={600}>
              {t("default")}
            </Text>
            {choiceFields(routing.default, "routing.default", (next) =>
              update({ ...routing, default: next }),
            )}
          </Stack>
        </Paper>
      )}
    </FormSection>
  );
}
