"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo } from "react";

function normalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalize);
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, normalize(item)]);
    return Object.fromEntries(entries);
  }
  return value;
}

/** Stable JSON representation used to compare a draft with its saved snapshot. */
export function canonicalSnapshot(value: unknown): string {
  return JSON.stringify(normalize(value)) ?? "";
}

export type DirtyGuardOptions = {
  /** Custom prompt; defaults to the shared unsaved-changes question. */
  message?: string;
  /** Skip the guard while the editor is read-only or not yet loaded. */
  disabled?: boolean;
};

export type DirtyGuard = {
  dirty: boolean;
  /** Ask before leaving (returns true when clean or confirmed). */
  confirmLeave: () => boolean;
  /** Run a destructive or navigation action only after confirmation. */
  guard: <T>(action: () => T) => T | undefined;
  /** Handler for Next `Link`'s `onNavigate` (App Router supported blocker). */
  onNavigate: (event: { preventDefault: () => void }) => void;
};

/**
 * Compares the canonical draft with the saved snapshot, warns on `beforeunload`,
 * and confirms before Studio-owned navigation or destructive actions.
 */
export function useDirtyGuard<T>(
  draft: T,
  saved: T,
  options: DirtyGuardOptions = {},
): DirtyGuard {
  const t = useTranslations("Common");
  const message = options.message ?? t("unsavedConfirm");
  const disabled = Boolean(options.disabled);
  const dirty = useMemo(
    () => !disabled && canonicalSnapshot(draft) !== canonicalSnapshot(saved),
    [draft, saved, disabled],
  );

  useEffect(() => {
    if (!dirty || typeof window === "undefined") return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = message;
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty, message]);

  const confirmLeave = useCallback(() => {
    if (!dirty) return true;
    if (typeof window === "undefined") return true;
    return window.confirm(message);
  }, [dirty, message]);

  const guard = useCallback(
    <R>(action: () => R) => (confirmLeave() ? action() : undefined),
    [confirmLeave],
  );

  const onNavigate = useCallback(
    (event: { preventDefault: () => void }) => {
      if (!confirmLeave()) event.preventDefault();
    },
    [confirmLeave],
  );

  return { dirty, confirmLeave, guard, onNavigate };
}
