"use client";

import { Stack, Text } from "@mantine/core";
import dynamic from "next/dynamic";

import { DASHBOARD_SAMPLE } from "../lib/openui-library";
import { AgentAnswer } from "./agent-answer";

const OpenUIAnswer = dynamic(
  async () => {
    // 1.4.2 auto-loads an inspector from a CDN in dev unless this flag is set
    // before the package's browser entry is evaluated.
    Reflect.set(globalThis, Symbol.for("openui.devtools.autoMount"), true);
    return (await import("./openui-answer")).OpenUIAnswer;
  },
  // The parser's opt-in runtime telemetry is only available outside the browser.
  { ssr: false },
);

const markdown = `### Launch readiness

One of two checks is ready.

| Check | Status |
| --- | --- |
| Documentation | Ready |
| Accessibility | In review |`;

export function OpenUIPreview({
  sample,
}: {
  sample: "markdown" | "openui" | "malformed";
}) {
  if (sample === "markdown") return <AgentAnswer answer={markdown} />;

  return (
    <OpenUIAnswer
      document={
        sample === "malformed"
          ? DASHBOARD_SAMPLE.slice(0, -1)
          : DASHBOARD_SAMPLE
      }
      fallback={
        <Stack gap="xs">
          <Text size="sm" c="dimmed">
            OpenUI output is invalid. Showing Markdown instead.
          </Text>
          <AgentAnswer answer={markdown} />
        </Stack>
      }
    />
  );
}
