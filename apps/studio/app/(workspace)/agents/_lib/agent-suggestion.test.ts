import type { AgentSuggestion } from "@xone/contracts/agent-suggestion";
import { expect, it } from "vitest";

import type { AgentDraft } from "./agent-form";
import { applyRefinement } from "./agent-suggestion";

it("applies a refinement and keeps what the author was never offered", () => {
  const draft = {
    name: "Helper",
    prompt: "Old",
    tools: [
      { source: "toolbox", ref: "tbx_kept", version: 1, tools: [] },
      {
        source: "toolbox",
        ref: "tbx_held",
        version: 2,
        discover: true,
        tools: ["a"],
      },
      { source: "toolbox", ref: "tbx_dropped", version: 1, tools: [] },
    ],
    knowledgeBases: ["kb_kept", "kb_dropped"],
  } as unknown as AgentDraft;
  const box = (toolbox: string, operation: string) => ({
    toolbox,
    name: toolbox,
    version: 5,
    operations: [{ operation, tool: operation, description: "", risk: "read" }],
  });
  const proposal = {
    description: "New",
    prompt: "New",
    tools: [box("tbx_held", "b"), box("tbx_new", "c")],
    knowledgeBases: [{ id: "kb_new", name: "New", description: "" }],
    kept: { toolboxes: ["tbx_kept"], knowledgeBases: ["kb_kept"] },
  } as unknown as AgentSuggestion.Info;

  expect(applyRefinement(draft, proposal)).toEqual({
    description: "New",
    prompt: "New",
    tools: [
      draft.tools[0],
      { ...draft.tools[1], tools: ["b"] },
      { source: "toolbox", ref: "tbx_new", version: 5, tools: ["c"] },
    ],
    knowledgeBases: ["kb_kept", "kb_new"],
  });
});
