"use client";

import { useTranslations } from "next-intl";
import { useEffect } from "react";

/** Warn before unload when the draft is dirty. */
export function UnsavedGuard({ dirty }: { dirty: boolean }) {
  const t = useTranslations("Common");

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = t("unsavedConfirm");
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty, t]);

  return null;
}
