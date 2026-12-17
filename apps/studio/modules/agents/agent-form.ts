import { AgentSpec } from "@xone/contracts/agent-spec";
import { Registry } from "@xone/contracts/registry";

import { type Issues, toIssues } from "../lib/issues";
import { type RuleRow, toRows, toRuleset } from "../rules/rules";

/** An MCP server or published toolbox version the agent takes. No tools listed means all of them. */
export type ToolDraft = {
  source: "mcp" | "toolbox";
  ref: string;
  /** Set for a toolbox ref: the immutable published version. */
  version?: number;
  /** Set for a toolbox ref: activate tools through `tool_search` instead of loading every definition. */
  discover?: boolean;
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
  rules: [],
  maxSteps: "",
  maxTokens: "",
});

export function toDraft(spec: AgentSpec.Info): AgentDraft {
  const { id: _, tools, permission, limits, ...rest } = spec;
  return {
    ...rest,
    tools: tools.map((tool) => ({
      source: "toolbox" in tool ? "toolbox" : "mcp",
      ref: "toolbox" in tool ? tool.toolbox : tool.mcp,
      ...("toolbox" in tool
        ? {
            version: tool.version,
            ...(tool.discover ? { discover: true } : {}),
          }
        : {}),
      tools: tool.tools ?? [],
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
  const {
    tools,
    rules,
    maxSteps,
    maxTokens,
    category,
    provider,
    model,
    ...rest
  } = draft;
  const ruleset = toRuleset(rules);
  const local: Issues = {
    ...("error" in ruleset && { permission: ruleset.error }),
  };

  const parsed = AgentSpec.Input.safeParse({
    ...rest,
    ...(provider ? { provider } : {}),
    ...(model ? { model } : {}),
    category: category || Registry.DEFAULT_CATEGORY,
    tools: tools.map((tool) => {
      const picked = tool.tools.length ? { tools: tool.tools } : {};
      if (tool.source === "toolbox")
        return {
          toolbox: tool.ref,
          version: tool.version ?? 0,
          ...picked,
          ...(tool.discover ? { discover: true } : {}),
        };
      return { mcp: tool.ref, ...picked };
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
