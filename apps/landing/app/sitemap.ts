import type { MetadataRoute } from "next";

import { locales } from "@/lib/locale";
import { env } from "./env";

export const dynamic = "force-dynamic";

export default function sitemap(): MetadataRoute.Sitemap {
  const origin = env.XONE_LANDING_URL;
  if (!origin) return [];
  const languages = Object.fromEntries(
    locales.map((locale) => [locale, new URL(`/${locale}`, origin).href]),
  );
  return locales.map((locale) => ({
    url: new URL(`/${locale}`, origin).href,
    alternates: { languages },
  }));
}
