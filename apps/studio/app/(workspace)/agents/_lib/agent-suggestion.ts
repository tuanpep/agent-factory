import type { AgentSpec } from "@xone/contracts/agent-spec";
import type { AgentSuggestion } from "@xone/contracts/agent-suggestion";
import type { AgentTest } from "@xone/contracts/agent-test";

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
