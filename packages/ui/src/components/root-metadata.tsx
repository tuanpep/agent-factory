import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

/** Page title and description from the app's `App` messages. */
export async function generateRootMetadata(): Promise<Metadata> {
  const t = await getTranslations("App");
  const name = t("name");

  return {
    title: { default: name, template: `%s | ${name}` },
    description: t("description"),
  };
}
