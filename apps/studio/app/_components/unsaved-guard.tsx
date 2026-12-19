"use client";

import { useTranslations } from "next-intl";

import { useBeforeUnload } from "./dirty-guard";

/** Warn before unload when the draft is dirty. */
export function UnsavedGuard({ dirty }: { dirty: boolean }) {
  const t = useTranslations("Common");
  useBeforeUnload(dirty, t("unsavedConfirm"));
  return null;
}
