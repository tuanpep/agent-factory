"use client";

import { useEffect, useState } from "react";

type Labels = { copy: string; copied: string; failed: string };

export function CopyButton({
  text,
  labels,
  describedBy,
}: {
  text: string;
  labels: Labels;
  /** The heading that says what is being copied. */
  describedBy: string;
}) {
  const [state, setState] = useState<keyof Labels>("copy");

  useEffect(() => {
    if (state === "copy") return;
    const timer = setTimeout(() => setState("copy"), 3000);
    return () => clearTimeout(timer);
  }, [state]);

  // The clipboard is missing on plain HTTP and can be blocked by the browser.
  const copy = () =>
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(text))
      .then(
        () => setState("copied"),
        () => setState("failed"),
      );

  return (
    <button type="button" onClick={copy} aria-describedby={describedBy}>
      <span aria-live="polite">{labels[state]}</span>
    </button>
  );
}
