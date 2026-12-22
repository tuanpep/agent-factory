import { expect, it } from "vitest";

import {
  fieldErrorsFromMessage,
  filenameFromDisposition,
  parseAgentManifest,
} from "./manifest";

const AGENT_YAML = `apiVersion: xone.dev/agent/v1
name: travel-planner
description: Plans trips and books within policy.
category: travel
version: 4
xone-id: agt_01900000-0000-7000-8000-000000000004
mode: primary
provider: openai-default
model: gpt-5
prompt: "Line one\\nLine two"
prompts:
  - prompt: system-rules
    label: production
skills:
  - skill: leave-policy
    label: production
policies:
  - policy: spend-approval
    version: 7
subagents:
  - agent: booking
    label: production
tools:
  - toolbox: orders
    version: ^1.4
    tools:
      - get_order
    discover: false
    auth: { orders_key: shared }
permission:
  payment_*: ask
memory:
  scope: user_agent
limits:
  maxSteps: 12
lock:
  - kind: skill
    name: leave-policy
    label: production
    version: 3
    hash: ${"a".repeat(64)}
  - kind: policy
    name: spend-approval
    version: 7
    hash: ${"b".repeat(64)}
`;

it("parses an exported agent YAML manifest with references, tools, flow maps and lock", () => {
  const parsed = parseAgentManifest(AGENT_YAML);
  expect(parsed.ok).toBe(true);
  if (parsed.ok) {
    expect(parsed.manifest).toMatchObject({
      apiVersion: "xone.dev/agent/v1",
      name: "travel-planner",
      description: "Plans trips and books within policy.",
      category: "travel",
      version: 4,
      "xone-id": "agt_01900000-0000-7000-8000-000000000004",
      mode: "primary",
      provider: "openai-default",
      model: "gpt-5",
      prompt: "Line one\nLine two",
      prompts: [{ prompt: "system-rules", label: "production" }],
      skills: [{ skill: "leave-policy", label: "production" }],
      policies: [{ policy: "spend-approval", version: 7 }],
      subagents: [{ agent: "booking", label: "production" }],
      tools: [
        {
          toolbox: "orders",
          version: "^1.4",
          tools: ["get_order"],
          discover: false,
          auth: { orders_key: "shared" },
        },
      ],
      permission: { "payment_*": "ask" },
      memory: { scope: "user_agent" },
      limits: { maxSteps: 12 },
    });
    expect(parsed.manifest.lock).toHaveLength(2);
    expect(parsed.manifest.lock?.[0]).toMatchObject({
      kind: "skill",
      name: "leave-policy",
      label: "production",
      version: 3,
    });
  }
});

it("parses JSON agent manifests, block scalars and single-pair sequences", () => {
  const json = parseAgentManifest(
    JSON.stringify({
      apiVersion: "xone.dev/agent/v1",
      name: "orders-agent",
      category: "common",
      prompt: "Answer.",
    }),
  );
  expect(json.ok).toBe(true);
  if (json.ok) expect(json.manifest.name).toBe("orders-agent");

  const block = parseAgentManifest(`apiVersion: xone.dev/agent/v1
name: block-agent
category: common
prompt: |-
  First line
  Second line
memory: { scope: user_agent }
`);
  expect(block.ok).toBe(true);
  if (block.ok) {
    expect(block.manifest.prompt).toBe("First line\nSecond line");
    expect(block.manifest.memory).toEqual({ scope: "user_agent" });
  }
});

it("reports syntax errors and schema issues without throwing", () => {
  expect(parseAgentManifest(" ")).toEqual({ ok: false, error: "empty" });
  expect(parseAgentManifest("{")).toEqual({
    ok: false,
    error: "invalidJson",
  });
  expect(parseAgentManifest("name: [unclosed")).toEqual({
    ok: false,
    error: "invalidYaml",
  });
  const invalid = parseAgentManifest(`apiVersion: wrong
name: "Bad.Name"
category: Common Category
secret: nope
`);
  expect(invalid.ok).toBe(false);
  if (!invalid.ok && "issues" in invalid) {
    expect(Object.keys(invalid.issues)).toEqual(
      expect.arrayContaining(["apiVersion", "name", "category"]),
    );
  }
});

it("recovers flattened server validation errors and attachment names", () => {
  expect(
    fieldErrorsFromMessage(
      "prompts.0: The prompt 'voice' does not exist; tools.0.toolbox: The toolbox 'orders' does not exist",
    ),
  ).toEqual([
    { path: ["prompts", 0], message: "The prompt 'voice' does not exist" },
    {
      path: ["tools", 0, "toolbox"],
      message: "The toolbox 'orders' does not exist",
    },
  ]);
  expect(
    filenameFromDisposition('attachment; filename="planner.yaml"', "x.yaml"),
  ).toBe("planner.yaml");
  expect(filenameFromDisposition(undefined, "x.yaml")).toBe("x.yaml");
});
