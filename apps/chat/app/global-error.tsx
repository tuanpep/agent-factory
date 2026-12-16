"use client";

import "@mantine/core/styles.layer.css";
import "@xone/ui/antd.css";
import "./chat-theme.css";

import { Button, ColorSchemeScript, mantineHtmlProps } from "@mantine/core";
import { StatusScreen } from "@xone/ui/components/status-screen";
import { useEffect } from "react";

import { ChatProviders } from "./chat-providers";

export default function GlobalError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  const title = "Đã xảy ra lỗi / Something went wrong";
  return (
    <html lang="vi" {...mantineHtmlProps}>
      <head>
        <ColorSchemeScript defaultColorScheme="auto" />
      </head>
      <body>
        <title>{title}</title>
        <ChatProviders>
          <StatusScreen
            title={title}
            homeLabel="Trang chủ / Home"
            action={<Button onClick={retry}>Thử lại / Try again</Button>}
          />
        </ChatProviders>
      </body>
    </html>
  );
}
