/** Field errors by their dotted path, such as `tools.0.options`. */
export type Issues = Record<string, string>;

export const toIssues = (
  found: { path: PropertyKey[]; message: string }[],
): Issues =>
  Object.fromEntries(
    found.map((issue) => [issue.path.map(String).join("."), issue.message]),
  );

/** The first message at `field` or anywhere below it. */
export const issueAt = (issues: Issues, field: string) =>
  Object.entries(issues).find(
    ([path]) => path === field || path.startsWith(`${field}.`),
  )?.[1];

/** Choices for a reference field. A selected ID with no item stays listed, so it can be removed. */
export function choices(
  items: { id: string; name: string }[],
  selected: string[],
) {
  return [
    ...items.map((item) => ({ value: item.id, label: item.name })),
    ...selected
      .filter((id) => !items.some((item) => item.id === id))
      .map((id) => ({ value: id, label: id })),
  ];
}

const FIELD_LABELS: Record<string, string> = {
  action: "Action",
  allowHosts: "Allowed hosts",
  apiKey: "API key",
  baseUrl: "Base URL",
  body: "Body",
  budget: "Token budget",
  category: "Category",
  credentials: "Credentials",
  currentPassword: "Current password",
  description: "Description",
  disabled: "Disabled",
  discover: "Discover tools",
  draftVersion: "Draft version",
  email: "Email",
  enabled: "Enabled",
  expectedDraftVersion: "Draft version",
  expectedPublishedVersion: "Published version",
  from: "From",
  fallbacks: "Fallback models",
  header: "Header",
  headers: "Headers",
  host: "Host",
  id: "ID",
  instructions: "Instructions",
  kind: "Kind",
  limit: "Limit",
  limits: "Limits",
  maxRedirects: "Max redirects",
  maxRequestBytes: "Max request bytes",
  maxResponseBytes: "Max response bytes",
  maxCost: "Max cost",
  maxSteps: "Max steps",
  maxTokens: "Max tokens",
  method: "Method",
  mcp: "MCP server",
  mode: "Mode",
  model: "Model",
  models: "Models",
  name: "Name",
  newPassword: "New password",
  noRemember: "Never remembered",
  note: "Note",
  operationDescription: "Operation description",
  operationName: "Operation name",
  operations: "Operations",
  parameters: "Parameters",
  password: "Password",
  path: "Path",
  pattern: "Pattern",
  permission: "Permissions",
  policies: "Policies",
  policyID: "Policy",
  prefix: "Prefix",
  prompt: "Agent prompt",
  prompts: "Prompt blocks",
  provider: "Provider",
  publishedVersion: "Published version",
  rateLimitPerMinute: "Rate limit per minute",
  response: "Response",
  retries: "Retries",
  risk: "Risk",
  role: "Role",
  rules: "Rules",
  runID: "Run",
  scheme: "Scheme",
  secret: "Secret name",
  select: "Selected response fields",
  skills: "Skills",
  sources: "Sources",
  spec: "Spec",
  subagents: "Subagents",
  timeoutMs: "Timeout",
  to: "To",
  toolbox: "Toolbox",
  toolboxID: "Toolbox",
  tools: "Tools",
  type: "Type",
  url: "URL",
  value: "Value",
  version: "Version",
  effort: "Reasoning effort",
  thinkingBudget: "Thinking budget",
  maxOutputTokens: "Output limit",
};

/** Known field segments that have a localized label in the message catalogs. */
export const FIELD_LABEL_KEYS = Object.keys(FIELD_LABELS);

export type PathLabelOptions = {
  /** Extra or overridden labels keyed by one path segment. */
  labels?: Record<string, string>;
  /** Labels for whole path prefixes, such as `{ "sources.0": "Orders API" }`. */
  items?: Record<string, string>;
};

function humanizeSegment(segment: string): string {
  return segment
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim()
    .split(/\s+/)
    .map((word, index) =>
      index === 0
        ? `${word.charAt(0).toUpperCase()}${word.slice(1).toLowerCase()}`
        : word.toLowerCase(),
    )
    .join(" ");
}

/** Human labels for each segment of a dotted path; numeric segments become 1-based `#N`. */
export function pathLabels(
  path: string,
  options: PathLabelOptions = {},
): string[] {
  const segments = path.split(".").filter(Boolean);
  return segments.map((segment, index) => {
    const prefix = segments.slice(0, index + 1).join(".");
    const item = options.items?.[prefix];
    if (item) return item;
    const labelled = options.labels?.[segment] ?? FIELD_LABELS[segment];
    if (labelled) return labelled;
    return /^\d+$/.test(segment)
      ? `#${Number(segment) + 1}`
      : humanizeSegment(segment);
  });
}

/** One readable label for a dotted path, such as `Operations → Get order → Path`. */
export function fieldLabel(
  path: string,
  options: PathLabelOptions = {},
): string {
  return pathLabels(path, options).join(" → ");
}

export type IssueRow = {
  path: string;
  label: string;
  message: string;
};

/** Issues ready for a field-issue summary, with readable labels. */
export function issueRows(
  issues: Issues,
  options: PathLabelOptions = {},
): IssueRow[] {
  return Object.entries(issues).map(([path, message]) => ({
    path,
    label: fieldLabel(path, options),
    message,
  }));
}
