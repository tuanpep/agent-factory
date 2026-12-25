import type { NextRequest } from "next/server";

import {
  isLocale,
  localeCookie,
  locales,
  type Locale,
} from "@xone/ui/i18n/config";

export { isLocale, localeCookie, locales, type Locale };

/** Set by the proxy on every page request, so the root layout knows the language of any path, 404s included. */
export const localeHeader = "x-landing-locale";

/** The language for people whose browser asks for neither English nor Vietnamese. */
export const fallbackLocale: Locale = "en";

/** The best supported language in an `Accept-Language` header. */
export function preferredLocale(header: string | null): Locale {
  const wanted = (header ?? "")
    .split(",")
    .map((part) => {
      const [tag = "", ...params] = part.trim().toLowerCase().split(";");
      const quality = params.find((param) => param.trim().startsWith("q="));
      const weight = quality ? Number(quality.trim().slice(2)) : 1;
      return { language: tag.split("-")[0], weight };
    })
    .filter(({ weight }) => weight > 0)
    .sort((a, b) => b.weight - a.weight);
  return (
    wanted.map(({ language }) => language).find(isLocale) ?? fallbackLocale
  );
}

/** The language someone chose before, or else the one their browser asks for. */
export function requestLocale(request: NextRequest): Locale {
  const saved = request.cookies.get(localeCookie)?.value;
  return isLocale(saved)
    ? saved
    : preferredLocale(request.headers.get("accept-language"));
}
