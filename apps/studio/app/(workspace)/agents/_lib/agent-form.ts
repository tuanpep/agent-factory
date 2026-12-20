import { AgentSpec } from "@xone/contracts/agent-spec";
import { Registry } from "@xone/contracts/registry";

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

export type AuthModeDraft = "shared" | "per-user" | "per-user-shared";

export const authModeToDraft = (
  mode: AgentSpec.AuthMode | undefined,
): AuthModeDraft => {
  if (mode === "per-user") return "per-user";
  if (typeof mode === "object") return "per-user-shared";
  return "shared";
};

export const authModeFromDraft = (value: string): AgentSpec.AuthMode =>
  value === "per-user"
    ? "per-user"
    : value === "per-user-shared"
      ? { mode: "per-user", allowShared: true }
      : "shared";

/** An MCP server or published toolbox version the agent takes. No tools listed means all of them. */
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

export type AgentDraft = Omit<
  AgentSpec.Input,
  "tools" | "permission" | "limits"
> & {
  tools: ToolDraft[];
  rules: RuleRow[];
  maxSteps: number | string;
  maxTokens: number | string;
  maxCost: number | string;
};

export type RuleMessages = Record<RuleError, string>;

export const DEFAULT_RULE_MESSAGES: RuleMessages = {
  tool: "Every rule needs a tool.",
  duplicate: "Two rules cover the same tool and pattern.",
};

export const emptyDraft = (): AgentDraft => ({
  name: "",
  description: "",
  category: Registry.DEFAULT_CATEGORY,
  mode: "primary",
  provider: undefined,
  model: undefined,
  prompts: [],
  prompt: "",
  tools: [],
  skills: [],
  subagents: [],
  policies: [],
  memory: { scope: "user_agent" },
  rules: [],
  maxSteps: "",
  maxTokens: "",
  maxCost: "",
});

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

/** Converts a stored agent into the editable draft, keeping reference and rule order. */
export function toDraft(spec: AgentSpec.Info): AgentDraft {
  const { id: _, tools, permission, limits, ...rest } = spec;
  return {
    ...rest,
    tools: tools.map(toToolDraft),
    rules: toRows(permission),
    maxSteps: limits.maxSteps ?? "",
    maxTokens: limits.budget?.maxTokens ?? "",
    maxCost: limits.budget?.maxCost ?? "",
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
): { input: AgentSpec.Input } | { issues: Issues } {
  const {
    tools,
    rules,
    maxSteps,
    maxTokens,
    maxCost,
    category,
    provider,
    model,
    ...rest
  } = draft;
  const ruleset = toRuleset(rules);
  const local: Issues =
    "error" in ruleset ? { permission: ruleMessages[ruleset.error] } : {};

  const maxStepsValue = optionalNumber(maxSteps);
  const maxTokensValue = optionalNumber(maxTokens);
  const maxCostValue = optionalNumber(maxCost);
  const budget = {
    ...(maxTokensValue === undefined ? {} : { maxTokens: maxTokensValue }),
    ...(maxCostValue === undefined ? {} : { maxCost: maxCostValue }),
  };

  const parsed = AgentSpec.Input.safeParse({
    ...rest,
    ...(provider ? { provider } : {}),
    ...(model ? { model } : {}),
    ...(changelog.trim() ? { changelog: changelog.trim() } : {}),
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
  skills?: readonly NamedItem[];
  subagents?: readonly NamedItem[];
  toolboxes?: readonly NamedItem[];
  servers?: readonly NamedItem[];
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
        : sourceName(sources.servers, tool.ref);
  });
  draft.prompts.forEach((id, index) => {
    items[`prompts.${index}`] = sourceName(sources.prompts, id);
  });
  draft.skills.forEach((id, index) => {
    items[`skills.${index}`] = sourceName(sources.skills, id);
  });
  draft.subagents.forEach((ref, index) => {
    const id = subagentAgentID(ref);
    items[`subagents.${index}`] = sourceName(sources.subagents, id);
  });
  draft.policies.forEach((id, index) => {
    items[`policies.${index}`] = sourceName(sources.policies, id);
  });
  draft.rules.forEach((row, index) => {
    items[`rules.${index}`] = ruleLabel(row, `Rule ${index + 1}`);
  });
  return { items };
}
