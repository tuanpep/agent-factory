import { Presentation } from "@xone/contracts/presentation";
import { createParser, type ParseResult } from "@openuidev/react-lang";

import { known } from "./openui-known";
import { library } from "./openui-library";

const parser = createParser(library.toJSONSchema(), library.root);

export type Shown = {
  document: string;
  fallback: string;
};

export { known };

/** The finished document Chat should try, or undefined to keep the text answer. */
export function shown(
  presentation: Presentation.Info | undefined,
  fallback: string,
): Shown | undefined {
  if (!presentation || !known(presentation)) return;
  if (!valid(presentation.document)) return;
  return { document: presentation.document, fallback };
}

export function valid(document: string) {
  try {
    return finished(parser.parse(document));
  } catch {
    return false;
  }
}

function finished(result: ParseResult) {
  return (
    result.root !== null &&
    !result.root.partial &&
    !result.rootExpression &&
    !result.meta.incomplete &&
    result.meta.unresolved.length === 0 &&
    result.meta.orphaned.length === 0 &&
    result.meta.errors.every((error) => error.severity === "warning") &&
    Object.keys(result.stateDeclarations).length === 0 &&
    result.queryStatements.length === 0 &&
    result.mutationStatements.length === 0
  );
}

/** Turns submitted field state into the next user message. */
export function followUp(
  message: string,
  formState: Record<string, unknown> | undefined,
  formName: string | undefined,
) {
  const values = flatten(formState, formName);
  if (!values.length) return message;
  const heading = formName ? `Form ${formName}` : "Form";
  return `${message}\n\n${heading}:\n${values.map(([name, value]) => `- ${name}: ${value}`).join("\n")}`;
}

function flatten(
  formState: Record<string, unknown> | undefined,
  formName: string | undefined,
): [string, string][] {
  if (!formState) return [];
  const scoped =
    formName && isRecord(formState[formName])
      ? (formState[formName] as Record<string, unknown>)
      : formState;
  return Object.entries(scoped).flatMap(([name, entry]) => {
    if (name.startsWith("$")) return [];
    if (isRecord(entry) && "value" in entry)
      return [[name, String(entry.value ?? "")]];
    if (isRecord(entry)) return flatten(entry, undefined);
    return [[name, String(entry ?? "")]];
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
