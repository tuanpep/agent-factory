"use client";

import type { Presentation } from "@xone/contracts/presentation";

import { shown } from "../lib/openui-program";
import { AgentAnswer } from "./agent-answer";
import { OpenUIAnswer } from "./openui-answer";

/** Renders a known Chat presentation, or the Markdown fallback when the document is invalid. */
export function RunOpenUI({
  presentation,
  fallback,
  onFollowUp,
}: {
  presentation: Presentation.Info;
  fallback: string;
  onFollowUp?: (task: string) => void | Promise<void>;
}) {
  const next = shown(presentation, fallback);
  if (!next) return <AgentAnswer answer={fallback} />;
  return (
    <OpenUIAnswer
      document={next.document}
      fallback={<AgentAnswer answer={fallback} />}
      onFollowUp={onFollowUp}
    />
  );
}
