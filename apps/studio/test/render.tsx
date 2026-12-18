import { render as testingLibraryRender } from "@testing-library/react";
import { BaseProviders } from "@xone/ui/components/providers";
import type { Locale } from "@xone/ui/i18n/config";
import { mergeMessages, type Messages } from "@xone/ui/i18n/messages";
import sharedEn from "@xone/ui/messages/en.json";
import sharedVi from "@xone/ui/messages/vi.json";
import { type AbstractIntlMessages, NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";

import en from "../messages/en.json";
import vi from "../messages/vi.json";

const catalogs: Record<Locale, Messages> = {
  en: mergeMessages(sharedEn, en),
  vi: mergeMessages(sharedVi, vi),
};

type RenderOptions = {
  locale?: Locale;
  messages?: AbstractIntlMessages;
};

export function render(
  ui: ReactNode,
  { locale = "en", messages = catalogs[locale] }: RenderOptions = {},
) {
  return testingLibraryRender(ui, {
    wrapper: ({ children }) => (
      <NextIntlClientProvider
        locale={locale}
        messages={messages}
        timeZone="UTC"
      >
        <BaseProviders>{children}</BaseProviders>
      </NextIntlClientProvider>
    ),
  });
}
