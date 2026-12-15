import { render as testingLibraryRender } from "@testing-library/react";
import { type AbstractIntlMessages, NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";

import { BaseProviders } from "../components/providers";
import en from "../messages/en.json";

type RenderOptions = {
  locale?: string;
  messages?: AbstractIntlMessages;
};

export function render(
  ui: ReactNode,
  { locale = "en", messages = en }: RenderOptions = {},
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
