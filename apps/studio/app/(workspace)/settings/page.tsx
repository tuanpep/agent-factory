import { Text, Title } from "@mantine/core";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminOnly } from "@/app/_components/auth/admin-only";
import { PageContainer } from "@/app/_components/page-container";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Settings");
  return { title: t("title") };
}

export default async function Page() {
  const t = await getTranslations("Settings");
  return (
    <AdminOnly>
      <PageContainer variant="form">
        <Title order={1} size="h3">
          {t("title")}
        </Title>
        <Text c="dimmed" mt="xs">
          {t("placeholder")}
        </Text>
      </PageContainer>
    </AdminOnly>
  );
}
