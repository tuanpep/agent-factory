import { screen } from "@testing-library/react";
import { Provider } from "@xone/contracts/provider";
import { expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { emptyDraft, supportedSettings, toInput } from "../_lib/agent-form";
import { ModelSection } from "./agent-sections";

const provider = Provider.Detail.parse({
  id: "prv_0190b3c4-0000-7000-8000-000000000001",
  name: "Claude",
  kind: "anthropic",
  models: ["adaptive-model", "budget-model"],
  revision: 1,
  resolved: {
    "adaptive-model": { thinking: "adaptive", efforts: ["low", "high"] },
    "budget-model": { thinking: "budget" },
  },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

const show = (model: string) =>
  render(
    <ModelSection
      draft={{ ...emptyDraft(), provider: provider.id, model }}
      onChange={vi.fn()}
      issues={{}}
      providers={[provider]}
    />,
  );

it("offers effort, not a thinking budget, for a model that takes effort", () => {
  show("adaptive-model");
  expect(
    screen.getByRole("combobox", { name: "Reasoning effort" }),
  ).toBeTruthy();
  expect(screen.queryByLabelText("Thinking budget (tokens)")).toBeNull();
  expect(screen.getByLabelText("Output limit (tokens)")).toBeTruthy();
});

it("offers a thinking budget, not effort, for a budgeted model", () => {
  show("budget-model");
  expect(
    screen.queryByRole("combobox", { name: "Reasoning effort" }),
  ).toBeNull();
  expect(screen.getByLabelText("Thinking budget (tokens)")).toBeTruthy();
});

it("drops settings the new model does not take and sends the rest", () => {
  const draft = { effort: "high" as const, thinkingBudget: 2048 };
  expect(supportedSettings(draft, provider.resolved!["budget-model"])).toEqual({
    effort: undefined,
    thinkingBudget: 2048,
  });
  const result = toInput({
    ...emptyDraft(),
    name: "thinker",
    provider: provider.id,
    effort: "high",
    maxOutputTokens: 4000,
  });
  expect("input" in result && result.input).toMatchObject({
    effort: "high",
    maxOutputTokens: 4000,
  });
});
