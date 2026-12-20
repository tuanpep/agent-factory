import { Api } from "@xone/contracts/api";
import { Trigger } from "@xone/contracts/trigger";

export type TriggerDraft = {
  kind: Trigger.Kind;
  schedule: string;
  taskTemplate: string;
  enabled: boolean;
};

export const emptyTriggerDraft = (): TriggerDraft => ({
  kind: "cron",
  schedule: "0 9 * * *",
  taskTemplate: "",
  enabled: true,
});

export type DraftIssues = Record<string, string>;

/** The API body, or what is wrong with the trigger form. */
export function toTriggerInput(
  draft: TriggerDraft,
  runAs: string,
): { input: Trigger.CreateInput } | { issues: DraftIssues } {
  const parsed = Trigger.CreateInput.safeParse({
    kind: draft.kind,
    ...(draft.kind === "cron" ? { schedule: draft.schedule } : {}),
    taskTemplate: draft.taskTemplate,
    runAs,
    enabled: draft.enabled,
  });
  if (parsed.success) return { input: parsed.data };
  const issues: DraftIssues = {};
  for (const issue of parsed.error.issues) {
    const path = issue.path.map(String).join(".") || "form";
    issues[path] ??= issue.message;
  }
  return { issues };
}

/** The API body, or what is wrong with the key name. */
export function toKeyInput(
  name: string,
): { input: Trigger.KeyCreateInput } | { issues: DraftIssues } {
  const parsed = Trigger.KeyCreateInput.safeParse({ name });
  if (parsed.success) return { input: parsed.data };
  const issues: DraftIssues = {};
  for (const issue of parsed.error.issues) {
    const path = issue.path.map(String).join(".") || "form";
    issues[path] ??= issue.message;
  }
  return { issues };
}

/** The rendered task preview for a webhook template, or undefined while it is empty or malformed. */
export function webhookPreview(taskTemplate: string): string | undefined {
  if (taskTemplate.trim().length === 0 || Trigger.templateError(taskTemplate))
    return undefined;
  return Trigger.preview(taskTemplate);
}

export const webhookPath = (triggerID: string): string =>
  Api.path(Api.routes.trigger.webhook.path, { triggerID });
