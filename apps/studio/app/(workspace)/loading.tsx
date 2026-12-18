import { Group, Skeleton, Stack, VisuallyHidden } from "@mantine/core";
import { getTranslations } from "next-intl/server";

import { PageContainer } from "@/app/_components/page-container";

const ROWS = [0, 1, 2, 3, 4];

export default async function Loading() {
  const t = await getTranslations("Common");
  return (
    <PageContainer>
      <VisuallyHidden role="status">{t("loading")}</VisuallyHidden>
      <Stack gap="lg" aria-hidden>
        <Stack gap="xs">
          <Skeleton height={28} width={220} radius="sm" />
          <Skeleton height={16} width={360} radius="sm" />
        </Stack>
        <Stack gap="sm">
          {ROWS.map((row) => (
            <Group key={row} gap="sm" wrap="nowrap">
              <Skeleton height={16} radius="sm" style={{ flex: 1 }} />
              <Skeleton height={16} width={120} radius="sm" />
            </Group>
          ))}
        </Stack>
      </Stack>
    </PageContainer>
  );
}
