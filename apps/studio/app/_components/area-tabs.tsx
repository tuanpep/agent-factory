"use client";

import { Tabs } from "@mantine/core";
import { useTranslations } from "next-intl";
import Link from "next/link";

import { useOptionalAuth } from "./auth/auth-context";
import { AREAS, areaTabs, type AreaKey } from "../_lib/areas";

/**
 * The tabs of one area, as links to their routes. `active` is the href of the page showing them. Nothing is shown to a
 * role that has only one of the tabs.
 */
export function AreaTabs({
  area,
  active,
  dirty = false,
}: {
  area: AreaKey;
  active: (typeof AREAS)[AreaKey][number]["href"];
  /** Ask before a tab leaves unsaved input behind. */
  dirty?: boolean;
}) {
  const t = useTranslations("Shell");
  const tCommon = useTranslations("Common");
  // Without a session, only what every role may open is offered.
  const role = useOptionalAuth()?.user.role ?? "contributor";
  const tabs = areaTabs(area, role);
  if (tabs.length < 2) return null;
  return (
    <Tabs value={active} activateTabWithKeyboard={false}>
      <Tabs.List
        aria-label={
          area === "account" ? t("accountSettings") : t(`areas.${area}`)
        }
      >
        {tabs.map((tab) => (
          <Tabs.Tab
            key={tab.href}
            value={tab.href}
            className="studio-touch"
            renderRoot={(props) => (
              <Link
                {...props}
                href={tab.href}
                onNavigate={(event) => {
                  if (dirty && !window.confirm(tCommon("unsavedConfirm")))
                    event.preventDefault();
                }}
              />
            )}
          >
            {t(`tabs.${tab.label}`)}
          </Tabs.Tab>
        ))}
      </Tabs.List>
    </Tabs>
  );
}
