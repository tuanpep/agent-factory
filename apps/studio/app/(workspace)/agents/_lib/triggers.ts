import { Api } from "@xone/contracts/api";
import { Trigger } from "@xone/contracts/trigger";

export type TriggerDraft = {
  kind: Trigger.Kind;
  schedule: string;
  taskTemplate: string;
  inputMap?: string;
  inputs?: string;
  enabled: boolean;
  session?: "new" | "continue";
  sessionID?: string;
  whenBusy?: "skip" | "queue";
};

export const emptyTriggerDraft = (): TriggerDraft => ({
  kind: "cron",
  schedule: "0 9 * * *",
  taskTemplate: "",
  inputMap: "",
  inputs: "",
  enabled: true,
  session: "new",
  sessionID: "",
  whenBusy: "skip",
});

export type DraftIssues = Record<string, string>;

function parseObjectField(
  text: string,
  path: string,
  issues: DraftIssues,
): Record<string, unknown> | undefined {
  if (!text.trim()) return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      issues[path] = "Use a JSON object.";
      return undefined;
    }
    return parsed as Record<string, unknown>;
  } catch {
    issues[path] = "Enter valid JSON.";
    return undefined;
  }
}

/** The API body, or what is wrong with the trigger form. */
export function toTriggerInput(
  draft: TriggerDraft,
  runAs: string,
): { input: Trigger.CreateInput } | { issues: DraftIssues } {
  const issues: DraftIssues = {};
  const inputMap =
    draft.kind === "webhook"
      ? parseObjectField(draft.inputMap ?? "", "inputMap", issues)
      : undefined;
  const inputs = parseObjectField(draft.inputs ?? "", "inputs", issues);
  if (Object.keys(issues).length > 0) return { issues };
  const taskTemplate = draft.taskTemplate.trim()
    ? draft.taskTemplate
    : undefined;
  const parsed = Trigger.CreateInput.safeParse({
    kind: draft.kind,
    ...(draft.kind === "cron" ? { schedule: draft.schedule } : {}),
    ...(taskTemplate === undefined ? {} : { taskTemplate }),
    ...(inputMap === undefined ? {} : { inputMap }),
    ...(inputs === undefined ? {} : { inputs }),
    ...(draft.session === "continue"
      ? {
          session: {
            mode: "continue",
            sessionID: draft.sessionID,
            whenBusy: draft.whenBusy,
          },
        }
      : {}),
    runAs,
    enabled: draft.enabled,
  });
  if (parsed.success) return { input: parsed.data };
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
