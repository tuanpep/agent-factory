import { AgentSpec } from "@xone/contracts/agent-spec";
import { Inputs } from "@xone/contracts/inputs";
import type { Provider } from "@xone/contracts/provider";
import { Registry } from "@xone/contracts/registry";
import { z } from "zod";

import {
  type Issues,
  toIssues,
  type PathLabelOptions,
} from "@/app/_lib/issues";
import {
  ruleLabel,
  toRows,
  toRuleset,
  type RuleError,
  type RuleRow,
} from "@/app/_lib/rules";

import {
  completionInput,
  completionIssues,
  DEFAULT_COMPLETION_MESSAGES,
  toCompletionDraft,
  type CompletionDraft,
  type CompletionMessages,
  type CompletionPolicy,
} from "./completion-form";
import { partID } from "./part-refs";

export type AuthModeDraft = "shared" | "per-user" | "per-user-shared" | "agent";

export const authModeToDraft = (
  mode: AgentSpec.AuthMode | undefined,
): AuthModeDraft => {
  if (mode === "per-user") return "per-user";
  if (mode === "agent") return "agent";
  if (typeof mode === "object") return "per-user-shared";
  return "shared";
};

export const authModeFromDraft = (value: string): AgentSpec.AuthMode =>
  value === "per-user"
    ? "per-user"
    : value === "agent"
      ? "agent"
      : value === "per-user-shared"
        ? { mode: "per-user", allowShared: true }
        : "shared";

/** A legacy MCP server ref or a published toolbox version the agent takes. No tools listed means all of them. */
export type ToolDraft = {
  source: "mcp" | "toolbox";
  ref: string;
  /** Set for a toolbox ref: the stored build number, exact semver, version range or channel. */
  version?: AgentSpec.ToolboxRef["version"];
  /** Set for a toolbox ref: activate tools through `tool_search` instead of loading every definition. */
  discover?: boolean;
  /** Set for a toolbox ref: per auth scheme, how runs resolve the connection. */
  auth?: Record<string, AuthModeDraft>;
  tools: string[];
};

export type FallbackDraft = Partial<AgentSpec.FallbackModel>;

export type InputFieldDraft = {
  name: string;
  type: "string" | "date" | "number" | "integer" | "boolean" | "enum";
  required: boolean;
  description: string;
  /** Comma-separated options for an enum field. */
  enumValues: string;
  /** Stored property key this row edits, so renames and edits patch the original property. */
  sourceName?: string;
};

export type InputFilesDraft = {
  /** Comma-separated media types or extensions. */
  accept: string;
  min: number | string;
  max: number | string;
  description: string;
};

export type OutputFileDraft = {
  name: string;
  mediaType: string;
  required: boolean;
  /** Stored declaration this row edits, so an untouched row keeps exactly what was saved. */
  source?: AgentSpec.OutputFile;
};

export type AgentDraft = Omit<
  AgentSpec.Input,
  | "tools"
  | "permission"
  | "limits"
  | "fallbacks"
  | "io"
  | "thinkingBudget"
  | "maxOutputTokens"
  | "completion"
> & {
  completion?: CompletionDraft;
  /** The stored rules. Unedited ones are sent back exactly as they were. */
  completionBase?: CompletionPolicy;
  thinkingBudget: number | string;
  maxOutputTokens: number | string;
  tools: ToolDraft[];
  rules: RuleRow[];
  maxSteps: number | string;
  maxDelegations: number | string;
  maxTokens: number | string;
  maxCost: number | string;
  /** Incomplete rows stay editable; `toInput` lets the schema report what is missing. */
  fallbacks: FallbackDraft[];
  inputFields: InputFieldDraft[];
  inputFiles: InputFilesDraft;
  /** Stored input schema; edited rows patch it so unsupported fields and constraints survive. */
  inputSchemaBase?: Record<string, unknown>;
  filenameTemplate: string;
  resultFields: InputFieldDraft[];
  /** Stored result schema; edited rows patch it like `inputSchemaBase`. */
  resultSchemaBase?: Record<string, unknown>;
  outputFiles: OutputFileDraft[];
  /** Stored declarations. A section the user did not edit is sent back exactly as it was. */
  ioBase?: AgentSpec.IO;
};

export type RuleMessages = Record<RuleError, string>;

export const DEFAULT_RULE_MESSAGES: RuleMessages = {
  tool: "Every rule needs a tool.",
  duplicate: "Two rules cover the same tool and pattern.",
};

export type OutputMessages = {
  fieldName: string;
  duplicateField: string;
  preservedField: string;
  options: string;
  schemaRoot: string;
  /** Followed by the validator's reason. */
  schema: string;
  fileName: string;
  duplicateFile: string;
};

export const DEFAULT_OUTPUT_MESSAGES: OutputMessages = {
  fieldName: "Name the result field.",
  duplicateField: "Use each result field name once.",
  preservedField: "This name is used by a preserved result field.",
  options: "Add at least one option.",
  schemaRoot:
    "The result schema must describe an object. Remove it to continue.",
  schema: "The result schema cannot be used. Fix or remove it.",
  fileName: "Name the file.",
  duplicateFile: "Another expected file already uses this name.",
};

const emptyInputFiles = (): InputFilesDraft => ({
  accept: "",
  min: "",
  max: "",
  description: "",
});

export const emptyDraft = (): AgentDraft => ({
  name: "",
  description: "",
  category: Registry.DEFAULT_CATEGORY,
  mode: "primary",
  provider: undefined,
  model: undefined,
  effort: undefined,
  thinkingBudget: "",
  maxOutputTokens: "",
  fallbacks: [],
  scoring: { scorers: [] },
  prompts: [],
  prompt: "",
  tools: [],
  skills: [],
  subagents: [],
  policies: [],
  guardrails: [],
  memory: { scope: "user_agent", shared: { access: "none" } },
  rules: [],
  maxSteps: "",
  maxDelegations: "",
  maxTokens: "",
  maxCost: "",
  inputFields: [],
  inputFiles: emptyInputFiles(),
  filenameTemplate: "",
  resultFields: [],
  outputFiles: [],
});

const editableFieldType = (
  field: Inputs.FormField,
): InputFieldDraft["type"] | undefined =>
  field.kind === "string"
    ? field.format === "date"
      ? "date"
      : "string"
    : field.kind === "enum"
      ? "enum"
      : field.kind === "number" ||
          field.kind === "integer" ||
          field.kind === "boolean"
        ? field.kind
        : undefined;

function inputFieldsFromSchema(
  schema: Record<string, unknown> | undefined,
): InputFieldDraft[] {
  return Inputs.formFields(schema).flatMap((field): InputFieldDraft[] => {
    const type = editableFieldType(field);
    if (!type) return [];
    return [
      {
        name: field.name,
        type,
        required: field.required,
        description: field.description ?? "",
        enumValues:
          type === "enum"
            ? (field.options ?? [])
                .map((option) => String(option.raw))
                .join(", ")
            : "",
        sourceName: field.name,
      },
    ];
  });
}

function inputFilesFrom(
  files: AgentSpec.InputFiles | undefined,
): InputFilesDraft {
  if (!files) return emptyInputFiles();
  return {
    accept: files.accept.join(", "),
    min: files.min ?? "",
    max: files.max ?? "",
    description: files.description ?? "",
  };
}

const toToolDraft = (tool: AgentSpec.ToolRef): ToolDraft =>
  "toolbox" in tool
    ? {
        source: "toolbox",
        ref: tool.toolbox,
        version: tool.version,
        ...(tool.discover ? { discover: true } : {}),
        ...(tool.auth
          ? {
              auth: Object.fromEntries(
                Object.entries(tool.auth).map(([id, mode]) => [
                  id,
                  authModeToDraft(mode),
                ]),
              ),
            }
          : {}),
        tools: tool.tools ?? [],
      }
    : {
        source: "mcp",
        ref: tool.mcp,
        tools: tool.tools ?? [],
      };

const outputFileRows = (
  files: AgentSpec.OutputFile[] | undefined,
): OutputFileDraft[] =>
  (files ?? []).map((file) => ({
    name: file.name,
    mediaType: file.mediaType ?? "",
    required: file.required ?? false,
    source: file,
  }));

/** A provider as the list returns it: with what each of its models supports. */
export type ModelProvider = Provider.Info &
  Partial<Pick<Provider.Detail, "resolved">>;

/** What the model an agent would run on supports. Undefined without a provider or a record. */
export function modelSupport(
  providers: readonly ModelProvider[],
  provider: string | undefined,
  model: string | undefined,
): Provider.Capabilities | undefined {
  const found = providers.find((item) => item.id === provider);
  return found?.resolved?.[model ?? found.models[0] ?? ""];
}

/** The model settings left after a change of model: those the new one does not take are dropped. */
export function supportedSettings(
  draft: Pick<AgentDraft, "effort" | "thinkingBudget">,
  support: Provider.Capabilities | undefined,
): Pick<AgentDraft, "effort" | "thinkingBudget"> {
  return {
    effort:
      draft.effort && support?.efforts.includes(draft.effort)
        ? draft.effort
        : undefined,
    thinkingBudget: support?.thinking === "budget" ? draft.thinkingBudget : "",
  };
}

/** Converts a stored agent into the editable draft, keeping reference and rule order. */
export function toDraft(spec: AgentSpec.Info): AgentDraft {
  const { id: _, tools, permission, limits, io, completion, ...rest } = spec;
  const inputSchemaBase = io?.input?.schema;
  const resultSchemaBase = io?.output?.schema;
  return {
    ...rest,
    ...(completion
      ? {
          completion: toCompletionDraft(completion),
          completionBase: completion,
        }
      : {}),
    fallbacks: spec.fallbacks.map((fallback) => ({ ...fallback })),
    filenameTemplate: io?.output?.filenameTemplate ?? "",
    ...(io === undefined ? {} : { ioBase: io }),
    ...(resultSchemaBase === undefined ? {} : { resultSchemaBase }),
    resultFields: inputFieldsFromSchema(resultSchemaBase),
    outputFiles: outputFileRows(io?.output?.files),
    ...(inputSchemaBase === undefined ? {} : { inputSchemaBase }),
    inputFields: inputFieldsFromSchema(inputSchemaBase),
    inputFiles: inputFilesFrom(io?.input?.files),
    tools: tools.map(toToolDraft),
    rules: toRows(permission),
    thinkingBudget: spec.thinkingBudget ?? "",
    maxOutputTokens: spec.maxOutputTokens ?? "",
    maxSteps: limits.maxSteps ?? "",
    maxDelegations: limits.maxDelegations ?? "",
    maxTokens: limits.budget?.maxTokens ?? "",
    maxCost: limits.budget?.maxCost ?? "",
  };
}

const splitList = (value: string) =>
  value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const isEditableField = (field: Inputs.FormField) =>
  editableFieldType(field) !== undefined;

const baseEditableFields = (
  schema: Record<string, unknown> | undefined,
): Inputs.FormField[] => Inputs.formFields(schema).filter(isEditableField);

/** Properties the row editor cannot represent, kept verbatim from the stored schema. */
export function preservedInputProperties(
  schema: Record<string, unknown> | undefined,
): [string, unknown][] {
  if (!isRecord(schema) || schema.type !== "object") return [];
  const editable = new Set(
    baseEditableFields(schema).map((field) => field.name),
  );
  const properties = schema.properties;
  if (!isRecord(properties)) return [];
  return Object.entries(properties).flatMap(([name, property]) =>
    editable.has(name) ? [] : [[name, property]],
  );
}

type RowShape = Pick<
  InputFieldDraft,
  "name" | "type" | "required" | "description" | "enumValues"
>;

const sameShape = (a: RowShape, b: RowShape) =>
  a.name === b.name &&
  a.type === b.type &&
  a.required === b.required &&
  a.description === b.description &&
  a.enumValues === b.enumValues;

function freshProperty(row: InputFieldDraft): Record<string, unknown> {
  const property: Record<string, unknown> = {};
  if (row.description.trim()) property.description = row.description.trim();
  if (row.type === "date") {
    property.type = "string";
    property.format = "date";
  } else if (row.type === "enum") {
    property.type = "string";
    property.enum = splitList(row.enumValues);
  } else {
    property.type = row.type;
  }
  return property;
}

function enumFromRow(
  original: Record<string, unknown>,
  values: string[],
): { type: string; values: unknown[] } {
  const raw = Array.isArray(original.enum) ? original.enum : [];
  const declared = Array.isArray(original.type)
    ? original.type.find(
        (value): value is string =>
          typeof value === "string" && value !== "null",
      )
    : original.type;
  const numeric =
    declared === "number" ||
    declared === "integer" ||
    (declared === undefined &&
      raw.length > 0 &&
      raw.every((value) => typeof value === "number"));
  if (numeric) {
    const parsed = values.map(Number);
    if (parsed.every((value) => Number.isFinite(value))) {
      const integer =
        declared === "integer" ||
        (declared === undefined &&
          raw.every((value) => Number.isInteger(value))) ||
        false;
      if (!integer || parsed.every((value) => Number.isInteger(value)))
        return {
          type: integer ? "integer" : "number",
          values: parsed,
        };
    }
  }
  const boolean =
    declared === "boolean" ||
    (declared === undefined &&
      raw.length > 0 &&
      raw.every((value) => typeof value === "boolean"));
  if (boolean && values.every((value) => value === "true" || value === "false"))
    return {
      type: "boolean",
      values: values.map((value) => value === "true"),
    };
  return { type: "string", values };
}

function propertyFromRow(
  row: InputFieldDraft,
  original:
    { field: InputFieldDraft; property: Record<string, unknown> } | undefined,
): Record<string, unknown> {
  if (!original) return freshProperty(row);
  if (
    sameShape(row, original.field) &&
    row.sourceName === original.field.sourceName &&
    row.name === original.field.name
  )
    return clone(original.property);

  const property = clone(original.property);
  const typeChanged = row.type !== original.field.type;
  const enumValuesChanged =
    row.type === "enum" &&
    (typeChanged || row.enumValues !== original.field.enumValues);
  if (row.type === "enum") {
    if (enumValuesChanged) {
      const next = enumFromRow(original.property, splitList(row.enumValues));
      if (typeChanged) {
        property.type = next.type;
        delete property.format;
      }
      property.enum = next.values;
    }
  } else if (typeChanged) {
    delete property.enum;
    delete property.format;
    if (row.type === "date") {
      property.type = "string";
      property.format = "date";
    } else {
      property.type = row.type;
    }
  }
  const description = row.description.trim();
  if (description) property.description = description;
  else delete property.description;
  return property;
}

/** Builds the JSON Schema for the input fields, preserving untouched stored schema parts. */
export function inputSchema(
  draft: Pick<AgentDraft, "inputFields" | "inputSchemaBase">,
): Record<string, unknown> | undefined {
  const base = draft.inputSchemaBase;
  const rows = draft.inputFields.filter((field) => field.name.trim());
  const editableBase = new Map(
    inputFieldsFromSchema(base).map((field) => [field.name, field]),
  );
  const baseProperties = isRecord(base?.properties) ? base.properties : {};
  const preserved = preservedInputProperties(base);
  const preservedNames = new Set(preserved.map(([name]) => name));
  const originalFieldFor = (field: InputFieldDraft) =>
    field.sourceName === undefined
      ? undefined
      : editableBase.get(field.sourceName);
  const originalPropertyFor = (field: InputFieldDraft) => {
    const property =
      field.sourceName === undefined
        ? undefined
        : baseProperties[field.sourceName];
    return isRecord(property) ? property : undefined;
  };

  const properties: Record<string, unknown> = {};
  const emittedRows = new Set<InputFieldDraft>();
  for (const name of Object.keys(baseProperties)) {
    if (preservedNames.has(name)) {
      properties[name] = clone(baseProperties[name]);
      continue;
    }
    const row = rows.find((field) => field.sourceName === name);
    if (!row) continue;
    const originalField = originalFieldFor(row);
    const originalProperty = originalPropertyFor(row);
    properties[row.name.trim()] = propertyFromRow(
      row,
      originalField && originalProperty
        ? { field: originalField, property: originalProperty }
        : undefined,
    );
    emittedRows.add(row);
  }
  for (const row of rows) {
    if (emittedRows.has(row)) continue;
    const originalField = originalFieldFor(row);
    const originalProperty = originalPropertyFor(row);
    properties[row.name.trim()] = propertyFromRow(
      row,
      originalField && originalProperty
        ? { field: originalField, property: originalProperty }
        : undefined,
    );
  }

  const presentNames = new Set(Object.keys(properties));
  const requiredNames = new Set(
    rows.filter((field) => field.required).map((field) => field.name.trim()),
  );
  const baseRequired = Array.isArray(base?.required)
    ? base.required.filter(
        (value): value is string => typeof value === "string",
      )
    : [];
  const required: string[] = [];
  for (const name of baseRequired) {
    if (!presentNames.has(name)) continue;
    if (preservedNames.has(name) || requiredNames.has(name)) {
      if (!required.includes(name)) required.push(name);
    }
  }
  for (const row of rows) {
    const name = row.name.trim();
    if (row.required && presentNames.has(name) && !required.includes(name))
      required.push(name);
  }

  const standardTopLevel = new Set([
    "type",
    "properties",
    "required",
    "additionalProperties",
  ]);
  if (base !== undefined && base.type !== "object" && rows.length === 0)
    return clone(base);
  if (
    rows.length === 0 &&
    preserved.length === 0 &&
    (base === undefined ||
      Object.keys(base).every((key) => standardTopLevel.has(key)))
  )
    return undefined;

  if (base === undefined)
    return {
      type: "object",
      properties,
      ...(required.length ? { required } : {}),
      additionalProperties: false,
    };

  const schema = clone(base);
  delete schema.properties;
  delete schema.required;
  schema.type = "object";
  if (Object.keys(properties).length > 0) schema.properties = properties;
  if (required.length > 0) schema.required = required;
  return schema;
}

const sameJson = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/** The form can only add or change result fields under an object root. */
export const resultSchemaEditable = (
  base: Record<string, unknown> | undefined,
) => base === undefined || base.type === "object";

/** The result schema the form describes; the stored one, verbatim, while its rows are untouched. */
export function resultSchema(
  draft: Pick<AgentDraft, "resultFields" | "resultSchemaBase" | "ioBase">,
): Record<string, unknown> | undefined {
  const base = draft.resultSchemaBase;
  const untouched =
    sameJson(base, draft.ioBase?.output?.schema) &&
    sameJson(draft.resultFields, inputFieldsFromSchema(base));
  if (untouched || !resultSchemaEditable(base)) return base;
  const schema = inputSchema({
    inputFields: draft.resultFields,
    inputSchemaBase: base,
  });
  // Required names without a property have no row, so carry them over.
  const declared = isRecord(base?.properties) ? base.properties : {};
  const orphans = Array.isArray(base?.required)
    ? base.required.filter(
        (name): name is string =>
          typeof name === "string" && !Object.hasOwn(declared, name),
      )
    : [];
  if (!schema || orphans.length === 0) return schema;
  const required = Array.isArray(schema.required) ? schema.required : [];
  return { ...schema, required: [...new Set([...required, ...orphans])] };
}

/** The same rule the engine applies to a result contract: an object root that compiles. */
function resultSchemaIssue(
  schema: Record<string, unknown>,
  messages: OutputMessages,
): string | undefined {
  if (schema.type !== "object") return messages.schemaRoot;
  try {
    z.fromJSONSchema(schema as Parameters<typeof z.fromJSONSchema>[0]);
    return undefined;
  } catch (cause) {
    return `${messages.schema} (${cause instanceof Error ? cause.message : String(cause)})`;
  }
}

function outputFile(row: OutputFileDraft): AgentSpec.OutputFile {
  const source = row.source;
  if (
    source &&
    row.name === source.name &&
    row.mediaType === (source.mediaType ?? "") &&
    row.required === (source.required ?? false)
  )
    return source;
  const mediaType = row.mediaType.trim();
  return {
    name: row.name.trim(),
    ...(mediaType ? { mediaType } : {}),
    ...(row.required || source?.required !== undefined
      ? { required: row.required }
      : {}),
  };
}

type OutputParts = Pick<
  AgentDraft,
  | "resultFields"
  | "resultSchemaBase"
  | "outputFiles"
  | "filenameTemplate"
  | "ioBase"
>;

/** The declared output: the stored one with only the edited parts replaced. */
function toOutput(draft: OutputParts): AgentSpec.Output | undefined {
  const base = draft.ioBase?.output;
  const output: AgentSpec.Output = { ...base };

  const schema = resultSchema(draft);
  if (schema === undefined) delete output.schema;
  else output.schema = schema;

  if (!sameJson(draft.outputFiles, outputFileRows(base?.files))) {
    if (draft.outputFiles.length === 0) delete output.files;
    else output.files = draft.outputFiles.map(outputFile);
  }

  const template = draft.filenameTemplate.trim();
  if (template) output.filenameTemplate = template;
  else delete output.filenameTemplate;

  return Object.keys(output).length > 0 || sameJson(output, base)
    ? output
    : undefined;
}

/** What keeps the declared output from being saved or tested, keyed by the server's field paths. */
export function outputIssues(
  draft: OutputParts,
  messages: OutputMessages = DEFAULT_OUTPUT_MESSAGES,
): Issues {
  const issues: Issues = {};
  const preserved = new Set(
    preservedInputProperties(draft.resultSchemaBase).map(([name]) => name),
  );
  const fieldNames = new Set<string>();
  draft.resultFields.forEach((field, index) => {
    const name = field.name.trim();
    const path = `io.output.schema.${index}`;
    if (!name) issues[`${path}.name`] = messages.fieldName;
    else if (preserved.has(name))
      issues[`${path}.name`] = messages.preservedField;
    else if (fieldNames.has(name))
      issues[`${path}.name`] = messages.duplicateField;
    fieldNames.add(name);
    if (field.type === "enum" && splitList(field.enumValues).length === 0)
      issues[`${path}.enumValues`] = messages.options;
  });

  const fileNames = new Set<string>();
  draft.outputFiles.forEach((file, index) => {
    const name = file.name.trim();
    const path = `io.output.files.${index}.name`;
    if (!name) issues[path] = messages.fileName;
    else if (fileNames.has(name)) issues[path] = messages.duplicateFile;
    fileNames.add(name);
  });

  const output = toOutput(draft);
  const parsed = AgentSpec.Output.optional().safeParse(output);
  const found = parsed.success ? {} : toIssues(parsed.error.issues);
  const schemaIssue =
    output?.schema === undefined
      ? undefined
      : resultSchemaIssue(output.schema, messages);
  return {
    ...Object.fromEntries(
      Object.entries(found).map(([path, message]) => [
        `io.output.${path}`,
        message,
      ]),
    ),
    ...(schemaIssue ? { "io.output.schema": schemaIssue } : {}),
    ...issues,
  };
}

const optionalNumber = (
  value: number | string | undefined,
): number | undefined =>
  value === "" || value === undefined ? undefined : Number(value);

/** The API body, or what is wrong with the form. */
export function toInput(
  draft: AgentDraft,
  ruleMessages: RuleMessages = DEFAULT_RULE_MESSAGES,
  changelog = "",
  outputMessages: OutputMessages = DEFAULT_OUTPUT_MESSAGES,
  completionMessages: CompletionMessages = DEFAULT_COMPLETION_MESSAGES,
): { input: AgentSpec.Input } | { issues: Issues } {
  const {
    tools,
    rules,
    maxSteps,
    maxDelegations,
    maxTokens,
    maxCost,
    category,
    provider,
    model,
    effort,
    thinkingBudget,
    maxOutputTokens,
    fallbacks,
    inputFields,
    inputFiles,
    inputSchemaBase,
    filenameTemplate,
    resultFields,
    resultSchemaBase,
    outputFiles,
    ioBase,
    completion,
    completionBase,
    ...rest
  } = draft;
  const ruleset = toRuleset(rules);
  const local: Issues =
    "error" in ruleset ? { permission: ruleMessages[ruleset.error] } : {};
  inputFields.forEach((field, index) => {
    if (!field.name.trim())
      local[`inputFields.${index}.name`] = "Name the input field.";
    if (field.type === "enum" && splitList(field.enumValues).length === 0)
      local[`inputFields.${index}.enumValues`] = "Add at least one option.";
  });
  const seenFieldNames = new Set<string>();
  const preservedNames = new Set(
    preservedInputProperties(inputSchemaBase).map(([name]) => name),
  );
  inputFields.forEach((field, index) => {
    const name = field.name.trim();
    if (!name) return;
    if (seenFieldNames.has(name))
      local["inputFields.duplicate"] =
        `Use each input field name once (${name}).`;
    if (preservedNames.has(name))
      local[`inputFields.${index}.name`] =
        "This name is used by a preserved input field.";
    seenFieldNames.add(name);
  });

  const maxStepsValue = optionalNumber(maxSteps);
  const maxDelegationsValue = optionalNumber(maxDelegations);
  const maxTokensValue = optionalNumber(maxTokens);
  const maxCostValue = optionalNumber(maxCost);
  const thinkingBudgetValue = optionalNumber(thinkingBudget);
  const maxOutputTokensValue = optionalNumber(maxOutputTokens);
  const budget = {
    ...(maxTokensValue === undefined ? {} : { maxTokens: maxTokensValue }),
    ...(maxCostValue === undefined ? {} : { maxCost: maxCostValue }),
  };

  const schema = inputSchema({ inputFields, inputSchemaBase });
  const accept = splitList(inputFiles.accept);
  const minFiles = optionalNumber(inputFiles.min);
  const maxFiles = optionalNumber(inputFiles.max);
  if (
    accept.length === 0 &&
    (minFiles !== undefined ||
      maxFiles !== undefined ||
      inputFiles.description.trim())
  )
    local["inputFiles.accept"] = "Add at least one accepted file type.";
  const files =
    accept.length > 0
      ? {
          accept,
          ...(minFiles === undefined ? {} : { min: minFiles }),
          ...(maxFiles === undefined ? {} : { max: maxFiles }),
          ...(inputFiles.description.trim()
            ? { description: inputFiles.description.trim() }
            : {}),
        }
      : undefined;
  const storedInput = ioBase?.input;
  const inputUntouched =
    sameJson(inputSchemaBase, storedInput?.schema) &&
    sameJson(inputFields, inputFieldsFromSchema(storedInput?.schema)) &&
    sameJson(inputFiles, inputFilesFrom(storedInput?.files));
  const input = inputUntouched
    ? storedInput
    : schema === undefined && files === undefined
      ? undefined
      : {
          ...(schema === undefined ? {} : { schema }),
          ...(files === undefined ? {} : { files }),
        };
  const outputParts = {
    resultFields,
    resultSchemaBase,
    outputFiles,
    filenameTemplate,
    ioBase,
  };
  Object.assign(local, outputIssues(outputParts, outputMessages));
  const output = toOutput(outputParts);
  const io =
    input === undefined && output === undefined
      ? // A stored empty `io` stays as it was.
        sameJson(ioBase, {})
        ? ioBase
        : undefined
      : {
          ...(input === undefined ? {} : { input }),
          ...(output === undefined ? {} : { output }),
        };

  Object.assign(local, completionIssues(completion, completionMessages));
  const policy = completionInput(completion, completionBase);
  const parsed = AgentSpec.Input.safeParse({
    ...rest,
    ...(policy === undefined ? {} : { completion: policy }),
    ...(provider ? { provider } : {}),
    ...(effort ? { effort } : {}),
    ...(thinkingBudgetValue === undefined
      ? {}
      : { thinkingBudget: thinkingBudgetValue }),
    ...(maxOutputTokensValue === undefined
      ? {}
      : { maxOutputTokens: maxOutputTokensValue }),
    ...(model ? { model } : {}),
    fallbacks: fallbacks.map((fallback) => ({
      provider: fallback.provider,
      model: fallback.model,
    })),
    ...(changelog.trim() ? { changelog: changelog.trim() } : {}),
    ...(io === undefined ? {} : { io }),
    category: category || Registry.DEFAULT_CATEGORY,
    tools: tools.map((tool) => {
      const picked = tool.tools.length > 0 ? { tools: tool.tools } : {};
      if (tool.source === "toolbox") {
        const auth = Object.entries(tool.auth ?? {});
        return {
          toolbox: tool.ref,
          version: tool.version ?? 0,
          ...picked,
          ...(tool.discover ? { discover: true } : {}),
          ...(auth.length
            ? {
                auth: Object.fromEntries(
                  auth.map(([id, mode]) => [id, authModeFromDraft(mode)]),
                ),
              }
            : {}),
        };
      }
      return { mcp: tool.ref, ...picked };
    }),
    permission: "rules" in ruleset ? ruleset.rules : {},
    limits: {
      ...(maxStepsValue === undefined ? {} : { maxSteps: maxStepsValue }),
      ...(maxDelegationsValue === undefined
        ? {}
        : { maxDelegations: maxDelegationsValue }),
      ...(Object.keys(budget).length === 0 ? {} : { budget }),
    },
  });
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

/** Moves one ordered item, returning a new array (or an unchanged copy when out of range). */
export function moveItem<T>(
  items: readonly T[],
  from: number,
  to: number,
): T[] {
  if (to < 0 || to >= items.length || from === to) return [...items];
  const next = [...items];
  const [moved] = next.splice(from, 1);
  if (moved !== undefined) next.splice(to, 0, moved);
  return next;
}

export type SubagentMode = "label" | "version";
export type SubagentRef = AgentSpec.SubagentRef;

/** The referenced agent ID for a bare, label-following or pinned subagent ref. */
export const subagentAgentID = (ref: SubagentRef): string =>
  typeof ref === "string" ? ref : ref.agent;

/** Whether a subagent follows a label (bare IDs follow `production`) or pins an exact version. */
export const subagentMode = (ref: SubagentRef): SubagentMode =>
  typeof ref === "string" || !("version" in ref) ? "label" : "version";

/** The label a subagent follows; bare IDs follow `production`. */
export const subagentLabel = (ref: SubagentRef): string =>
  typeof ref === "string"
    ? "production"
    : "label" in ref
      ? ref.label
      : "production";

/** The exact version a subagent pins, if any. */
export const subagentVersion = (ref: SubagentRef): number | undefined =>
  typeof ref === "string" || !("version" in ref) ? undefined : ref.version;

/** Builds the stored ref for one subagent row; the bare ID keeps the common production case compact. */
export function subagentRef(
  agent: string,
  mode: SubagentMode,
  value: string | number,
): SubagentRef {
  if (mode === "version") {
    return {
      agent,
      version: typeof value === "number" ? value : Number(value),
    };
  }
  const label = typeof value === "string" ? value : String(value);
  return label === "production" ? agent : { agent, label };
}

export type NamedItem = { id: string; name: string };

export type AgentLabelSources = {
  prompts?: readonly NamedItem[];
  policies?: readonly NamedItem[];
  guardrails?: readonly NamedItem[];
  skills?: readonly NamedItem[];
  subagents?: readonly NamedItem[];
  toolboxes?: readonly NamedItem[];
};

const sourceName = (
  items: readonly NamedItem[] | undefined,
  id: string,
): string => items?.find((item) => item.id === id)?.name ?? id;

/** Human labels for indexed agent paths, used by the issue summary and compile errors. */
export function agentPathLabels(
  draft: AgentDraft,
  sources: AgentLabelSources = {},
): PathLabelOptions {
  const items: Record<string, string> = {};
  draft.tools.forEach((tool, index) => {
    items[`tools.${index}`] =
      tool.source === "toolbox"
        ? `${sourceName(sources.toolboxes, tool.ref)} v${tool.version ?? "?"}`
        : tool.ref;
  });
  draft.prompts.forEach((ref, index) => {
    items[`prompts.${index}`] = sourceName(sources.prompts, partID(ref));
  });
  draft.skills.forEach((ref, index) => {
    items[`skills.${index}`] = sourceName(sources.skills, partID(ref));
  });
  draft.subagents.forEach((ref, index) => {
    const id = subagentAgentID(ref);
    items[`subagents.${index}`] = sourceName(sources.subagents, id);
  });
  draft.policies.forEach((ref, index) => {
    items[`policies.${index}`] = sourceName(sources.policies, partID(ref));
  });
  draft.guardrails.forEach((id, index) => {
    items[`guardrails.${index}`] = sourceName(sources.guardrails, id);
  });
  draft.rules.forEach((row, index) => {
    items[`rules.${index}`] = ruleLabel(row, `Rule ${index + 1}`);
  });
  return { items };
}
