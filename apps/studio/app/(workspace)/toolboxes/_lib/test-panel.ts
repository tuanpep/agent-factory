/** Request or response body text: strings stay raw, other values render as indented JSON. */
export function formatBody(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}
