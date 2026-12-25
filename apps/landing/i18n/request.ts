import { headers } from "next/headers";
import { getRequestConfig } from "next-intl/server";

import { fallbackLocale, isLocale, localeHeader } from "@/lib/locale";

export default getRequestConfig(async () => {
  const requested = (await headers()).get(localeHeader);
  const locale = isLocale(requested) ? requested : fallbackLocale;
  return {
    locale,
    timeZone: "UTC",
    messages: (await import(`../messages/${locale}.json`)).default,
  };
});
