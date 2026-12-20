import { AgentSpec } from "@xone/contracts/agent-spec";
import { fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { emptyDraft, type AgentDraft } from "../_lib/agent-form";
import { ReferencesSection } from "./agent-sections";

const HELPER_ID = "agt_01900000-0000-7000-8000-000000000005";
const OTHER_ID = "agt_01900000-0000-7000-8000-000000000006";

const agents = [
  AgentSpec.Detail.parse({
    spec: { id: HELPER_ID, name: "Helper", mode: "subagent" },
    errors: [],
    revision: 1,
  }),
  AgentSpec.Detail.parse({
    spec: { id: OTHER_ID, name: "Other", mode: "subagent" },
    errors: [],
    revision: 1,
  }),
];

function draftWith(subagents: AgentDraft["subagents"]): AgentDraft {
  return { ...emptyDraft(), name: "coordinator", subagents };
}

it("shows subagent refs as a label follower or a pinned version", () => {
  const onChange = vi.fn();
  render(
    <ReferencesSection
      draft={draftWith([
        { agent: HELPER_ID, label: "staging" },
        { agent: OTHER_ID, version: 3 },
      ])}
      onChange={onChange}
      issues={{}}
      items={[]}
      agents={agents}
    />,
  );

  expect(
    screen.getByRole("combobox", { name: "Reference for Helper" }),
  ).toHaveValue("Follow label");
  expect(screen.getByRole("textbox", { name: "Label for Helper" })).toHaveValue(
    "staging",
  );
  expect(
    screen.getByRole("combobox", { name: "Reference for Other" }),
  ).toHaveValue("Pin version");
  expect(
    screen.getByRole("textbox", { name: "Version for Other" }),
  ).toHaveValue("3");

  fireEvent.change(screen.getByRole("textbox", { name: "Label for Helper" }), {
    target: { value: "canary" },
  });
  expect(onChange).toHaveBeenLastCalledWith({
    subagents: [
      { agent: HELPER_ID, label: "canary" },
      { agent: OTHER_ID, version: 3 },
    ],
  });

  fireEvent.change(screen.getByRole("textbox", { name: "Version for Other" }), {
    target: { value: "5" },
  });
  expect(onChange).toHaveBeenLastCalledWith({
    subagents: [
      { agent: HELPER_ID, label: "staging" },
      { agent: OTHER_ID, version: 5 },
    ],
  });
});

it("switches a subagent between following a label and pinning a version", async () => {
  const onChange = vi.fn();
  render(
    <ReferencesSection
      draft={draftWith([{ agent: HELPER_ID, label: "staging" }])}
      onChange={onChange}
      issues={{}}
      items={[]}
      agents={agents}
    />,
  );

  fireEvent.click(
    screen.getByRole("combobox", { name: "Reference for Helper" }),
  );
  fireEvent.click(await screen.findByText("Pin version"));
  expect(onChange).toHaveBeenLastCalledWith({
    subagents: [{ agent: HELPER_ID, version: 1 }],
  });
});
