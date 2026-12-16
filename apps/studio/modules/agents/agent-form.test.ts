import { AgentSpec } from "@xone/contracts/agent-spec";
import { expect, it } from "vitest";

import { emptyDraft, toDraft, toInput } from "./agent-form";

it("saves an untouched stored agent unchanged", () => {
  const spec = AgentSpec.Info.parse({
    id: "agt_00000000-0000-7000-8000-000000000001",
    name: "weather",
    prompt: "Forecasts.",
    tools: [
      { pack: "http", options: { allowHosts: ["api.open-meteo.com"] } },
      { pack: "files", tools: ["read_file"] },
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
      { toolbox: "tbx_00000000-0000-7000-8000-000000000001", version: 2, discover: true },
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
        options: "",
      },
    ],
  });
  if ("input" in off) expect(off.input.tools[0]).not.toHaveProperty("discover");
});

it("reports a bad name and options that are not a JSON object", () => {
  const found = toInput({
    ...emptyDraft(),
    name: "has space",
    tools: [{ source: "pack", ref: "http", tools: [], options: "[1]" }],
  });
  expect(found).toHaveProperty("issues.name");
  expect(found).toHaveProperty(["issues", "tools.0.options"], "json");
});
