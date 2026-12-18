"use client";

import { Button } from "@mantine/core";
import { IconPlus } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import Link from "next/link";

export function QuickActions({ admin }: { admin: boolean }) {
  const t = useTranslations("Overview");
  return (
    <>
      {admin && (
        <Button
          component={Link}
          href="/agents/new"
          leftSection={<IconPlus size={16} aria-hidden />}
        >
          {t("actions.newAgent")}
        </Button>
      )}
      <Button
        component={Link}
        href="/toolboxes/new"
        variant={admin ? "default" : undefined}
        leftSection={<IconPlus size={16} aria-hidden />}
      >
        {t("actions.newToolbox")}
      </Button>
    </>
  );
}
