import { Guardrail } from "@xone/contracts/guardrail";
import { Registry } from "@xone/contracts/registry";

import { toIssues, type Issues } from "@/app/_lib/issues";
import {
  toRows,
  toRuleset,
  type RuleError,
  type RuleRow,
} from "@/app/_lib/rules";

export type HeaderRow = { key: string; value: string };

export type CommonFields = {
  name: string;
  description: string;
  category: string;
};

export type PolicyDraft = CommonFields & {
  kind: "policy";
  rules: RuleRow[];
  noRemember: string[];
};

export type SkillDraft = CommonFields & {
  kind: "skill";
  body: string;
};

export type PromptDraft = CommonFields & {
  kind: "prompt";
  body: string;
};

export type McpDraft = CommonFields & {
  kind: "mcp";
  prefix: string;
  url: string;
  headers: HeaderRow[];
};

export type GuardrailDraft = CommonFields & {
  kind: "guardrail";
  guardrailType: Guardrail.Spec["type"];
  action: "block" | "redact" | "mask";
  regex: string[];
  words: string[];
  caseSensitive: boolean;
  piiTypes: Guardrail.PiiType[];
  formats: Guardrail.SecretFormat[];
  schema: string;
  classifierProvider: string;
  classifierModel: string;
  rubric: string;
  httpUrl: string;
  credentialSecret: string;
  credentialHeader: string;
  credentialPrefix: string;
  requestTemplate: string;
  requestPointer: string;
  verdictPointer: string;
  verdictBlock: string;
  verdictReasonPointer: string;
  stages: Guardrail.Stage[];
  onError: Guardrail.OnError;
  reason: string;
};

export type RegistryDraft =
  PolicyDraft | SkillDraft | PromptDraft | McpDraft | GuardrailDraft;

export type HeaderIssue = "emptyKey" | "duplicate";

export type GuardrailIssue = "schema" | "template" | "blockValues";

export type ItemFormMessages = {
  rules: Record<RuleError, string>;
  header: Record<HeaderIssue, string>;
  guardrail: Record<GuardrailIssue, string>;
};

export const DEFAULT_ITEM_FORM_MESSAGES: ItemFormMessages = {
  rules: {
    tool: "Every rule needs a tool.",
    duplicate: "Two rules cover the same tool and pattern.",
  },
  header: {
    emptyKey: "Every header needs a name.",
    duplicate: "Two headers have the same name.",
  },
  guardrail: {
    schema: "Enter a JSON object for the schema.",
    template: "Enter a JSON object for the request body.",
    blockValues: "Enter a JSON array of values that mean blocked.",
  },
};

export const SKILL_FILE_EXTENSIONS = [
  "docx",
  "xlsx",
  "pptx",
  "odt",
  "ods",
  "odp",
  "pdf",
  "rtf",
  "html",
  "htm",
  "epub",
  "tex",
  "txt",
  "text",
  "md",
  "markdown",
  "json",
  "yaml",
  "yml",
  "xml",
  "log",
  "csv",
  "tsv",
] as const;

export const SKILL_FILE_ACCEPT = SKILL_FILE_EXTENSIONS.map(
  (extension) => `.${extension}`,
).join(",");

export const MAX_SKILL_FILE_BYTES = Registry.MAX_FILE_BYTES;

export type SkillFileIssue = "empty" | "tooLarge" | "unsupported" | "duplicate";

export const emptyDraft = (kind: Registry.Kind): RegistryDraft => {
  const common: CommonFields = {
    name: "",
    description: "",
    category: Registry.DEFAULT_CATEGORY,
  };
  switch (kind) {
    case "policy":
      return { ...common, kind: "policy", rules: [], noRemember: [] };
    case "skill":
      return { ...common, kind: "skill", body: "" };
    case "prompt":
      return { ...common, kind: "prompt", body: "" };
    case "mcp":
      return {
        ...common,
        kind: "mcp",
        prefix: "",
        url: "",
        headers: [],
      };
    case "guardrail":
      return {
        ...common,
        kind: "guardrail",
        guardrailType: "pattern",
        action: "block",
        regex: [],
        words: [],
        caseSensitive: false,
        piiTypes: [...Guardrail.PiiType.options],
        formats: [...Guardrail.SecretFormat.options],
        schema: '{\n  "type": "object"\n}',
        classifierProvider: "",
        classifierModel: "",
        rubric: "",
        httpUrl: "",
        credentialSecret: "",
        credentialHeader: "Authorization",
        credentialPrefix: "Bearer ",
        requestTemplate: '{\n  "content": ""\n}',
        requestPointer: "/content",
        verdictPointer: "",
        verdictBlock: "[true]",
        verdictReasonPointer: "",
        stages: [...Guardrail.STAGES],
        onError: "block",
        reason: "",
      };
  }
};

export const toHeaderRows = (headers: Record<string, string>): HeaderRow[] =>
  Object.entries(headers).map(([key, value]) => ({ key, value }));

export const headersFromRows = (
  rows: readonly HeaderRow[],
): { headers: Record<string, string> } | { error: HeaderIssue } => {
  const entries: [string, string][] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const key = row.key.trim();
    if (!key) {
      if (row.value.trim() !== "") return { error: "emptyKey" };
      continue;
    }
    const lower = key.toLowerCase();
    if (seen.has(lower)) return { error: "duplicate" };
    seen.add(lower);
    entries.push([key, row.value]);
  }
  return { headers: Object.fromEntries(entries) };
};

/** Unique environment names referenced by `${env:NAME}` in the given values, in first-seen order. */
export function envReferences(values: readonly string[]): string[] {
  const names = new Set<string>();
  for (const value of values) {
    for (const match of value.matchAll(new RegExp(Registry.ENV_REFERENCE))) {
      const name = match[1];
      if (name) names.add(name);
    }
  }
  return [...names];
}

export const headerEnvReferences = (
  headers: Record<string, string>,
): string[] => envReferences(Object.values(headers));

export const disallowedEnvReferences = (
  headers: Record<string, string>,
  allowEnv: readonly string[],
): string[] => {
  const allowed = new Set(allowEnv);
  return headerEnvReferences(headers).filter((name) => !allowed.has(name));
};

export const hasEnvReference = (value: string): boolean =>
  envReferences([value]).length > 0;

const normalizeTags = (tags: readonly string[]): string[] =>
  tags.map((tag) => tag.trim()).filter((tag) => tag.length > 0);

export const isLegacyStdio = (item: Registry.Item | undefined): boolean =>
  item?.kind === "mcp" && item.spec.transport.type === "stdio";

/** Converts a stored item into the editable draft, keeping rules and header order. */
export function toDraft(item: Registry.Item): RegistryDraft {
  const common: CommonFields = {
    name: item.name,
    description: item.description,
    category: item.category,
  };
  switch (item.kind) {
    case "policy":
      return {
        ...common,
        kind: "policy",
        rules: toRows(item.spec.rules),
        noRemember: [...item.spec.noRemember],
      };
    case "skill":
      return { ...common, kind: "skill", body: item.spec.body };
    case "prompt":
      return { ...common, kind: "prompt", body: item.spec.body };
    case "mcp": {
      const transport = item.spec.transport;
      return {
        ...common,
        kind: "mcp",
        prefix: item.spec.prefix,
        url: transport.type === "http" ? transport.url : "",
        headers:
          transport.type === "http" ? toHeaderRows(transport.headers) : [],
      };
    }
    case "guardrail": {
      const spec = item.spec;
      const action =
        spec.type === "pattern" ||
        spec.type === "pii" ||
        spec.type === "secrets"
          ? spec.action
          : "block";
      return {
        ...common,
        kind: "guardrail",
        guardrailType: spec.type,
        action,
        regex: spec.type === "pattern" ? [...spec.regex] : [],
        words: spec.type === "pattern" ? [...spec.words] : [],
        caseSensitive: spec.type === "pattern" ? spec.caseSensitive : false,
        piiTypes:
          spec.type === "pii"
            ? [...spec.types]
            : [...Guardrail.PiiType.options],
        formats:
          spec.type === "secrets"
            ? [...spec.formats]
            : [...Guardrail.SecretFormat.options],
        schema:
          spec.type === "schema"
            ? JSON.stringify(spec.schema, null, 2)
            : '{\n  "type": "object"\n}',
        classifierProvider: spec.type === "classifier" ? spec.provider : "",
        classifierModel: spec.type === "classifier" ? (spec.model ?? "") : "",
        rubric: spec.type === "classifier" ? spec.rubric : "",
        httpUrl: spec.type === "http" ? spec.url : "",
        credentialSecret:
          spec.type === "http" ? (spec.credential?.secret ?? "") : "",
        credentialHeader:
          spec.type === "http"
            ? (spec.credential?.header ?? "Authorization")
            : "Authorization",
        credentialPrefix:
          spec.type === "http"
            ? (spec.credential?.prefix ?? "Bearer ")
            : "Bearer ",
        requestTemplate:
          spec.type === "http"
            ? JSON.stringify(spec.request.template, null, 2)
            : '{\n  "content": ""\n}',
        requestPointer:
          spec.type === "http" ? spec.request.pointer : "/content",
        verdictPointer: spec.type === "http" ? spec.verdict.pointer : "",
        verdictBlock:
          spec.type === "http" ? JSON.stringify(spec.verdict.block) : "[true]",
        verdictReasonPointer:
          spec.type === "http" ? (spec.verdict.reasonPointer ?? "") : "",
        stages: spec.type === "schema" ? ["output"] : [...spec.stages],
        onError: spec.onError,
        reason: spec.reason ?? "",
      };
    }
  }
}

export function patchCommonFields(
  draft: RegistryDraft,
  patch: Partial<CommonFields>,
): RegistryDraft {
  switch (draft.kind) {
    case "policy":
      return { ...draft, ...patch };
    case "skill":
      return { ...draft, ...patch };
    case "prompt":
      return { ...draft, ...patch };
    case "mcp":
      return { ...draft, ...patch };
    case "guardrail":
      return { ...draft, ...patch };
  }
}

/** The API body, or what is wrong with the form. */
export function toInput(
  draft: RegistryDraft,
  messages: ItemFormMessages = DEFAULT_ITEM_FORM_MESSAGES,
  changelog = "",
): { input: Registry.Input } | { issues: Issues } {
  const common = {
    name: draft.name.trim(),
    description: draft.description,
    category: draft.category.trim() || Registry.DEFAULT_CATEGORY,
  };
  const note = draft.kind === "mcp" ? "" : changelog.trim();
  const versionNote = note ? { changelog: note } : {};

  if (draft.kind === "guardrail") {
    const commonSpec = {
      stages: draft.stages,
      onError: draft.onError,
      ...(draft.reason.trim() ? { reason: draft.reason.trim() } : {}),
    };
    if (draft.guardrailType === "schema") {
      let schema: unknown;
      try {
        schema = JSON.parse(draft.schema);
      } catch {
        return { issues: { "spec.schema": messages.guardrail.schema } };
      }
      if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
        return { issues: { "spec.schema": messages.guardrail.schema } };
      }
      return finish(
        Registry.Input.safeParse({
          kind: "guardrail",
          ...common,
          ...versionNote,
          spec: {
            type: "schema",
            schema,
            onError: draft.onError,
            ...(draft.reason.trim() ? { reason: draft.reason.trim() } : {}),
          },
        }),
        {},
      );
    }
    if (draft.guardrailType === "classifier") {
      return finish(
        Registry.Input.safeParse({
          kind: "guardrail",
          ...common,
          ...versionNote,
          spec: {
            type: "classifier",
            provider: draft.classifierProvider.trim(),
            ...(draft.classifierModel.trim()
              ? { model: draft.classifierModel.trim() }
              : {}),
            rubric: draft.rubric,
            ...commonSpec,
          },
        }),
        {},
      );
    }
    if (draft.guardrailType === "http") {
      let template: unknown;
      try {
        template = JSON.parse(draft.requestTemplate);
      } catch {
        return {
          issues: { "spec.request.template": messages.guardrail.template },
        };
      }
      if (
        !template ||
        typeof template !== "object" ||
        Array.isArray(template)
      ) {
        return {
          issues: { "spec.request.template": messages.guardrail.template },
        };
      }
      let block: unknown;
      try {
        block = JSON.parse(draft.verdictBlock);
      } catch {
        return {
          issues: { "spec.verdict.block": messages.guardrail.blockValues },
        };
      }
      if (!Array.isArray(block)) {
        return {
          issues: { "spec.verdict.block": messages.guardrail.blockValues },
        };
      }
      const secret = draft.credentialSecret.trim();
      return finish(
        Registry.Input.safeParse({
          kind: "guardrail",
          ...common,
          ...versionNote,
          spec: {
            type: "http",
            url: draft.httpUrl.trim(),
            ...(secret
              ? {
                  credential: {
                    secret,
                    header: draft.credentialHeader.trim() || "Authorization",
                    prefix: draft.credentialPrefix,
                  },
                }
              : {}),
            request: {
              template,
              pointer: draft.requestPointer.trim() || "/content",
            },
            verdict: {
              pointer: draft.verdictPointer.trim(),
              block,
              ...(draft.verdictReasonPointer.trim()
                ? { reasonPointer: draft.verdictReasonPointer.trim() }
                : {}),
            },
            ...commonSpec,
          },
        }),
        {},
      );
    }
    const action =
      draft.guardrailType === "pii"
        ? draft.action
        : draft.action === "mask"
          ? "redact"
          : draft.action;
    const spec =
      draft.guardrailType === "pattern"
        ? {
            type: "pattern",
            action,
            regex: draft.regex,
            words: draft.words,
            caseSensitive: draft.caseSensitive,
            ...commonSpec,
          }
        : draft.guardrailType === "pii"
          ? {
              type: "pii",
              action,
              types: draft.piiTypes,
              ...commonSpec,
            }
          : {
              type: "secrets",
              action,
              formats: draft.formats,
              ...commonSpec,
            };
    return finish(
      Registry.Input.safeParse({
        kind: "guardrail",
        ...common,
        ...versionNote,
        spec,
      }),
      {},
    );
  }

  if (draft.kind === "policy") {
    const ruleset = toRuleset(draft.rules);
    const local: Issues =
      "error" in ruleset ? { "spec.rules": messages.rules[ruleset.error] } : {};
    const parsed = Registry.Input.safeParse({
      kind: "policy",
      ...common,
      ...versionNote,
      spec: {
        rules: "rules" in ruleset ? ruleset.rules : {},
        noRemember: normalizeTags(draft.noRemember),
      },
    });
    return finish(parsed, local);
  }

  if (draft.kind === "skill") {
    return finish(
      Registry.Input.safeParse({
        kind: "skill",
        ...common,
        ...versionNote,
        spec: { body: draft.body },
      }),
      {},
    );
  }

  if (draft.kind === "prompt") {
    return finish(
      Registry.Input.safeParse({
        kind: "prompt",
        ...common,
        ...versionNote,
        spec: { body: draft.body },
      }),
      {},
    );
  }

  const headers = headersFromRows(draft.headers);
  const local: Issues =
    "error" in headers
      ? { "spec.transport.headers": messages.header[headers.error] }
      : {};
  return finish(
    Registry.Input.safeParse({
      kind: "mcp",
      ...common,
      spec: {
        prefix: draft.prefix.trim(),
        transport: {
          type: "http",
          url: draft.url.trim(),
          headers: "headers" in headers ? headers.headers : {},
        },
      },
    }),
    local,
  );
}

function finish(
  parsed: ReturnType<typeof Registry.Input.safeParse>,
  local: Issues,
): { input: Registry.Input } | { issues: Issues } {
  if (parsed.success && Object.keys(local).length === 0) {
    return { input: parsed.data };
  }
  return {
    issues: {
      ...(parsed.success ? {} : toIssues(parsed.error.issues)),
      ...local,
    },
  };
}

export function skillFileExtension(name: string): string {
  const index = name.lastIndexOf(".");
  return index >= 0 ? name.slice(index + 1).toLowerCase() : "";
}

export const isAcceptedSkillFileName = (name: string): boolean =>
  (SKILL_FILE_EXTENSIONS as readonly string[]).includes(
    skillFileExtension(name),
  );

export function checkSkillFile(
  name: string,
  size: number,
  existingNames: readonly string[] = [],
): SkillFileIssue | undefined {
  if (size <= 0) return "empty";
  if (size > MAX_SKILL_FILE_BYTES) return "tooLarge";
  if (!isAcceptedSkillFileName(name)) return "unsupported";
  if (
    existingNames.some(
      (existing) => existing.toLowerCase() === name.toLowerCase(),
    )
  ) {
    return "duplicate";
  }
  return undefined;
}

export type SkillFileUploadPort = {
  upload(itemID: string, file: Blob, name: string): Promise<Registry.SkillFile>;
};

export type SkillFileTextPort = {
  fileText(itemID: string, fileID: string): Promise<Registry.FileText>;
};

export type SkillFileDownloadPort = {
  download(itemID: string, fileID: string): Promise<Blob>;
};

export async function uploadSkillFile(
  port: SkillFileUploadPort,
  itemID: string,
  file: { name: string; size: number; blob: Blob },
  existingNames: readonly string[] = [],
): Promise<{ file: Registry.SkillFile } | { issue: SkillFileIssue }> {
  const issue = checkSkillFile(file.name, file.size, existingNames);
  if (issue) return { issue };
  const saved = await port.upload(itemID, file.blob, file.name);
  return { file: saved };
}

export async function viewSkillFileText(
  port: SkillFileTextPort,
  itemID: string,
  fileID: string,
): Promise<string> {
  const result = await port.fileText(itemID, fileID);
  return result.text;
}

export type DownloadEnvironment = {
  createObjectURL: (blob: Blob) => string;
  revokeObjectURL: (url: string) => void;
  document: Document;
};

/** Saves a downloaded blob through a temporary object URL and revokes it after the click. */
export function saveDownload(
  blob: Blob,
  name: string,
  env?: Partial<DownloadEnvironment>,
): void {
  const createObjectURL =
    env?.createObjectURL ?? ((value: Blob) => URL.createObjectURL(value));
  const revokeObjectURL =
    env?.revokeObjectURL ?? ((url: string) => URL.revokeObjectURL(url));
  const doc = env?.document ?? document;
  const url = createObjectURL(blob);
  const anchor = doc.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.rel = "noopener";
  anchor.style.display = "none";
  doc.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    revokeObjectURL(url);
  }
}

export async function downloadSkillFile(
  port: SkillFileDownloadPort,
  itemID: string,
  file: Pick<Registry.SkillFile, "id" | "name">,
  save: (blob: Blob, name: string) => void = saveDownload,
): Promise<void> {
  const blob = await port.download(itemID, file.id);
  save(blob, file.name);
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const round = (value: number) =>
    Number.isInteger(value) ? String(value) : value.toFixed(1);
  if (bytes < 1024 * 1024) return `${round(bytes / 1024)} KB`;
  return `${round(bytes / (1024 * 1024))} MB`;
}
