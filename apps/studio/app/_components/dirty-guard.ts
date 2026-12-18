"use client";

import { useLocale, useMessages, useTranslations } from "next-intl";
import { createElement, useCallback, useEffect, useMemo, useRef } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { ConfirmModalRoot } from "./confirm-modal";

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

/** Warn before the tab closes or reloads while `dirty`. */
export function useBeforeUnload(dirty: boolean, message: string) {
  useEffect(() => {
    if (!dirty || typeof window === "undefined") return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = message;
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty, message]);
}

export type DirtyGuardOptions = {
  /** Custom prompt; defaults to the shared unsaved-changes question. */
  message?: string;
  /** Skip the guard while the editor is read-only or not yet loaded. */
  disabled?: boolean;
};

export type DirtyGuard = {
  dirty: boolean;
  /** Ask before leaving (resolves true when clean or confirmed). */
  confirmLeave: () => Promise<boolean>;
  /** Run a destructive or navigation action only after confirmation. */
  guard: <T>(action: () => T) => T | undefined;
  /** Handler for Next `Link`'s `onNavigate` (App Router supported blocker). */
  onNavigate: (event: { preventDefault: () => void }) => void;
};

type ConfirmRequest = {
  message: string;
  trigger: HTMLElement | null;
  onConfirm: () => void;
  onCancel?: () => void;
};

/**
 * Compares the canonical draft with the saved snapshot, warns on `beforeunload`,
 * and confirms before Studio-owned navigation or destructive actions with the
 * shared `ConfirmModal`.
 */
export function useDirtyGuard<T>(
  draft: T,
  saved: T,
  options: DirtyGuardOptions = {},
): DirtyGuard {
  const t = useTranslations("Common");
  const tComponents = useTranslations("Components");
  const locale = useLocale();
  const messages = useMessages();
  const message = options.message ?? t("unsavedConfirm");
  const disabled = Boolean(options.disabled);
  const dirty = useMemo(
    () => !disabled && canonicalSnapshot(draft) !== canonicalSnapshot(saved),
    [draft, saved, disabled],
  );
  useBeforeUnload(dirty, message);

  const lastTrigger = useRef<HTMLElement | null>(null);
  const lastAnchor = useRef<HTMLAnchorElement | null>(null);
  const approved = useRef(false);
  const active = useRef<{ dismiss: () => void } | null>(null);

  useEffect(() => {
    const remember = (event: MouseEvent) => {
      const target =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>("a, button, [role='button']")
          : null;
      lastTrigger.current = target;
      if (target instanceof HTMLAnchorElement) lastAnchor.current = target;
    };
    document.addEventListener("click", remember, true);
    return () => document.removeEventListener("click", remember, true);
  }, []);

  useEffect(() => () => active.current?.dismiss(), []);

  const triggerElement = useCallback((): HTMLElement | null => {
    if (lastTrigger.current?.isConnected) return lastTrigger.current;
    if (typeof document === "undefined") return null;
    const focused = document.activeElement;
    return focused instanceof HTMLElement && focused !== document.body
      ? focused
      : null;
  }, []);

  const present = useCallback(
    (request: ConfirmRequest): boolean => {
      if (typeof document === "undefined" || active.current) return false;
      const container = document.createElement("div");
      document.body.append(container);
      const root = createRoot(container);
      let confirmed = false;
      let settled = false;

      const handle = {
        dismiss: () => finish(false),
      };

      function finish(value: boolean) {
        if (settled) return;
        settled = true;
        if (active.current === handle) active.current = null;
        queueMicrotask(() => {
          flushSync(() => root.unmount());
          container.remove();
          if (request.trigger?.isConnected) {
            request.trigger.focus({ preventScroll: true });
          }
          if (value) request.onConfirm();
          else request.onCancel?.();
        });
      }

      active.current = handle;
      flushSync(() => {
        root.render(
          createElement(
            ConfirmModalRoot,
            {
              locale,
              messages,
              opened: true,
              onClose: () => finish(confirmed),
              onConfirm: () => {
                confirmed = true;
                return true;
              },
              title: tComponents("save.unsaved"),
            },
            request.message,
          ),
        );
      });
      return true;
    },
    [locale, messages, tComponents],
  );

  const confirmLeave = useCallback((): Promise<boolean> => {
    if (!dirty || typeof document === "undefined") return Promise.resolve(true);
    return new Promise((resolve) => {
      const opened = present({
        message,
        trigger: triggerElement(),
        onConfirm: () => resolve(true),
        onCancel: () => resolve(false),
      });
      if (!opened) resolve(false);
    });
  }, [dirty, message, present, triggerElement]);

  const guard = useCallback(
    <R>(action: () => R): R | undefined => {
      if (!dirty) return action();
      present({
        message,
        trigger: triggerElement(),
        onConfirm: () => {
          action();
        },
      });
      return undefined;
    },
    [dirty, message, present, triggerElement],
  );

  const onNavigate = useCallback(
    (event: { preventDefault: () => void }) => {
      if (!dirty) return;
      if (approved.current) {
        approved.current = false;
        return;
      }
      event.preventDefault();
      const anchor = lastAnchor.current;
      present({
        message,
        trigger: triggerElement() ?? anchor,
        onConfirm: () => {
          if (!anchor?.isConnected) return;
          approved.current = true;
          anchor.click();
        },
      });
    },
    [dirty, message, present, triggerElement],
  );

  return { dirty, confirmLeave, guard, onNavigate };
}
