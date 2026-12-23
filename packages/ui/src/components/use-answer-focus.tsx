"use client";

import { useLayoutEffect, useRef } from "react";

/**
 * Keeps the keyboard somewhere useful after a person answers a prompt, which then leaves the page: the next prompt
 * that waits, or else the run it belonged to. Mark the run with `data-run-focus` and `tabIndex={-1}`, and each
 * prompt with `data-run-prompt`. Focus the person moved elsewhere meanwhile is never taken.
 */
export function useAnswerFocus<T extends HTMLElement = HTMLDivElement>() {
  const ref = useRef<T>(null);
  const run = useRef<HTMLElement | null>(null);

  useLayoutEffect(
    () => () => {
      const target = run.current;
      if (!target) return;
      // After the commit, so the prompt is gone and the next one, if any, is there.
      setTimeout(() => {
        const active = document.activeElement;
        if (active && active !== document.body) return;
        const next = target.querySelector<HTMLElement>("[data-run-prompt]");
        (next ?? target).focus();
      });
    },
    [],
  );

  return {
    ref,
    /** Call when the person answers. */
    answered: () => {
      run.current =
        ref.current?.closest<HTMLElement>("[data-run-focus]") ?? null;
    },
  };
}
