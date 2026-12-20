import "@mantine/core/styles.layer.css";
import "@xone/ui/antd.css";
import "./chat-theme.css";

import { ColorSchemeScript, mantineHtmlProps } from "@mantine/core";
import { headers } from "next/headers";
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
  const [locale, messages, nonce] = await Promise.all([
    getLocale(),
    getMessages(),
    headers().then((store) => store.get("x-nonce") ?? undefined),
  ]);

  return (
    <html lang={locale} {...mantineHtmlProps}>
      <head>
        <ColorSchemeScript defaultColorScheme="auto" nonce={nonce} />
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
