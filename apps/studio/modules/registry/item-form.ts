import { Registry } from "@xone/contracts/registry";

import { type Issues, toIssues } from "../lib/issues";
import { type RuleRow, toRows, toRuleset } from "../rules/rules";

/** One form for every kind; `toInput` takes the fields that kind has. */
export type ItemDraft = {
  kind: Registry.Kind;
  name: string;
  category: string;
  description: string;
  rules: RuleRow[];
  noRemember: string[];
  body: string;
  prefix: string;
  url: string;
  /** `NAME=value` per line. */
  headers: string;
};

export const emptyItem = (kind: Registry.Kind): ItemDraft => ({
  kind,
  name: "",
  category: Registry.DEFAULT_CATEGORY,
  description: "",
  rules: [],
  noRemember: [],
  body: "",
  prefix: "",
  url: "",
  headers: "",
});

export function toItemDraft(item: Registry.Item): ItemDraft {
  const base = {
    ...emptyItem(item.kind),
    name: item.name,
    category: item.category,
    description: item.description,
  };
  if (item.kind === "policy")
    return {
      ...base,
      rules: toRows(item.spec.rules),
      noRemember: item.spec.noRemember,
    };
  if (item.kind !== "mcp") return { ...base, body: item.spec.body };

  // A server that starts a command (stored before the API refused them) has no URL: it opens blank, to be replaced.
  const { prefix, transport } = item.spec;
  return transport.type === "stdio"
    ? { ...base, prefix }
    : {
        ...base,
        prefix,
        url: transport.url,
        headers: toLines(transport.headers),
      };
}

/** The API body, or what is wrong with the form. */
export function toItemInput(
  draft: ItemDraft,
): { input: Registry.Input } | { issues: Issues } {
  const ruleset = toRuleset(draft.rules);
  if (draft.kind === "policy" && "error" in ruleset)
    return { issues: { "spec.rules": ruleset.error } };

  const parsed = Registry.Input.safeParse({
    kind: draft.kind,
    name: draft.name,
    category: draft.category || Registry.DEFAULT_CATEGORY,
    description: draft.description,
    spec: {
      policy: {
        rules: "rules" in ruleset ? ruleset.rules : {},
        noRemember: draft.noRemember,
      },
      skill: { body: draft.body },
      prompt: { body: draft.body },
      mcp: {
        prefix: draft.prefix,
        transport: {
          type: "http",
          url: draft.url,
          headers: toRecord(draft.headers),
        },
      },
    }[draft.kind],
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}

const lines = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

/** Splits each line at its first `=`, so a value may hold more of them. */
const toRecord = (text: string) =>
  Object.fromEntries(
    lines(text).map((line) => {
      const [name, ...value] = line.split("=");
      return [name.trim(), value.join("=").trim()];
    }),
  );

const toLines = (record: Record<string, string>) =>
  Object.entries(record)
    .map(([name, value]) => `${name}=${value}`)
    .join("\n");
