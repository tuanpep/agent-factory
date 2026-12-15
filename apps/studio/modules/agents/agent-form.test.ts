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

it("reports a bad name and options that are not a JSON object", () => {
  const found = toInput({
    ...emptyDraft(),
    name: "has space",
    tools: [{ source: "pack", ref: "http", tools: [], options: "[1]" }],
  });
  expect(found).toHaveProperty("issues.name");
  expect(found).toHaveProperty(["issues", "tools.0.options"], "json");
});
