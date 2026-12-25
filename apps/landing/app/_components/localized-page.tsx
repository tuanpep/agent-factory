import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import ogEn from "@/assets/og-en.png";
import ogVi from "@/assets/og-vi.png";
import { locales, type Locale } from "@/lib/locale";

import { env } from "../env";
import { LandingPage } from "./landing-page";

const previews = { en: ogEn, vi: ogVi };

export async function localizedMetadata(locale: Locale): Promise<Metadata> {
  const t = await getTranslations("Meta");
  const { src, width, height } = previews[locale];
  return {
    alternates: {
      canonical: `/${locale}`,
      languages: {
        ...Object.fromEntries(locales.map((value) => [value, `/${value}`])),
        "x-default": "/",
      },
    },
    openGraph: {
      type: "website",
      siteName: "Yellow Duck",
      title: t("title"),
      description: t("description"),
      url: `/${locale}`,
      locale: locale === "vi" ? "vi_VN" : "en_US",
      images: [{ url: src, width, height, alt: t("preview") }],
    },
    twitter: { card: "summary_large_image" },
  };
}

export const LocalizedPage = ({ locale }: { locale: Locale }) => (
  <LandingPage
    locale={locale}
    chatUrl={env.XONE_CHAT_URL}
    studioUrl={env.XONE_STUDIO_URL}
  />
);
