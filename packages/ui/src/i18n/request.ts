import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";

import { localeCookie, resolveLocale, type Locale } from "./config";
import { mergeMessages, type Messages } from "./messages";

/** The next-intl request config of an app: the shared messages plus the app's own. */
export function createRequestConfig(
  load: (locale: Locale) => Promise<Messages>,
) {
  return getRequestConfig(async () => {
    const store = await cookies();
    const locale = resolveLocale(store.get(localeCookie)?.value);
    const shared = (await import(`../messages/${locale}.json`)).default;

    return {
      locale,
      timeZone: "UTC",
      messages: mergeMessages(shared, await load(locale)),
    };
  });
}
