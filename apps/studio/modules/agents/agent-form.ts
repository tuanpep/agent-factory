import { AgentSpec } from "@xone/contracts/agent-spec";
import { Registry } from "@xone/contracts/registry";

import { type Issues, toIssues } from "../lib/issues";
import { type RuleRow, toRows, toRuleset } from "../rules/rules";

/** A tool pack or MCP server the agent takes. No tools listed means all of them. */
export type ToolDraft = {
  source: "pack" | "mcp";
  ref: string;
  tools: string[];
  /** A pack's options as JSON text. */
  options: string;
};

export type AgentDraft = Omit<
  AgentSpec.Input,
  "tools" | "permission" | "limits"
> & {
  tools: ToolDraft[];
  rules: RuleRow[];
  maxSteps: number | string;
  maxTokens: number | string;
};

export const emptyDraft = (): AgentDraft => ({
  name: "",
  description: "",
  category: Registry.DEFAULT_CATEGORY,
  mode: "primary",
  prompts: [],
  prompt: "",
  tools: [],
  skills: [],
  subagents: [],
  policies: [],
  rules: [],
  maxSteps: "",
  maxTokens: "",
});

export function toDraft(spec: AgentSpec.Info): AgentDraft {
  const { id: _, tools, permission, limits, ...rest } = spec;
  return {
    ...rest,
    tools: tools.map((tool) => ({
      source: "mcp" in tool ? "mcp" : "pack",
      ref: "mcp" in tool ? tool.mcp : tool.pack,
      tools: tool.tools ?? [],
      options:
        "options" in tool && tool.options
          ? JSON.stringify(tool.options, null, 2)
          : "",
    })),
    rules: toRows(permission),
    maxSteps: limits.maxSteps ?? "",
    maxTokens: limits.budget?.maxTokens ?? "",
  };
}

/** The API body, or what is wrong with the form. */
export function toInput(
  draft: AgentDraft,
): { input: AgentSpec.Input } | { issues: Issues } {
  const { tools, rules, maxSteps, maxTokens, category, ...rest } = draft;
  const ruleset = toRuleset(rules);
  const options = tools.map((tool) => parseObject(tool.options));
  const local: Issues = {
    ...("error" in ruleset && { permission: ruleset.error }),
    ...Object.fromEntries(
      options.flatMap((parsed, index) =>
        parsed === null ? [[`tools.${index}.options`, "json"]] : [],
      ),
    ),
  };

  const parsed = AgentSpec.Input.safeParse({
    ...rest,
    category: category || Registry.DEFAULT_CATEGORY,
    tools: tools.map((tool, index) => {
      const picked = tool.tools.length ? { tools: tool.tools } : {};
      return tool.source === "mcp"
        ? { mcp: tool.ref, ...picked }
        : {
            pack: tool.ref,
            ...picked,
            ...(options[index] && { options: options[index] }),
          };
    }),
    permission: "rules" in ruleset ? ruleset.rules : {},
    limits: {
      ...(maxSteps !== "" && { maxSteps: Number(maxSteps) }),
      ...(maxTokens !== "" && { budget: { maxTokens: Number(maxTokens) } }),
    },
  });
  if (parsed.success && !Object.keys(local).length)
    return { input: parsed.data };
  return {
    issues: {
      ...(parsed.success ? {} : toIssues(parsed.error.issues)),
      ...local,
    },
  };
}

/** Empty text means no options; null means the text is not a JSON object. */
function parseObject(text: string) {
  if (!text.trim()) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
