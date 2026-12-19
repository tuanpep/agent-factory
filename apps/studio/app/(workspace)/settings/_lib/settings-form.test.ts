import type { AgentSpec } from "@xone/contracts/agent-spec";
import { AgentSpec as AgentSpecSchema } from "@xone/contracts/agent-spec";
import { Settings } from "@xone/contracts/settings";
import { expect, it } from "vitest";

import {
  changedPaths,
  defaultAgentChoices,
  toDraft,
  toInput,
} from "./settings-form";

const MESSAGES = {
  tool: "Every rule needs a tool.",
  duplicate: "Duplicate rule.",
};

const SETTINGS = Settings.Info.parse({
  maxSteps: 7,
  defaultAgent: "orders-agent",
  maxTokens: 1024,
  compaction: { triggerTokens: 1000, keepRecent: 4 },
  toolOutputMaxChars: 2000,
  repeatLimit: 2,
  retry: { attempts: 2, baseMs: 100, maxMs: 500 },
  workspace: "data",
  artifactWrites: true,
  permission: { "*": "allow", write_file: { "reports/*": "ask" } },
  registry: { allowEnv: ["ORDERS_TOKEN"] },
  egress: { approvedInternalHosts: ["api.internal"] },
  recovery: { resume: false, maxResumes: 1, leaseSeconds: 15 },
  permissionTimeoutSeconds: 120,
});

function spec(
  name: string,
  mode: "primary" | "subagent" | "all",
): AgentSpec.Detail {
  return AgentSpecSchema.Detail.parse({
    spec: {
      id: "agt_01900000-0000-7000-8000-000000000001",
      name,
      mode,
    },
    errors: [],
  });
}

it("maps persisted settings into editable draft fields and ordered rule rows", () => {
  const draft = toDraft(SETTINGS);
  expect(draft.maxSteps).toBe(7);
  expect(draft.defaultAgent).toBe("orders-agent");
  expect(draft.compaction).toEqual({ triggerTokens: 1000, keepRecent: 4 });
  expect(draft.retry).toEqual({ attempts: 2, baseMs: 100, maxMs: 500 });
  expect(draft.allowEnv).toEqual(["ORDERS_TOKEN"]);
  expect(draft.approvedInternalHosts).toEqual(["api.internal"]);
  expect(draft.recovery).toEqual({
    resume: false,
    maxResumes: 1,
    leaseSeconds: 15,
  });
  expect(draft.rules).toEqual([
    { tool: "*", pattern: "", action: "allow" },
    { tool: "write_file", pattern: "reports/*", action: "ask" },
  ]);
});

it("builds a complete Settings.Info body, trimming list entries and omitting a blank default agent", () => {
  const draft = toDraft(SETTINGS);
  draft.defaultAgent = "  ";
  draft.workspace = " site ";
  draft.allowEnv = [" ORDERS_TOKEN ", ""];
  draft.approvedInternalHosts = [" api.internal "];
  draft.maxSteps = 9;

  const result = toInput(draft, MESSAGES);
  expect("input" in result).toBe(true);
  if (!("input" in result)) return;
  expect(result.input).toEqual({
    ...SETTINGS,
    defaultAgent: undefined,
    maxSteps: 9,
    workspace: "site",
    registry: { allowEnv: ["ORDERS_TOKEN"] },
    egress: { approvedInternalHosts: ["api.internal"] },
  });
  expect("defaultAgent" in result.input).toBe(false);
  expect(Object.keys(result.input).sort()).toEqual(
    [
      "artifactWrites",
      "compaction",
      "egress",
      "maxSteps",
      "maxTokens",
      "permission",
      "permissionTimeoutSeconds",
      "registry",
      "repeatLimit",
      "retry",
      "recovery",
      "toolOutputMaxChars",
      "workspace",
    ].sort(),
  );
});

it("reports schema and rule issues instead of returning an input", () => {
  const draft = toDraft(SETTINGS);
  draft.maxSteps = "";
  draft.allowEnv = ["bad-name"];
  draft.rules = [{ tool: "", pattern: "", action: "ask" }];

  const result = toInput(draft, MESSAGES);
  expect("issues" in result).toBe(true);
  if (!("issues" in result)) return;
  expect(result.issues.maxSteps).toBeDefined();
  expect(result.issues["registry.allowEnv.0"]).toBeDefined();
  expect(result.issues.permission).toBe(MESSAGES.tool);

  const duplicate = toInput(
    {
      ...toDraft(SETTINGS),
      rules: [
        { tool: "*", pattern: "", action: "allow" },
        { tool: "*", pattern: "*", action: "deny" },
      ],
    },
    MESSAGES,
  );
  expect("issues" in duplicate && duplicate.issues.permission).toBe(
    MESSAGES.duplicate,
  );
});

it("offers primary agent names plus the current value, sorted", () => {
  const specs = [
    spec("zeta", "primary"),
    spec("helper", "subagent"),
    spec("alpha", "all"),
  ];
  expect(defaultAgentChoices(specs, "legacy-agent")).toEqual([
    "alpha",
    "legacy-agent",
    "zeta",
  ]);
  expect(defaultAgentChoices(specs, "")).toEqual(["alpha", "zeta"]);
});

it("lists the dotted paths that differ from a baseline draft", () => {
  const baseline = toDraft(SETTINGS);
  const draft = toDraft(SETTINGS);
  draft.maxSteps = 12;
  draft.retry.baseMs = 250;
  draft.rules = [
    ...draft.rules,
    { tool: "delete_file", pattern: "", action: "deny" },
  ];
  draft.approvedInternalHosts = ["other.internal"];
  draft.artifactWrites = false;

  expect(changedPaths(draft, baseline)).toEqual([
    "maxSteps",
    "retry.baseMs",
    "artifactWrites",
    "permission",
    "egress.approvedInternalHosts",
  ]);
  expect(changedPaths(baseline, baseline)).toEqual([]);
});
