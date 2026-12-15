export type Messages = { [key: string]: string | Messages };

/** Combines two catalogs namespace by namespace; the app's own entry wins. */
export function mergeMessages(shared: Messages, own: Messages): Messages {
  return Object.fromEntries(
    Object.keys({ ...shared, ...own }).map((key) => {
      const [base, over] = [shared[key], own[key]];
      return [
        key,
        typeof base === "object" && typeof over === "object"
          ? mergeMessages(base, over)
          : (over ?? base),
      ];
    }),
  );
}

/** Every dotted key of a catalog, to check that two languages stay aligned. */
export function messageKeys(value: Messages | string, prefix = ""): string[] {
  return typeof value === "string"
    ? [prefix]
    : Object.entries(value).flatMap(([key, child]) =>
        messageKeys(child, prefix ? `${prefix}.${key}` : key),
      );
}
