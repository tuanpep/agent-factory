import type { Metadata } from "next";
import { useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("NotFound");
  return { title: t("title") };
}

export default function NotFound() {
  const t = useTranslations("NotFound");
  return (
    <main className="status">
      <h1>{t("title")}</h1>
      <p>{t("body")}</p>
      {/* A full load, so the proxy can choose the language. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a href="/">{t("home")}</a>
    </main>
  );
}
