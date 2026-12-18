/** Parse and write list/queue search params without inventing a URL library. */

export function readParam(
  params: URLSearchParams,
  key: string,
): string | undefined {
  const value = params.get(key);
  return value === null || value === "" ? undefined : value;
}

/** Replace or delete a key; returns the next query string (no leading `?`). */
export function writeParam(
  params: URLSearchParams,
  key: string,
  value: string | null | undefined,
): string {
  const next = new URLSearchParams(params.toString());
  if (value === null || value === undefined || value === "") next.delete(key);
  else next.set(key, value);
  return next.toString();
}

/** Build a path with an optional query string. */
export function withQuery(pathname: string, query: string): string {
  return query ? `${pathname}?${query}` : pathname;
}

/** Read a listed value; missing, empty and unknown values are undefined. */
export function readChoice<T extends string>(
  params: URLSearchParams,
  key: string,
  allowed: readonly T[],
): T | undefined {
  const value = readParam(params, key);
  return value !== undefined && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : undefined;
}

/** Read a listed value, falling back when it is missing or unknown. */
export function readEnum<T extends string>(
  params: URLSearchParams,
  key: string,
  allowed: readonly T[],
  fallback: T,
): T {
  return readChoice(params, key, allowed) ?? fallback;
}

/** Read a 1-based sort key, falling back when it is missing or unsupported. */
export function readSort<T extends string>(
  params: URLSearchParams,
  sorts: readonly T[],
  fallback: T,
  key = "sort",
): T {
  return readEnum(params, key, sorts, fallback);
}

/** Write a sort key, omitting the fallback so default URLs stay clean. */
export function writeSort<T extends string>(
  params: URLSearchParams,
  sort: T,
  fallback: T,
  key = "sort",
): string {
  return writeParam(params, key, sort === fallback ? null : sort);
}

/** Read a 1-based page number; anything other than a positive integer falls back. */
export function readPage(
  params: URLSearchParams,
  key = "page",
  fallback = 1,
): number {
  const value = readParam(params, key);
  if (value === undefined || !/^\d+$/.test(value)) return fallback;
  const page = Number(value);
  return Number.isSafeInteger(page) && page >= 1 ? page : fallback;
}

/** Write a page number, omitting the first page so default URLs stay clean. */
export function writePage(
  params: URLSearchParams,
  page: number,
  key = "page",
  fallback = 1,
): string {
  return writeParam(
    params,
    key,
    Number.isSafeInteger(page) && page > fallback ? String(page) : null,
  );
}

/** Build a query string from named values, omitting empty and absent entries. */
export function toSearch(
  entries: Record<string, string | number | boolean | null | undefined>,
): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(entries)) {
    if (value === null || value === undefined || value === "") continue;
    params.set(key, String(value));
  }
  return params.toString();
}
