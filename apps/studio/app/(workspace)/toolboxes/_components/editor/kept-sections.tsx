"use client";

import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

type Attach = (value: string, slot: HTMLElement) => () => void;

function Slot({ value, attach }: { value: string; attach: Attach }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(
    () => (ref.current ? attach(value, ref.current) : undefined),
    [attach, value],
  );
  return <div ref={ref} />;
}

/**
 * The workbench frame unmounts a section when another is chosen. Sections rendered through here stay mounted once
 * visited, so typed text, previews, test results and running requests survive: `slot` marks where a section shows,
 * and `portals` (rendered once, inside the page's form) keeps each one in its own element that moves into the slot.
 * A new `resetKey` discards what the sections hold.
 */
export function useKeptSections(resetKey: number) {
  const hosts = useRef(new Map<string, HTMLDivElement>());
  const [sections, setSections] = useState<
    { value: string; host: HTMLDivElement }[]
  >([]);

  const attach = useCallback<Attach>((value, slot) => {
    const host = hosts.current.get(value) ?? document.createElement("div");
    hosts.current.set(value, host);
    slot.append(host);
    setSections((current) =>
      current.some((section) => section.value === value)
        ? current
        : [...current, { value, host }],
    );
    return () => host.remove();
  }, []);

  return {
    slot: (value: string): ReactNode => <Slot value={value} attach={attach} />,
    portals: (contents: Record<string, ReactNode>): ReactNode =>
      sections.map(({ value, host }) =>
        createPortal(contents[value], host, `${resetKey}:${value}`),
      ),
  };
}
