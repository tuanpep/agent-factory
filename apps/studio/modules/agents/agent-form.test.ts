import { AgentSpec } from "@xone/contracts/agent-spec";
import { expect, it } from "vitest";

import { emptyDraft, toDraft, toInput } from "./agent-form";

it("saves an untouched stored agent unchanged", () => {
  const spec = AgentSpec.Info.parse({
    id: "agt_00000000-0000-7000-8000-000000000001",
    name: "weather",
    prompt: "Forecasts.",
    tools: [
      { toolbox: "tbx_00000000-0000-7000-8000-000000000001", version: 2 },
      { mcp: "mcp_00000000-0000-7000-8000-000000000001", tools: ["read_file"] },
    ],
    permission: { "*": "allow", write_file: { "*": "ask" } },
    limits: { maxSteps: 5, budget: { maxTokens: 1000 } },
  });
  const { id: _, ...input } = spec;
  expect(toInput(toDraft(spec))).toEqual({ input });
});

it("fills in the category and leaves unset limits out", () => {
  expect(toInput({ ...emptyDraft(), name: "a", category: "" })).toMatchObject({
    input: { category: "common", limits: {} },
  });
});

it("keeps discover on toolbox tool refs and omits it when off", () => {
  const spec = AgentSpec.Info.parse({
    id: "agt_00000000-0000-7000-8000-000000000001",
    name: "reader",
    tools: [
      {
        toolbox: "tbx_00000000-0000-7000-8000-000000000001",
        version: 2,
        discover: true,
      },
      { toolbox: "tbx_00000000-0000-7000-8000-000000000002", version: 1 },
    ],
  });
  const draft = toDraft(spec);
  expect(draft.tools).toMatchObject([
    { source: "toolbox", version: 2, discover: true },
    { source: "toolbox", version: 1 },
  ]);
  const result = toInput(draft);
  expect(result).toHaveProperty("input");
  if ("input" in result) {
    expect(result.input.tools[0]).toMatchObject({ discover: true });
    expect(result.input.tools[1]).not.toHaveProperty("discover");
  }
  const off = toInput({
    ...emptyDraft(),
    name: "a",
    tools: [
      {
        source: "toolbox",
        ref: "tbx_00000000-0000-7000-8000-000000000001",
        version: 2,
        discover: false,
        tools: [],
      },
    ],
  });
  if ("input" in off) expect(off.input.tools[0]).not.toHaveProperty("discover");
});

it("reports a bad name", () => {
  const found = toInput({
    ...emptyDraft(),
    name: "has space",
    tools: [
      {
        source: "mcp",
        ref: "mcp_00000000-0000-7000-8000-000000000001",
        tools: [],
      },
    ],
  });
  expect(found).toHaveProperty("issues.name");
});

it("round-trips a selected provider and model and clears them when unset", () => {
  const providerID = "prv_00000000-0000-7000-8000-000000000001";
  const spec = AgentSpec.Info.parse({
    id: "agt_00000000-0000-7000-8000-000000000001",
    name: "provider-agent",
    provider: providerID,
    model: "gpt-4.1-mini",
  });
  const { id: _, ...input } = spec;
  expect(toInput(toDraft(spec))).toEqual({ input });
  const cleared = toInput({
    ...toDraft(spec),
    provider: "",
    model: undefined,
  });
  expect(cleared).toHaveProperty("input");
  if ("input" in cleared) {
    expect(cleared.input).not.toHaveProperty("provider");
    expect(cleared.input).not.toHaveProperty("model");
  }
  const plain = toInput({ ...emptyDraft(), name: "plain" });
  expect(plain).toHaveProperty("input");
  if ("input" in plain) {
    expect(plain.input).not.toHaveProperty("provider");
    expect(plain.input).not.toHaveProperty("model");
  }
});
