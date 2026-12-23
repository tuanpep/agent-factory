import { AgentSpec } from "@xone/contracts/agent-spec";

export type Routing = AgentSpec.Routing;
export type RoutingRule = AgentSpec.RoutingRule;
export type RoutingChoice = AgentSpec.RoutingChoice;
export type Predicate = RoutingRule["when"][number];

/** A select value for one prompt ref: the block ID when it follows `production`, else the ref as stored. */
export const promptKey = (ref: AgentSpec.PromptRef) =>
  typeof ref === "string" ? ref : JSON.stringify(ref);

export const promptRef = (key: string): AgentSpec.PromptRef =>
  key.startsWith("{")
    ? (JSON.parse(key) as AgentSpec.PromptRef)
    : (key as AgentSpec.PromptRef);

/** An ID no rule has yet. */
export function nextRuleID(rules: readonly RoutingRule[]) {
  const taken = new Set(rules.map((rule) => rule.id));
  let index = rules.length + 1;
  while (taken.has(`rule-${index}`)) index += 1;
  return `rule-${index}`;
}

export const newRule = (rules: readonly RoutingRule[]): RoutingRule => ({
  id: nextRuleID(rules),
  when: [{ field: "user.region", in: [] }],
  prompts: [],
});

export const newRouting = (): Routing => ({
  rules: [newRule([])],
  default: { prompts: [] },
});

/** Typed values for what was entered: a declared number or boolean input is compared as one. */
export function predicateValues(
  type: string | undefined,
  entered: readonly string[],
): Predicate["in"] {
  return entered
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => {
      if (
        (type === "number" || type === "integer") &&
        Number.isFinite(Number(value))
      )
        return Number(value);
      if (type === "boolean" && (value === "true" || value === "false"))
        return value === "true";
      return value;
    });
}

/** The choice with its profile set, or removed when left empty. */
export function withProfile<T extends RoutingChoice>(
  choice: T,
  profile: string,
): T {
  const { profile: _, ...rest } = choice;
  return (profile.trim() ? { ...rest, profile: profile.trim() } : rest) as T;
}
