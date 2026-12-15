import "@mantine/core/styles.layer.css";
import "../antd.css";

import { ColorSchemeScript, mantineHtmlProps } from "@mantine/core";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { Suspense, type ReactNode } from "react";

import { getAppearance } from "../appearance/request";
import { AppProviders } from "./providers";

export { generateRootMetadata } from "./root-metadata";

export function RootDocument({ children }: { children: ReactNode }) {
  return (
    <Suspense>
      <LocalizedDocument>{children}</LocalizedDocument>
    </Suspense>
  );
}

async function LocalizedDocument({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  const messages = await getMessages();
  const { density, motion } = await getAppearance();

  return (
    <html lang={locale} data-motion={motion} {...mantineHtmlProps}>
      <head>
        <ColorSchemeScript defaultColorScheme="light" />
      </head>
      <body>
        <NextIntlClientProvider
          locale={locale}
          messages={messages}
          timeZone="UTC"
        >
          <AppProviders density={density}>{children}</AppProviders>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
