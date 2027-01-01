"use client";

import { useEffect, useRef, useState } from "react";

import { focusFirstInvalid } from "@/app/_components/field-issue-summary";
import type { Issues } from "@/app/_lib/issues";

/**
 * The form's field issues and the request to focus the first invalid one. `reveal` opens whatever holds the given
 * paths; `tab` and `opened` change once
 * something has.
 */
export function useFieldIssues(
  reveal: (paths: string[]) => void,
  tab: string,
  opened: readonly string[],
) {
  const [issues, setIssues] = useState<Issues>({});
  const focusRequest = useRef(false);

  // The field may sit on another tab or in a closed section, so try again once those have rendered.
  useEffect(() => {
    if (!focusRequest.current) return;
    if (focusFirstInvalid(issues)) focusRequest.current = false;
  }, [issues, tab, opened]);

  function show(found: Issues) {
    focusRequest.current = true;
    setIssues(found);
    reveal(Object.keys(found));
  }

  /** Swaps the issues under one path prefix and asks for focus, staying on the current tab. */
  function replace(prefix: string, found: Issues) {
    setIssues((last) => ({
      ...Object.fromEntries(
        Object.entries(last).filter(([path]) => !path.startsWith(prefix)),
      ),
      ...found,
    }));
    if (Object.keys(found).length > 0) focusRequest.current = true;
  }

  return { issues, show, replace, clear: () => setIssues({}) };
}
