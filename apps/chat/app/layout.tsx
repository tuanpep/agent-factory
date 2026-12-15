import "@mantine/core/styles.layer.css";
import "./chat-theme.css";

import { ColorSchemeScript, mantineHtmlProps } from "@mantine/core";
import { getAppearance } from "@xone/ui/appearance/request";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { Suspense, type ReactNode } from "react";

import { ChatProviders } from "./chat-providers";

export { generateRootMetadata as generateMetadata } from "@xone/ui/components/root-metadata";

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <Suspense>
      <Document>{children}</Document>
    </Suspense>
  );
}

async function Document({ children }: { children: ReactNode }) {
  const [locale, messages, { density, motion }] = await Promise.all([
    getLocale(),
    getMessages(),
    getAppearance(),
  ]);

  return (
    <html
      lang={locale}
      data-density={density}
      data-motion={motion}
      {...mantineHtmlProps}
    >
      <head>
        <ColorSchemeScript defaultColorScheme="auto" />
      </head>
      <body>
        <NextIntlClientProvider
          locale={locale}
          messages={messages}
          timeZone="UTC"
        >
          <ChatProviders>{children}</ChatProviders>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
