"use client";

import { TagsInput, TextInput, Textarea } from "@mantine/core";
import { useTranslations } from "next-intl";

import { issueAt, type Issues } from "../lib/issues";
import { RulesEditor } from "../rules/rules-editor";
import type { ItemDraft } from "./item-form";

/** The fields that only one kind of item has. */
export function KindFields({
  draft,
  set,
  issues,
  saved,
}: {
  draft: ItemDraft;
  set: (patch: Partial<ItemDraft>) => void;
  issues: Issues;
  /** True once stored, when an MCP server's prefix can no longer change. */
  saved: boolean;
}) {
  const t = useTranslations("Registry");

  const area = (
    field: "body" | "headers",
    label: string,
    description?: string,
    minRows = 3,
  ) => (
    <Textarea
      label={label}
      description={description}
      value={draft[field]}
      onChange={(event) => set({ [field]: event.currentTarget.value })}
      error={issueAt(
        issues,
        field === "body" ? "spec.body" : `spec.transport.${field}`,
      )}
      autosize
      minRows={minRows}
      ff={field === "body" ? undefined : "monospace"}
    />
  );
  const input = (
    field: "prefix" | "url",
    label: string,
    path: string,
    disabled = false,
  ) => (
    <TextInput
      label={label}
      value={draft[field]}
      onChange={(event) => set({ [field]: event.currentTarget.value })}
      error={issues[path]}
      disabled={disabled}
      required
    />
  );

  if (draft.kind === "prompt")
    return area("body", t("promptBody"), undefined, 8);
  if (draft.kind === "skill")
    return area("body", t("skillBody"), t("skillBodyHint"), 8);

  if (draft.kind === "policy")
    return (
      <>
        <RulesEditor
          label={t("rules")}
          rows={draft.rules}
          onChange={(rules) => set({ rules })}
          error={
            issues["spec.rules"] && t(`ruleIssues.${issues["spec.rules"]}`)
          }
        />
        <TagsInput
          label={t("noRemember")}
          description={t("noRememberHint")}
          value={draft.noRemember}
          onChange={(noRemember) => set({ noRemember })}
        />
      </>
    );

  return (
    <>
      {input("prefix", t("prefix"), "spec.prefix", saved)}
      {input("url", "URL", "spec.transport.url")}
      {area("headers", t("headers"), t("secretHint"))}
    </>
  );
}
