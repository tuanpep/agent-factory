"use client";

import { Stack, Text } from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useTranslations } from "next-intl";

import { formatBody } from "../../_lib/test-panel";

export function RequestDetails({ request }: { request: Toolbox.TestRequest }) {
  const t = useTranslations("Toolboxes.test");
  const headers = Object.entries(request.headers);
  return (
    <Stack gap={4}>
      <Text size="sm">
        <Text span fw={600}>
          {t("request.method")}:
        </Text>{" "}
        <Text span ff="monospace">
          {request.method} {request.url}
        </Text>
      </Text>
      <Text size="sm" fw={600}>
        {t("request.headers")}
      </Text>
      {headers.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t("request.noHeaders")}
        </Text>
      ) : (
        headers.map(([name, value]) => (
          <Text
            key={name}
            size="sm"
            ff="monospace"
            style={{ wordBreak: "break-word" }}
          >
            {name}: {value}
          </Text>
        ))
      )}
      {request.body !== undefined && (
        <>
          <Text size="sm" fw={600}>
            {t("request.body")}
          </Text>
          <Text
            component="pre"
            size="sm"
            ff="monospace"
            style={{
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              margin: 0,
            }}
          >
            {formatBody(request.body)}
          </Text>
        </>
      )}
    </Stack>
  );
}
