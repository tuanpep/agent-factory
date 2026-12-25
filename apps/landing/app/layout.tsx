import "@fontsource/be-vietnam-pro/400.css";
import "@fontsource/be-vietnam-pro/600.css";
import "@fontsource/be-vietnam-pro/700.css";
import "./landing.css";

import type { Metadata, Viewport } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { env } from "./env";

export const viewport: Viewport = {
  colorScheme: "light",
  themeColor: "#ffffff",
};

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Meta");
  return {
    metadataBase: new URL(env.XONE_LANDING_URL ?? "http://localhost:3003"),
    title: { default: t("title"), template: "%s | Yellow Duck" },
    description: t("description"),
    robots: env.XONE_LANDING_URL ? undefined : { index: false, follow: false },
  };
}

export default async function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang={await getLocale()}>
      <body>{children}</body>
    </html>
  );
}
