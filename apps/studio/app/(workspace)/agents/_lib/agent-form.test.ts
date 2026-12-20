import { AgentSpec } from "@xone/contracts/agent-spec";
import { expect, it } from "vitest";

import { fieldLabel } from "@/app/_lib/issues";
import {
  agentPathLabels,
  DEFAULT_RULE_MESSAGES,
  emptyDraft,
  moveItem,
  subagentAgentID,
  subagentLabel,
  subagentMode,
  subagentRef,
  subagentVersion,
  toDraft,
  toInput,
} from "./agent-form";

const AGENT_ID = "agt_00000000-0000-7000-8000-000000000001";
const SUBAGENT_ID = "agt_00000000-0000-7000-8000-000000000002";
const TOOLBOX_ID = "tbx_00000000-0000-7000-8000-000000000001";
const TOOLBOX_ID_2 = "tbx_00000000-0000-7000-8000-000000000002";
const MCP_ID = "mcp_00000000-0000-7000-8000-000000000001";
const MCP_ID_2 = "mcp_00000000-0000-7000-8000-000000000002";
const PROMPT_ID = "prm_00000000-0000-7000-8000-000000000001";
const POLICY_ID = "pol_00000000-0000-7000-8000-000000000001";
const SKILL_ID = "skl_00000000-0000-7000-8000-000000000001";
const PROVIDER_ID = "prv_00000000-0000-7000-8000-000000000001";

it("saves an untouched stored agent unchanged, including ordered references and tools", () => {
  const spec = AgentSpec.Info.parse({
    id: AGENT_ID,
    name: "weather",
    description: "Forecasts.",
    category: "travel",
    mode: "all",
    prompt: "Forecasts.",
    prompts: [PROMPT_ID, PROMPT_ID],
    skills: [SKILL_ID],
    subagents: [SUBAGENT_ID],
    policies: [POLICY_ID],
    provider: PROVIDER_ID,
    model: "gpt-4.1-mini",
    tools: [
      {
        toolbox: TOOLBOX_ID,
        version: 2,
        tools: ["get_order"],
        discover: true,
      },
      {
        toolbox: TOOLBOX_ID_2,
        version: 1,
        tools: ["get_customer"],
      },
    ],
    permission: { "*": "allow", write_file: { "*": "ask" } },
    limits: { maxSteps: 5, budget: { maxTokens: 1000, maxCost: 2.5 } },
  });
  const { id: _, ...input } = spec;
  expect(toDraft(spec).prompts).toEqual([PROMPT_ID, PROMPT_ID]);
  expect(toDraft(spec).policies).toEqual([POLICY_ID]);
  expect(toInput(toDraft(spec))).toEqual({ input });
});

it("round-trips per-scheme auth modes including the shared fallback form", () => {
  const spec = AgentSpec.Info.parse({
    id: AGENT_ID,
    name: "authed",
    tools: [
      {
        toolbox: TOOLBOX_ID,
        version: 2,
        auth: {
          orders_key: "shared",
          orders_oauth: "per-user",
          orders_client: { mode: "per-user", allowShared: true },
        },
      },
    ],
  });
  const draft = toDraft(spec);
  expect(draft.tools[0]?.auth).toEqual({
    orders_key: "shared",
    orders_oauth: "per-user",
    orders_client: "per-user-shared",
  });
  const { id: _, ...input } = spec;
  expect(toInput(draft)).toEqual({ input });
});

it("fills in the default category and leaves unset limits out", () => {
  const result = toInput({ ...emptyDraft(), name: "a", category: "" });
  expect(result).toMatchObject({
    input: { category: "common", limits: {} },
  });
  if ("input" in result) {
    expect(result.input).not.toHaveProperty("provider");
    expect(result.input).not.toHaveProperty("model");
  }
});

it("maps tool refs, keeps discover only when on and omits empty tool lists", () => {
  const result = toInput({
    ...emptyDraft(),
    name: "a",
    tools: [
      {
        source: "toolbox",
        ref: TOOLBOX_ID,
        version: 2,
        tools: ["get_order"],
        discover: true,
      },
      {
        source: "toolbox",
        ref: TOOLBOX_ID_2,
        version: 1,
        discover: false,
        tools: [],
      },
    ],
  });
  expect(result).toHaveProperty("input");
  if ("input" in result) {
    expect(result.input.tools).toEqual([
      {
        toolbox: TOOLBOX_ID,
        version: 2,
        tools: ["get_order"],
        discover: true,
      },
      { toolbox: TOOLBOX_ID_2, version: 1 },
    ]);
  }

  const legacyMcp = toInput({
    ...emptyDraft(),
    name: "a",
    tools: [
      { source: "mcp", ref: MCP_ID, tools: [] },
      { source: "mcp", ref: MCP_ID_2, tools: ["read_file"] },
    ],
  });
  expect(legacyMcp).toHaveProperty("issues");
  if ("issues" in legacyMcp) {
    expect(legacyMcp.issues["tools.0"]).toContain("MCP refs are read-only");
    expect(legacyMcp.issues["tools.1"]).toContain("MCP refs are read-only");
  }

  const missingVersion = toInput({
    ...emptyDraft(),
    name: "a",
    tools: [{ source: "toolbox", ref: TOOLBOX_ID, tools: [] }],
  });
  expect(missingVersion).toHaveProperty("issues");
  if ("issues" in missingVersion) {
    expect(missingVersion.issues["tools.0.version"]).toBeDefined();
  }
});

it("validates limits with empty strings as unset", () => {
  const unset = toInput({ ...emptyDraft(), name: "a" });
  if ("input" in unset) expect(unset.input.limits).toEqual({});

  const set = toInput({
    ...emptyDraft(),
    name: "a",
    maxSteps: "12",
    maxTokens: 2048,
  });
  if ("input" in set) {
    expect(set.input.limits).toEqual({
      maxSteps: 12,
      budget: { maxTokens: 2048 },
    });
  }

  const cost = toInput({
    ...emptyDraft(),
    name: "a",
    maxCost: "1.5",
  });
  if ("input" in cost) {
    expect(cost.input.limits).toEqual({ budget: { maxCost: 1.5 } });
  }

  const invalid = toInput({
    ...emptyDraft(),
    name: "a",
    maxSteps: "abc",
    maxTokens: "0",
    maxCost: "-1",
  });
  expect(invalid).toHaveProperty("issues");
  if ("issues" in invalid) {
    expect(invalid.issues["limits.maxSteps"]).toBeDefined();
    expect(invalid.issues["limits.budget.maxTokens"]).toBeDefined();
    expect(invalid.issues["limits.budget.maxCost"]).toBeDefined();
  }
});

it("keeps ordered rules, reports rule issues and preserves rule row order", () => {
  const result = toInput({
    ...emptyDraft(),
    name: "a",
    rules: [
      { tool: "write_file", pattern: "a.md", action: "allow" },
      { tool: "write_file", pattern: "b.md", action: "ask" },
      { tool: "read_file", pattern: "", action: "deny" },
    ],
  });
  expect(result).toHaveProperty("input");
  if ("input" in result) {
    expect(result.input.permission).toEqual({
      write_file: { "a.md": "allow", "b.md": "ask" },
      read_file: "deny",
    });
    expect(Object.keys(result.input.permission.write_file as object)).toEqual([
      "a.md",
      "b.md",
    ]);
  }

  const missingTool = toInput(
    {
      ...emptyDraft(),
      name: "a",
      rules: [{ tool: " ", pattern: "", action: "ask" }],
    },
    { tool: "custom tool", duplicate: "custom duplicate" },
  );
  expect(missingTool).toEqual({ issues: { permission: "custom tool" } });

  const duplicate = toInput({
    ...emptyDraft(),
    name: "a",
    rules: [
      { tool: "a", pattern: "", action: "ask" },
      { tool: "a", pattern: "*", action: "deny" },
    ],
  });
  expect(duplicate).toEqual({
    issues: { permission: DEFAULT_RULE_MESSAGES.duplicate },
  });
});

it("reports a bad name and category", () => {
  expect(toInput({ ...emptyDraft(), name: "has space" })).toHaveProperty(
    "issues.name",
  );
  expect(
    toInput({ ...emptyDraft(), name: "ok", category: "Bad Cat" }),
  ).toHaveProperty("issues.category");
});

it("round-trips a selected provider and model and clears them when unset", () => {
  const spec = AgentSpec.Info.parse({
    id: AGENT_ID,
    name: "provider-agent",
    provider: PROVIDER_ID,
    model: "gpt-4.1-mini",
  });
  const { id: _, ...input } = spec;
  expect(toInput(toDraft(spec))).toEqual({ input });

  const cleared = toInput({
    ...toDraft(spec),
    provider: "",
    model: undefined,
  });
  if ("input" in cleared) {
    expect(cleared.input).not.toHaveProperty("provider");
    expect(cleared.input).not.toHaveProperty("model");
  }
});

it("reads and writes subagent refs that follow a label or pin a version", () => {
  expect(subagentAgentID(SUBAGENT_ID)).toBe(SUBAGENT_ID);
  expect(subagentMode(SUBAGENT_ID)).toBe("label");
  expect(subagentLabel(SUBAGENT_ID)).toBe("production");
  expect(subagentVersion(SUBAGENT_ID)).toBeUndefined();
  expect(subagentRef(SUBAGENT_ID, "label", "production")).toBe(SUBAGENT_ID);

  const staged = { agent: SUBAGENT_ID, label: "staging" } as const;
  expect(subagentMode(staged)).toBe("label");
  expect(subagentLabel(staged)).toBe("staging");
  expect(subagentRef(SUBAGENT_ID, "label", "staging")).toEqual(staged);

  const pinned = { agent: SUBAGENT_ID, version: 3 } as const;
  expect(subagentMode(pinned)).toBe("version");
  expect(subagentVersion(pinned)).toBe(3);
  expect(subagentLabel(pinned)).toBe("production");
  expect(subagentRef(SUBAGENT_ID, "version", "3")).toEqual(pinned);
});

it("reorders ordered items without mutating the input", () => {
  const items = ["one", "two", "three"];
  expect(moveItem(items, 2, 0)).toEqual(["three", "one", "two"]);
  expect(moveItem(items, 0, 1)).toEqual(["two", "one", "three"]);
  expect(moveItem(items, 0, 9)).toEqual(items);
  expect(items).toEqual(["one", "two", "three"]);
});

it("maps indexed agent paths to readable labels", () => {
  const draft = {
    ...emptyDraft(),
    prompts: [PROMPT_ID],
    policies: [POLICY_ID],
    skills: [SKILL_ID],
    subagents: [SUBAGENT_ID],
    tools: [
      { source: "mcp" as const, ref: MCP_ID, tools: [] },
      { source: "toolbox" as const, ref: TOOLBOX_ID, version: 2, tools: [] },
    ],
    rules: [
      { tool: "write_file", pattern: "*.md", action: "ask" as const },
      { tool: "", pattern: "", action: "ask" as const },
    ],
  };
  const labels = agentPathLabels(draft, {
    prompts: [{ id: PROMPT_ID, name: "Base prompt" }],
    policies: [{ id: POLICY_ID, name: "Safety" }],
    skills: [{ id: SKILL_ID, name: "Search" }],
    subagents: [{ id: SUBAGENT_ID, name: "Helper" }],
    servers: [{ id: MCP_ID, name: "GitHub" }],
    toolboxes: [{ id: TOOLBOX_ID, name: "Orders" }],
  });
  expect(fieldLabel("tools.1.version", labels)).toBe(
    "Tools → Orders v2 → Version",
  );
  expect(fieldLabel("prompts.0", labels)).toBe("Prompt blocks → Base prompt");
  expect(fieldLabel("policies.0", labels)).toBe("Policies → Safety");
  expect(fieldLabel("skills.0", labels)).toBe("Skills → Search");
  expect(fieldLabel("subagents.0", labels)).toBe("Subagents → Helper");
  expect(fieldLabel("rules.0.pattern", labels)).toBe(
    "Rules → write_file (*.md) → Pattern",
  );
  expect(fieldLabel("rules.1", labels)).toBe("Rules → Rule 2");
});
