"use client";

import { useEffect, useState } from "react";

type Labels = { copy: string; copied: string; failed: string };

export function CopyButton({ text, labels }: { text: string; labels: Labels }) {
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
    <button type="button" onClick={copy}>
      <span aria-live="polite">{labels[state]}</span>
    </button>
  );
}
