import type { Toolbox } from "@xone/contracts/toolbox";

/** Where one argument of a step, or one field of the result, takes its value from. */
export type Link = {
  name: string;
  from:
    | { kind: "input"; path: string }
    | { kind: "step"; step: string; path?: string }
    | { kind: "status"; step: string }
    | { kind: "const"; value: string };
};

export type Node = {
  id: string;
  operation: string;
  description?: string;
  links: Link[];
  /** Assertions that stop the process when they do not hold. */
  checks: number;
};

/** A composite tool as it is drawn: its steps in running order and what flows into each. Nothing here is editable. */
export type Diagram = {
  name: string;
  title: string;
  description: string;
  steps: Node[];
  /** Empty means the last step's output is returned unchanged. */
  output: Link[];
};

function link(name: string, value: Toolbox.Value): Link {
  if ("input" in value)
    return { name, from: { kind: "input", path: value.input } };
  if ("const" in value)
    return {
      name,
      from: { kind: "const", value: JSON.stringify(value.const) ?? "null" },
    };
  if ("status" in value)
    return { name, from: { kind: "status", step: value.step } };
  return {
    name,
    from: { kind: "step", step: value.step, path: value.output },
  };
}

const links = (values: Record<string, Toolbox.Value>) =>
  Object.entries(values).map(([name, value]) => link(name, value));

export function processDiagram(composite: Toolbox.Composite): Diagram {
  return {
    name: composite.name,
    title: composite.title ?? composite.name,
    description: composite.description,
    steps: composite.steps.map((step) => ({
      id: step.id,
      operation: step.operation,
      description: step.description,
      links: links(step.input),
      checks: step.successCriteria.length,
    })),
    output: links(composite.output ?? {}),
  };
}
