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
