/** One date-time format for Studio; React renders it through next-intl `useFormatter().dateTime`. */

export const dateTimeFormat = {
  dateStyle: "medium",
  timeStyle: "short",
} as const satisfies Intl.DateTimeFormatOptions;

type DateTimeFormatter = (
  date: Date,
  options?: typeof dateTimeFormat,
) => string;

export function formatDateTime(value: string | null, locale: string): string {
  if (value === null) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, dateTimeFormat).format(date);
}

/** Formats a timestamp with a next-intl formatter; missing and invalid dates render raw. */
export function formatDateTimeValue(
  value: string | null,
  formatDate: DateTimeFormatter,
): string {
  if (value === null) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return formatDate(date, dateTimeFormat);
}
