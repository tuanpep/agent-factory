"use client";

import { Button, Group } from "@mantine/core";
import { IconPlus, IconUpload } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { invalidate } from "@/app/_lib/use-request";
import { AgentManifestImportModal } from "./manifest-import";

/** Ways to add an agent: import a manifest, draft from a description, or start blank. */
export function AgentCreateActions() {
  const t = useTranslations("Agents");
  const router = useRouter();
  const [importOpened, setImportOpened] = useState(false);
  return (
    <>
      <Group gap="sm">
        <Button
          type="button"
          variant="default"
          leftSection={<IconUpload size={16} aria-hidden />}
          onClick={() => setImportOpened(true)}
        >
          {t("manifest.open")}
        </Button>
        <Button component={Link} href="/agents/templates" variant="default">
          {t("templates.open")}
        </Button>
        <Button component={Link} href="/agents/draft" variant="default">
          {t("suggest.open")}
        </Button>
        <Button
          component={Link}
          href="/agents/new"
          leftSection={<IconPlus size={16} aria-hidden />}
        >
          {t("new")}
        </Button>
      </Group>
      <AgentManifestImportModal
        opened={importOpened}
        onClose={() => setImportOpened(false)}
        onImported={(agent) => {
          invalidate("agent");
          router.push(`/agents/${agent.id}`);
        }}
      />
    </>
  );
}
