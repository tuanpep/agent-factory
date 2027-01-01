import type { AgentSpec } from "@xone/contracts/agent-spec";
import type { AgentSuggestion } from "@xone/contracts/agent-suggestion";
import type { AgentTest } from "@xone/contracts/agent-test";
import type { AgentDraft } from "./agent-form";

/** What the author keeps of a suggestion. Tools and knowledge bases are keyed by their model name and ID. */
export interface Review {
  name: string;
  description: string;
  prompt: string;
  tools: ReadonlySet<string>;
  knowledgeBases: ReadonlySet<string>;
  cases: ReadonlySet<number>;
}

export function reviewOf(suggestion: AgentSuggestion.Info): Review {
  return {
    name: suggestion.name,
    description: suggestion.description,
    prompt: suggestion.prompt,
    tools: new Set(
      suggestion.tools.flatMap((box) =>
        box.operations.map((entry) => entry.tool),
      ),
    ),
    knowledgeBases: new Set(suggestion.knowledgeBases.map((base) => base.id)),
    cases: new Set(suggestion.cases.map((_, index) => index)),
  };
}

export function draftInput(
  suggestion: AgentSuggestion.Info,
  review: Review,
  provider: AgentSpec.Info["provider"],
) {
  return {
    name: review.name,
    description: review.description,
    prompt: review.prompt,
    ...(provider ? { provider } : {}),
    tools: suggestion.tools.flatMap((box) => {
      const tools = box.operations
        .filter((entry) => review.tools.has(entry.tool))
        .map((entry) => entry.operation);
      return tools.length
        ? [{ toolbox: box.toolbox, version: box.version, tools }]
        : [];
    }),
    knowledgeBases: suggestion.knowledgeBases
      .filter((base) => review.knowledgeBases.has(base.id))
      .map((base) => base.id),
  };
}

/** The toolbox and knowledge references a refinement starts from. */
export function refineCurrent(draft: AgentDraft): AgentSuggestion.Current {
  return {
    name: draft.name,
    description: draft.description ?? "",
    prompt: draft.prompt ?? "",
    tools: draft.tools.flatMap((tool) =>
      tool.source === "toolbox"
        ? [
            {
              toolbox: tool.ref,
              ...(tool.tools.length ? { tools: tool.tools } : {}),
            },
          ]
        : [],
    ) as AgentSuggestion.Current["tools"],
    knowledgeBases: (draft.knowledgeBases ??
      []) as AgentSuggestion.Current["knowledgeBases"],
  };
}

/**
 * The form with a refinement applied. What the proposal was never offered stays as it is, and a toolbox the draft
 * already takes keeps its version and connection choices.
 */
export function applyRefinement(
  draft: AgentDraft,
  proposal: AgentSuggestion.Info,
): Pick<AgentDraft, "description" | "prompt" | "tools" | "knowledgeBases"> {
  const kept = new Set<string>(proposal.kept?.toolboxes);
  const proposed = new Map(
    proposal.tools.map((box) => [
      box.toolbox as string,
      {
        version: box.version,
        tools: box.operations.map((entry) => entry.operation),
      },
    ]),
  );
  const held = new Set(draft.tools.map((tool) => tool.ref));
  return {
    description: proposal.description,
    prompt: proposal.prompt,
    tools: [
      ...draft.tools.flatMap((tool) => {
        if (tool.source === "mcp" || kept.has(tool.ref)) return [tool];
        const next = proposed.get(tool.ref);
        return next ? [{ ...tool, tools: next.tools }] : [];
      }),
      ...[...proposed].flatMap(([ref, box]) =>
        held.has(ref) ? [] : [{ source: "toolbox" as const, ref, ...box }],
      ),
    ],
    knowledgeBases: [
      ...(proposal.kept?.knowledgeBases ?? []),
      ...proposal.knowledgeBases.map((base) => base.id),
    ] as AgentDraft["knowledgeBases"],
  };
}

/** The kept cases, without checks that expect a tool the author removed. */
export function draftCases(
  suggestion: AgentSuggestion.Info,
  review: Review,
): AgentTest.CaseInput[] {
  return suggestion.cases.flatMap((entry, index) =>
    review.cases.has(index)
      ? [
          {
            ...entry,
            assertions: entry.assertions.filter(
              (assertion) =>
                assertion.type !== "tool_called" ||
                review.tools.has(assertion.tool),
            ),
          },
        ]
      : [],
  );
}
