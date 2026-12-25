import type { AgentDraft } from "../_lib/agent-form";
import { fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { MemorySettingsSection } from "./memory-section";

const draft: AgentDraft = {
  name: "memory-agent",
  description: "",
  prompt: "",
  category: "common",
  mode: "primary",
  prompts: [],
  tools: [],
  skills: [],
  resultFields: [],
  outputFiles: [],
  subagents: [],
  policies: [],
  guardrails: [],
  memory: {
    scope: "user_agent",
    shared: { access: "none" },
    recall: { mode: "relevant", budgetChars: 4000 },
    extraction: {
      enabled: true,
      consolidate: true,
      procedural: "personal",
      proceduralThreshold: 2,
      topics: [
        {
          label: "budget",
          kind: "fact",
          instructions: "Amounts",
          examples: ["Budget is 1,000 USD"],
        },
      ],
    },
  },
  fallbacks: [],
  scoring: { scorers: [] },
  rules: [],
  maxSteps: "",
  maxDelegations: "",
  maxTokens: "",
  maxCost: "",
  thinkingBudget: "",
  maxOutputTokens: "",
  inputFields: [],
  inputFiles: { accept: "", min: "", max: "", description: "" },
  filenameTemplate: "",
};

it("renders scope, recall budget and topics with examples", () => {
  const onChange = vi.fn();
  render(
    <MemorySettingsSection draft={draft} onChange={onChange} issues={{}} />,
  );

  expect(screen.getByRole("combobox", { name: "Scope" })).toBeInTheDocument();
  expect(screen.getByLabelText("Character budget")).toHaveValue("4000");
  expect(screen.getByText("Extract memories after runs")).toBeInTheDocument();
  expect(screen.getByLabelText("Label")).toHaveValue("budget");
  expect(screen.getByLabelText("Instructions")).toHaveValue("Amounts");
  expect(screen.getByText("Budget is 1,000 USD")).toBeInTheDocument();
  expect(screen.getByRole("group", { name: "budget" })).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText("Character budget"), {
    target: { value: "1200" },
  });
  expect(onChange).toHaveBeenCalledWith({
    memory: expect.objectContaining({
      recall: { mode: "relevant", budgetChars: 1200 },
    }),
  });
});
